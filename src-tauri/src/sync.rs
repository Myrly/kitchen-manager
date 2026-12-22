use serde::{Deserialize, Serialize};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteConnection},
    AssertSqlSafe, Connection, Row,
};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream, UdpSocket},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_store::StoreExt;

const DISCOVERY_PORT: u16 = 48_372;
const MAX_SNAPSHOT_SIZE: u64 = 512 * 1024 * 1024;
const PROTOCOL_VERSION: u32 = 5;
const SYNC_TABLES: &[&str] = &[
    "meal_type",
    "culinary_group",
    "meal",
    "allergen",
    "serving",
    "serving_price",
    "weight_group",
    "site_chain",
    "site",
    "container",
    "menu",
    "menu_serving",
    "menu_meal",
    "menu_meal_allergen",
    "meal_production_setting",
    "meal_production_part",
    "production_batch",
    "production_site",
    "production_item",
    "production_item_part",
    "rotation",
    "rotation_meal",
];
const ID_TABLES: &[&str] = &[
    "meal_type",
    "culinary_group",
    "meal",
    "allergen",
    "serving",
    "serving_price",
    "weight_group",
    "site_chain",
    "site",
    "container",
    "menu",
    "menu_serving",
    "menu_meal",
    "meal_production_part",
    "production_batch",
    "production_site",
    "production_item",
    "production_item_part",
    "rotation",
];
const NAMED_TABLES: &[&str] = &[
    "meal_type",
    "culinary_group",
    "meal",
    "allergen",
    "serving",
    "weight_group",
    "site_chain",
    "container",
    "rotation",
];
const ORDER_TABLES: &[&str] = &["site", "site_chain", "serving", "culinary_group"];
const SYNC_REFERENCES: &[(&str, &str, &str)] = &[
    ("meal_type", "meal", "meal_type_id"),
    ("culinary_group", "meal", "culinary_group_id"),
    ("meal", "menu_meal", "meal_id"),
    ("meal", "rotation_meal", "meal_id"),
    ("meal", "meal_production_setting", "meal_id"),
    ("meal", "meal_production_setting", "inherited_from_meal_id"),
    ("meal", "meal_production_part", "meal_id"),
    ("meal", "production_item", "meal_id"),
    ("allergen", "menu_meal_allergen", "allergen_id"),
    ("serving", "serving_price", "serving_id"),
    ("serving", "menu", "serving_id"),
    ("serving", "menu_serving", "serving_id"),
    ("serving", "rotation", "serving_id"),
    ("serving", "production_batch", "serving_id"),
    ("weight_group", "site", "weight_group_id"),
    ("site_chain", "site", "chain_id"),
    ("site", "production_site", "site_id"),
    ("menu", "menu_serving", "menu_id"),
    ("menu", "menu_meal", "menu_id"),
    ("menu", "production_batch", "menu_id"),
    ("menu_meal", "menu_meal_allergen", "menu_meal_id"),
    ("menu_meal", "production_item", "menu_meal_id"),
    ("production_batch", "production_site", "batch_id"),
    ("production_batch", "production_item", "batch_id"),
    (
        "production_item",
        "production_item_part",
        "production_item_id",
    ),
    (
        "production_item",
        "production_item",
        "inherited_from_item_id",
    ),
    ("rotation", "rotation_meal", "rotation_id"),
];

#[derive(Clone, Debug)]
struct Peer {
    address: SocketAddr,
    device_id: String,
    creator_id: u32,
}

fn creator_id(device_id: &str) -> u32 {
    let mut hash = 0x811c9dc5_u32;
    for character in device_id.encode_utf16() {
        hash = (hash ^ u32::from(character)).wrapping_mul(0x01000193);
    }
    (hash >> 1).max(1)
}

#[derive(Clone)]
pub struct SyncState {
    database_path: PathBuf,
    device_id: String,
    creator_id: u32,
    peers: Arc<Mutex<HashMap<String, Peer>>>,
    database_gate: Arc<Mutex<()>>,
    resetting: Arc<AtomicBool>,
    sync_epoch: Arc<AtomicU64>,
    network_error: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Beacon {
    protocol: u32,
    device_id: String,
    creator_id: u32,
    tcp_port: u16,
    #[serde(default)]
    reply: bool,
    #[serde(default)]
    tcp_discovery: bool,
}

#[derive(Serialize, Deserialize)]
struct TcpDiscovery {
    kind: String,
    protocol: u32,
    device_id: String,
    creator_id: u32,
    tcp_port: u16,
}

enum ConnectionRequest {
    Discovery(TcpDiscovery),
    Sync(Handshake),
}

#[derive(Serialize, Deserialize)]
struct Handshake {
    protocol: u32,
    schema_version: u32,
    device_id: String,
    creator_id: u32,
    passphrase: String,
}

#[derive(Serialize, Deserialize)]
struct HandshakeResponse {
    ok: bool,
    device_id: String,
    creator_id: u32,
    peer_role: String,
    error: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct Conflict {
    pub table_name: String,
    pub local_id: i64,
    pub remote_id: i64,
    pub local_name: String,
    pub remote_name: String,
    pub local_details: String,
    pub remote_details: String,
}

#[derive(Deserialize)]
pub struct SqlTransactionStatement {
    query: String,
    values: Vec<serde_json::Value>,
}

#[derive(Clone, Serialize)]
struct SyncStatus {
    status: String,
    message: String,
}

impl SyncState {
    pub fn start(app: &AppHandle, database_path: PathBuf, device_id: String) -> Self {
        let peers = Arc::new(Mutex::new(HashMap::<String, Peer>::new()));
        let database_gate = Arc::new(Mutex::new(()));
        let resetting = Arc::new(AtomicBool::new(false));
        let sync_epoch = Arc::new(AtomicU64::new(0));
        let network_error = match TcpListener::bind(("0.0.0.0", 0)) {
            Ok(listener) => match listener.local_addr().and_then(|address| {
                listener.set_nonblocking(true)?;
                Ok((listener, address.port()))
            }) {
                Ok((listener, port)) => {
                    start_tcp_listener(
                        listener,
                        app.clone(),
                        database_path.clone(),
                        device_id.clone(),
                        Arc::clone(&peers),
                        Arc::clone(&database_gate),
                        Arc::clone(&resetting),
                        Arc::clone(&sync_epoch),
                    );
                    start_discovery(app.clone(), device_id.clone(), port, Arc::clone(&peers))
                        .err()
                        .map(|error| error.to_string())
                }
                Err(error) => Some(error.to_string()),
            },
            Err(error) => Some(error.to_string()),
        };
        if let Some(error) = &network_error {
            eprintln!("LAN synchronization could not start: {error}");
        }

        Self {
            database_path,
            creator_id: creator_id(&device_id),
            device_id,
            peers,
            database_gate,
            resetting,
            sync_epoch,
            network_error,
        }
    }

    fn peer_list(&self) -> Vec<Peer> {
        self.peers
            .lock()
            .map(|peers| peers.values().cloned().collect())
            .unwrap_or_default()
    }
}

fn start_tcp_listener(
    listener: TcpListener,
    app: AppHandle,
    database_path: PathBuf,
    device_id: String,
    peers: Arc<Mutex<HashMap<String, Peer>>>,
    database_gate: Arc<Mutex<()>>,
    resetting: Arc<AtomicBool>,
    sync_epoch: Arc<AtomicU64>,
) {
    thread::spawn(move || loop {
        match listener.accept() {
            Ok((stream, _)) => {
                let app = app.clone();
                let database_path = database_path.clone();
                let device_id = device_id.clone();
                let peers = Arc::clone(&peers);
                let database_gate = Arc::clone(&database_gate);
                let resetting = Arc::clone(&resetting);
                let sync_epoch = Arc::clone(&sync_epoch);
                thread::spawn(move || {
                    if let Err(error) = handle_connection(
                        stream,
                        &app,
                        &database_path,
                        &device_id,
                        &peers,
                        &database_gate,
                        &resetting,
                        &sync_epoch,
                    ) {
                        emit_status(
                            &app,
                            "error",
                            &format!("Échec de synchronisation : {error}"),
                        );
                    }
                });
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(100));
            }
            Err(error) => {
                eprintln!("Sync listener failed: {error}");
                thread::sleep(Duration::from_secs(1));
            }
        }
    });
}

fn start_discovery(
    app: AppHandle,
    device_id: String,
    tcp_port: u16,
    peers: Arc<Mutex<HashMap<String, Peer>>>,
) -> io::Result<()> {
    let socket = UdpSocket::bind(("0.0.0.0", DISCOVERY_PORT))?;
    socket.set_broadcast(true)?;
    socket.set_read_timeout(Some(Duration::from_millis(500)))?;
    let mut beacon = Beacon {
        protocol: PROTOCOL_VERSION,
        device_id: device_id.clone(),
        creator_id: creator_id(&device_id),
        tcp_port,
        reply: false,
        tcp_discovery: true,
    };
    let payload = serde_json::to_vec(&beacon).map_err(io::Error::other)?;
    beacon.reply = true;
    let reply_payload = serde_json::to_vec(&beacon).map_err(io::Error::other)?;
    let tcp_announcement = Arc::new(TcpDiscovery {
        kind: "discovery".to_string(),
        protocol: PROTOCOL_VERSION,
        device_id: device_id.clone(),
        creator_id: creator_id(&device_id),
        tcp_port,
    });
    thread::spawn(move || {
        let broadcast = SocketAddr::from(([255, 255, 255, 255], DISCOVERY_PORT));
        let mut last_announcement = SystemTime::UNIX_EPOCH;
        let mut buffer = [0_u8; 2048];
        let mut last_tcp_announcement = HashMap::<String, Instant>::new();

        loop {
            if last_announcement.elapsed().unwrap_or_default() >= Duration::from_secs(2) {
                if let Err(error) = socket.send_to(&payload, broadcast) {
                    eprintln!("Sync discovery announcement failed: {error}");
                }
                last_announcement = SystemTime::now();
            }

            match socket.recv_from(&mut buffer) {
                Ok((length, source)) => {
                    match process_discovery(
                        &socket,
                        &buffer[..length],
                        source,
                        &device_id,
                        &reply_payload,
                        &peers,
                    ) {
                        Ok(Some(peer)) => {
                            let due = last_tcp_announcement
                                .get(&peer.device_id)
                                .is_none_or(|last| last.elapsed() >= Duration::from_secs(10));
                            if due {
                                last_tcp_announcement.insert(peer.device_id, Instant::now());
                                let announcement = Arc::clone(&tcp_announcement);
                                thread::spawn(move || {
                                    if let Err(error) =
                                        send_tcp_discovery(peer.address, &announcement)
                                    {
                                        eprintln!("Sync TCP discovery response failed: {error}");
                                    }
                                });
                            }
                        }
                        Ok(None) => {}
                        Err(error) => eprintln!("Sync discovery response failed: {error}"),
                    }
                }
                Err(error)
                    if error.kind() == io::ErrorKind::WouldBlock
                        || error.kind() == io::ErrorKind::TimedOut => {}
                Err(error) => {
                    emit_status(
                        &app,
                        "error",
                        &format!("La découverte réseau a échoué : {error}"),
                    );
                    thread::sleep(Duration::from_secs(1));
                }
            }
        }
    });
    Ok(())
}

fn process_discovery(
    socket: &UdpSocket,
    payload: &[u8],
    source: SocketAddr,
    device_id: &str,
    reply_payload: &[u8],
    peers: &Mutex<HashMap<String, Peer>>,
) -> io::Result<Option<Peer>> {
    let Ok(beacon) = serde_json::from_slice::<Beacon>(payload) else {
        return Ok(None);
    };
    if beacon.protocol != PROTOCOL_VERSION || beacon.device_id == device_id || beacon.tcp_port == 0
    {
        return Ok(None);
    }

    let peer = Peer {
        address: SocketAddr::new(source.ip(), beacon.tcp_port),
        device_id: beacon.device_id,
        creator_id: beacon.creator_id,
    };
    peers
        .lock()
        .map_err(|error| io::Error::other(error.to_string()))?
        .insert(peer.device_id.clone(), peer.clone());

    if !beacon.reply {
        if let Err(error) = socket.send_to(reply_payload, source) {
            eprintln!("Sync UDP discovery response failed: {error}");
        }
    }
    Ok((!beacon.reply && beacon.tcp_discovery).then_some(peer))
}

fn send_tcp_discovery(address: SocketAddr, announcement: &TcpDiscovery) -> Result<(), String> {
    let mut stream =
        TcpStream::connect_timeout(&address, Duration::from_secs(3)).map_err(|e| e.to_string())?;
    configure_stream(&stream)?;
    write_json(&mut stream, announcement)
}

fn read_connection_request(stream: &mut TcpStream) -> Result<ConnectionRequest, String> {
    let value: serde_json::Value = read_json(stream)?;
    if value.get("kind").and_then(|kind| kind.as_str()) == Some("discovery") {
        serde_json::from_value(value)
            .map(ConnectionRequest::Discovery)
            .map_err(|error| error.to_string())
    } else {
        serde_json::from_value(value)
            .map(ConnectionRequest::Sync)
            .map_err(|error| error.to_string())
    }
}

fn register_tcp_discovery(
    announcement: TcpDiscovery,
    source: SocketAddr,
    device_id: &str,
    peers: &Mutex<HashMap<String, Peer>>,
) -> Result<(), String> {
    if announcement.protocol != PROTOCOL_VERSION
        || announcement.device_id == device_id
        || announcement.tcp_port == 0
    {
        return Err("Annonce de découverte réseau invalide.".to_string());
    }
    let peer = Peer {
        address: SocketAddr::new(source.ip(), announcement.tcp_port),
        device_id: announcement.device_id,
        creator_id: announcement.creator_id,
    };
    peers
        .lock()
        .map_err(|error| error.to_string())?
        .insert(peer.device_id.clone(), peer);
    Ok(())
}

fn emit_status(app: &AppHandle, status: &str, message: &str) {
    let _ = app.emit(
        "sync-status",
        SyncStatus {
            status: status.to_string(),
            message: message.to_string(),
        },
    );
}

fn configure_stream(stream: &TcpStream) -> Result<(), String> {
    // macOS and Windows accepted sockets inherit the listener's non-blocking mode.
    stream
        .set_nonblocking(false)
        .and_then(|_| stream.set_read_timeout(Some(Duration::from_secs(120))))
        .and_then(|_| stream.set_write_timeout(Some(Duration::from_secs(120))))
        .map_err(|error| error.to_string())
}

fn handle_connection(
    mut stream: TcpStream,
    app: &AppHandle,
    database_path: &Path,
    device_id: &str,
    peers: &Mutex<HashMap<String, Peer>>,
    database_gate: &Mutex<()>,
    resetting: &AtomicBool,
    sync_epoch: &AtomicU64,
) -> Result<(), String> {
    configure_stream(&stream)?;
    let request = match read_connection_request(&mut stream)? {
        ConnectionRequest::Discovery(announcement) => {
            let source = stream.peer_addr().map_err(|error| error.to_string())?;
            return register_tcp_discovery(announcement, source, device_id, peers);
        }
        ConnectionRequest::Sync(request) => request,
    };
    let handshake_epoch = sync_epoch.load(Ordering::SeqCst);
    let local_passphrase = read_passphrase(app)?;
    let error = if resetting.load(Ordering::SeqCst) {
        Some("La base de données est en cours de réinitialisation.".to_string())
    } else if request.protocol != PROTOCOL_VERSION {
        Some("Les versions de l’application ne sont pas compatibles.".to_string())
    } else if request.schema_version != PROTOCOL_VERSION {
        Some("Les versions de la base de données ne sont pas compatibles.".to_string())
    } else if request.device_id == device_id {
        Some("Cet ordinateur ne peut pas se synchroniser avec lui-même.".to_string())
    } else if request.creator_id == creator_id(device_id) {
        Some("Les identifiants de ces ordinateurs sont trop proches pour synchroniser.".to_string())
    } else if request.passphrase != local_passphrase {
        Some("La phrase secrète ne correspond pas.".to_string())
    } else {
        None
    };
    write_json(
        &mut stream,
        &HandshakeResponse {
            ok: error.is_none(),
            device_id: device_id.to_string(),
            creator_id: creator_id(device_id),
            peer_role: if request.device_id.as_str() < device_id {
                "A".to_string()
            } else {
                "B".to_string()
            },
            error: error.clone(),
        },
    )?;
    if let Some(error) = error {
        return Err(error);
    }

    emit_status(app, "syncing", "Synchronisation des données reçues…");
    let incoming = receive_snapshot(&mut stream, database_path)?;
    let response = {
        let _guard = database_gate.lock().map_err(|error| error.to_string())?;
        if resetting.load(Ordering::SeqCst)
            || sync_epoch.load(Ordering::SeqCst) != handshake_epoch
            || read_passphrase(app)? != request.passphrase
        {
            return Err("La phrase a changé pendant le transfert.".to_string());
        }
        merge_snapshot(database_path, &incoming)?;
        create_snapshot(database_path)?
    };
    send_snapshot(&mut stream, &response)?;
    emit_status(app, "synced", "Synchronisation terminée.");
    Ok(())
}

fn sync_peer(
    state: &SyncState,
    peer: &Peer,
    app: &AppHandle,
    passphrase: &str,
) -> Result<(), String> {
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    let sync_epoch = state.sync_epoch.load(Ordering::SeqCst);
    let mut stream = TcpStream::connect_timeout(&peer.address, Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    configure_stream(&stream)?;

    write_json(
        &mut stream,
        &Handshake {
            protocol: PROTOCOL_VERSION,
            schema_version: PROTOCOL_VERSION,
            device_id: state.device_id.clone(),
            creator_id: state.creator_id,
            passphrase: passphrase.to_string(),
        },
    )?;
    let response: HandshakeResponse = read_json(&mut stream)?;
    if !response.ok {
        return Err(response
            .error
            .unwrap_or_else(|| "La synchronisation a été refusée.".to_string()));
    }
    if response.device_id != peer.device_id {
        return Err("L’identité de l’ordinateur détecté a changé.".to_string());
    }
    if response.creator_id == state.creator_id || response.creator_id != peer.creator_id {
        return Err(
            "Les identifiants de ces ordinateurs sont trop proches pour synchroniser.".to_string(),
        );
    }

    emit_status(
        app,
        "syncing",
        &format!(
            "Échange des modifications avec l’ordinateur {}…",
            response.peer_role
        ),
    );
    let outgoing = {
        let _guard = state
            .database_gate
            .lock()
            .map_err(|error| error.to_string())?;
        if state.resetting.load(Ordering::SeqCst) {
            return Err("La base de données est en cours de réinitialisation.".to_string());
        }
        create_snapshot(&state.database_path)?
    };
    send_snapshot(&mut stream, &outgoing)?;
    let incoming = receive_snapshot(&mut stream, &state.database_path)?;
    {
        let _guard = state
            .database_gate
            .lock()
            .map_err(|error| error.to_string())?;
        if state.resetting.load(Ordering::SeqCst)
            || state.sync_epoch.load(Ordering::SeqCst) != sync_epoch
            || read_passphrase(app)? != passphrase
        {
            return Err("La phrase a changé pendant le transfert.".to_string());
        }
        merge_snapshot(&state.database_path, &incoming)?;
    }
    emit_status(app, "synced", "Synchronisation terminée.");
    Ok(())
}

fn database_options(path: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(false)
        .foreign_keys(false)
        .busy_timeout(Duration::from_secs(30))
}

fn open_database(path: &Path) -> Result<SqliteConnection, String> {
    tauri::async_runtime::block_on(SqliteConnection::connect_with(&database_options(path)))
        .map_err(|error| error.to_string())
}

fn read_passphrase(app: &AppHandle) -> Result<String, String> {
    let store = app
        .store("settings.json")
        .map_err(|error| error.to_string())?;
    Ok(store
        .get("sync_passphrase")
        .and_then(|value| value.as_str().map(str::to_string))
        .unwrap_or_default())
}

/// A snapshot file that is deleted when dropped, including when a sync fails midway.
struct TemporaryFile(PathBuf);

impl std::ops::Deref for TemporaryFile {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for TemporaryFile {
    fn drop(&mut self) {
        remove_file(&self.0);
    }
}

fn create_snapshot(database_path: &Path) -> Result<TemporaryFile, String> {
    let snapshot = TemporaryFile(temporary_path(database_path));
    let mut connection = open_database(database_path)?;
    tauri::async_runtime::block_on(async {
        sqlx::query("VACUUM INTO ?")
            .bind(snapshot.to_string_lossy().to_string())
            .execute(&mut connection)
            .await
    })
    .map_err(|error| error.to_string())?;
    Ok(snapshot)
}

fn temporary_path(database_path: &Path) -> PathBuf {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    database_path.with_extension(format!("sync-{}-{unique}.tmp", std::process::id()))
}

fn remove_file(path: &Path) {
    if let Err(error) = fs::remove_file(path) {
        if error.kind() != io::ErrorKind::NotFound {
            eprintln!(
                "Unable to remove sync temporary file {}: {error}",
                path.display()
            );
        }
    }
}

fn write_json<T: Serialize>(stream: &mut TcpStream, value: &T) -> Result<(), String> {
    let payload = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    let length = u32::try_from(payload.len()).map_err(|error| error.to_string())?;
    stream
        .write_all(&length.to_be_bytes())
        .and_then(|_| stream.write_all(&payload))
        .map_err(|error| error.to_string())
}

fn read_json<T: for<'de> Deserialize<'de>>(stream: &mut TcpStream) -> Result<T, String> {
    let mut length_bytes = [0_u8; 4];
    stream
        .read_exact(&mut length_bytes)
        .map_err(|error| error.to_string())?;
    let length = u32::from_be_bytes(length_bytes) as usize;
    if length > 64 * 1024 {
        return Err("Message de synchronisation trop volumineux.".to_string());
    }
    let mut payload = vec![0_u8; length];
    stream
        .read_exact(&mut payload)
        .map_err(|error| error.to_string())?;
    serde_json::from_slice(&payload).map_err(|error| error.to_string())
}

fn send_snapshot(stream: &mut TcpStream, path: &Path) -> Result<(), String> {
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    let length = file.metadata().map_err(|error| error.to_string())?.len();
    if length > MAX_SNAPSHOT_SIZE {
        return Err(
            "La base de données dépasse la taille maximale de synchronisation.".to_string(),
        );
    }
    stream
        .write_all(&length.to_be_bytes())
        .map_err(|error| error.to_string())?;
    io::copy(&mut file, stream).map_err(|error| error.to_string())?;
    Ok(())
}

fn receive_snapshot(stream: &mut TcpStream, database_path: &Path) -> Result<TemporaryFile, String> {
    let mut length_bytes = [0_u8; 8];
    stream
        .read_exact(&mut length_bytes)
        .map_err(|error| error.to_string())?;
    let length = u64::from_be_bytes(length_bytes);
    if length == 0 || length > MAX_SNAPSHOT_SIZE {
        return Err("Taille de base de données reçue invalide.".to_string());
    }
    let path = TemporaryFile(temporary_path(database_path));
    let mut file = File::create(&*path).map_err(|error| error.to_string())?;
    let mut limited_stream = (&mut *stream).take(length);
    io::copy(&mut limited_stream, &mut file).map_err(|error| error.to_string())?;
    file.flush().map_err(|error| error.to_string())?;
    if file.metadata().map_err(|error| error.to_string())?.len() != length {
        return Err("Le transfert de la base de données est incomplet.".to_string());
    }
    Ok(path)
}

fn quote_identifier(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

fn merge_snapshot(database_path: &Path, snapshot_path: &Path) -> Result<(), String> {
    let mut connection = open_database(database_path)?;
    tauri::async_runtime::block_on(async {
        sqlx::query("ATTACH DATABASE ? AS peer")
            .bind(snapshot_path.to_string_lossy().to_string())
            .execute(&mut connection)
            .await?;

        let mut transaction = connection.begin().await?;
        sqlx::query(
            "INSERT INTO _sync_runtime (key, value) VALUES ('merging', '1')
             ON CONFLICT(key) DO UPDATE SET value = '1'",
        )
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "INSERT INTO main._sync_tombstone (table_name, primary_key, deleted_at)
             SELECT table_name, primary_key, deleted_at FROM peer._sync_tombstone WHERE 1
             ON CONFLICT(table_name, primary_key) DO UPDATE
               SET deleted_at = MAX(main._sync_tombstone.deleted_at, excluded.deleted_at)",
        )
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "INSERT INTO main._sync_tombstone (table_name, primary_key, deleted_at)
             SELECT table_name, primary_key, deleted_at FROM peer._sync_tombstone WHERE 1
             ON CONFLICT(table_name, primary_key) DO UPDATE
               SET deleted_at = MAX(main._sync_tombstone.deleted_at, excluded.deleted_at)",
        )
        .execute(&mut *transaction)
        .await?;

        for table in SYNC_TABLES {
            let quoted_table = quote_identifier(table);
            let pragma = format!("PRAGMA main.table_info({quoted_table})");
            let table_info = sqlx::query(AssertSqlSafe(pragma))
                .fetch_all(&mut *transaction)
                .await?;
            if table_info.is_empty() {
                return Err(sqlx::Error::Protocol(format!(
                    "Required sync table is missing: {table}"
                )));
            }
            let columns = table_info
                .iter()
                .map(|row| row.get::<String, _>("name"))
                .collect::<Vec<_>>();
            let primary_key_columns = table_info
                .iter()
                .filter(|row| row.get::<i64, _>("pk") > 0)
                .collect::<Vec<_>>();
            if primary_key_columns.is_empty() {
                return Err(sqlx::Error::Protocol(format!(
                    "Sync table has no primary key: {table}"
                )));
            }
            let column_list = columns
                .iter()
                .map(|column| quote_identifier(column))
                .collect::<Vec<_>>()
                .join(", ");

            if ID_TABLES.contains(table) {
                let values_equal = columns
                    .iter()
                    .filter(|column| {
                        column.as_str() != "id"
                            && column.as_str() != "_sync_updated_at"
                            && !(ORDER_TABLES.contains(table) && column.as_str() == "position")
                    })
                    .map(|column| {
                        let quoted = quote_identifier(column);
                        format!("incoming.{quoted} IS existing.{quoted}")
                    })
                    .collect::<Vec<_>>()
                    .join(" AND ");
                let duplicate_query = if *table == "menu" {
                    "SELECT incoming.id AS incoming_id, MIN(existing.id) AS existing_id
                       FROM peer.menu incoming
                       JOIN main.menu existing
                         ON incoming.id <> existing.id
                        AND incoming.date = existing.date
                        AND incoming.serving_id = existing.serving_id
                      GROUP BY incoming.id"
                        .to_string()
                } else if *table == "production_batch" {
                    "SELECT incoming.id AS incoming_id, MIN(existing.id) AS existing_id
                       FROM peer.production_batch incoming
                       JOIN main.production_batch existing
                         ON incoming.id <> existing.id AND incoming.menu_id = existing.menu_id
                      GROUP BY incoming.id"
                        .to_string()
                } else if *table == "production_site" {
                    "SELECT incoming.id AS incoming_id, MIN(existing.id) AS existing_id
                       FROM peer.production_site incoming
                       JOIN main.production_site existing
                         ON incoming.id <> existing.id
                        AND incoming.batch_id = existing.batch_id
                        AND incoming.site_id = existing.site_id
                      GROUP BY incoming.id"
                        .to_string()
                } else if *table == "production_item" {
                    "SELECT incoming.id AS incoming_id, MIN(existing.id) AS existing_id
                       FROM peer.production_item incoming
                       JOIN main.production_item existing
                         ON incoming.id <> existing.id
                        AND incoming.batch_id = existing.batch_id
                        AND incoming.menu_meal_id = existing.menu_meal_id
                      GROUP BY incoming.id"
                        .to_string()
                } else if *table == "production_item_part" {
                    "SELECT incoming.id AS incoming_id, MIN(existing.id) AS existing_id
                       FROM peer.production_item_part incoming
                       JOIN main.production_item_part existing
                         ON incoming.id <> existing.id
                        AND incoming.production_item_id = existing.production_item_id
                        AND incoming.position = existing.position
                      GROUP BY incoming.id"
                        .to_string()
                } else if *table == "meal_production_part" {
                    "SELECT incoming.id AS incoming_id, MIN(existing.id) AS existing_id
                       FROM peer.meal_production_part incoming
                       JOIN main.meal_production_part existing
                         ON incoming.id <> existing.id
                        AND incoming.meal_id = existing.meal_id
                        AND incoming.position = existing.position
                      GROUP BY incoming.id"
                        .to_string()
                } else {
                    format!(
                        "SELECT incoming.id AS incoming_id, MIN(existing.id) AS existing_id
                           FROM peer.{quoted_table} incoming
                           JOIN main.{quoted_table} existing
                             ON incoming.id <> existing.id AND {values_equal}
                          GROUP BY incoming.id"
                    )
                };
                let duplicates = sqlx::query(AssertSqlSafe(duplicate_query))
                    .fetch_all(&mut *transaction)
                    .await?;
                for duplicate in duplicates {
                    let incoming_id = duplicate.get::<i64, _>("incoming_id");
                    let existing_id = duplicate.get::<i64, _>("existing_id");
                    sqlx::query("SAVEPOINT sync_deduplicate")
                        .execute(&mut *transaction)
                        .await?;

                    let mut remap_result = Ok(());
                    if *table == "menu" {
                        remap_result = sqlx::query(
                            "UPDATE main.menu
                                SET closure_type = (
                                      SELECT closure_type FROM peer.menu WHERE id = ?
                                    ),
                                    _sync_updated_at = (
                                      SELECT _sync_updated_at FROM peer.menu WHERE id = ?
                                    )
                              WHERE id = ?
                                AND (SELECT _sync_updated_at FROM peer.menu WHERE id = ?) >
                                    _sync_updated_at",
                        )
                        .bind(incoming_id)
                        .bind(incoming_id)
                        .bind(existing_id)
                        .bind(incoming_id)
                        .execute(&mut *transaction)
                        .await
                        .map(|_| ());
                    }
                    if [
                        "production_batch",
                        "production_site",
                        "production_item",
                        "production_item_part",
                        "meal_production_part",
                    ]
                    .contains(table)
                        && remap_result.is_ok()
                    {
                        let update_columns = columns
                            .iter()
                            .filter(|column| column.as_str() != "id" && column.as_str() != "_sync_updated_at")
                            .map(|column| {
                                let quoted = quote_identifier(column);
                                format!("{quoted} = (SELECT {quoted} FROM peer.{quoted_table} WHERE id = ?)")
                            })
                            .collect::<Vec<_>>()
                            .join(", ");
                        let update = format!(
                            "UPDATE main.{quoted_table}
                                SET {update_columns},
                                    _sync_updated_at = (SELECT _sync_updated_at FROM peer.{quoted_table} WHERE id = ?)
                              WHERE id = ?
                                AND (SELECT _sync_updated_at FROM peer.{quoted_table} WHERE id = ?) >
                                    _sync_updated_at"
                        );
                        let mut query = sqlx::query(AssertSqlSafe(update));
                        for _ in columns.iter().filter(|column| column.as_str() != "id" && column.as_str() != "_sync_updated_at") {
                            query = query.bind(incoming_id);
                        }
                        remap_result = query
                            .bind(incoming_id)
                            .bind(existing_id)
                            .bind(incoming_id)
                            .execute(&mut *transaction)
                            .await
                            .map(|_| ());
                    }
                    if ORDER_TABLES.contains(table) && remap_result.is_ok() {
                        let update_order = format!(
                            "UPDATE main.{quoted_table}
                                SET position = (SELECT position FROM peer.{quoted_table} WHERE id = ?),
                                    _sync_updated_at = (
                                      SELECT _sync_updated_at FROM peer.{quoted_table} WHERE id = ?
                                    )
                              WHERE id = ?
                                AND (SELECT _sync_updated_at FROM peer.{quoted_table} WHERE id = ?) >
                                    _sync_updated_at"
                        );
                        remap_result = sqlx::query(AssertSqlSafe(update_order))
                            .bind(incoming_id)
                            .bind(incoming_id)
                            .bind(existing_id)
                            .bind(incoming_id)
                            .execute(&mut *transaction)
                            .await
                            .map(|_| ());
                    }
                    for (_, child, foreign_key) in SYNC_REFERENCES
                        .iter()
                        .filter(|(parent, _, _)| *parent == *table)
                    {
                        let statement = format!(
                            "UPDATE peer.{} SET {} = ? WHERE {} = ?",
                            quote_identifier(child),
                            quote_identifier(foreign_key),
                            quote_identifier(foreign_key),
                        );
                        if remap_result.is_ok() {
                            remap_result = sqlx::query(AssertSqlSafe(statement))
                                .bind(existing_id)
                                .bind(incoming_id)
                                .execute(&mut *transaction)
                                .await
                                .map(|_| ());
                        }
                        if remap_result.is_ok() {
                            let local_statement = format!(
                                "UPDATE main.{} SET {} = ? WHERE {} = ?",
                                quote_identifier(child),
                                quote_identifier(foreign_key),
                                quote_identifier(foreign_key),
                            );
                            remap_result = sqlx::query(AssertSqlSafe(local_statement))
                                .bind(existing_id)
                                .bind(incoming_id)
                                .execute(&mut *transaction)
                                .await
                                .map(|_| ());
                        }
                    }
                    if remap_result.is_ok() {
                        remap_result = sqlx::query(AssertSqlSafe(format!(
                            "DELETE FROM peer.{quoted_table} WHERE id = ?"
                        )))
                        .bind(incoming_id)
                        .execute(&mut *transaction)
                        .await
                        .map(|_| ());
                    }

                    if let Err(error) = remap_result {
                        let unique_violation = error
                            .as_database_error()
                            .is_some_and(|error| error.is_unique_violation());
                        sqlx::query("ROLLBACK TO sync_deduplicate")
                            .execute(&mut *transaction)
                            .await?;
                        sqlx::query("RELEASE sync_deduplicate")
                            .execute(&mut *transaction)
                            .await?;
                        if !unique_violation {
                            return Err(error);
                        }
                        if NAMED_TABLES.contains(table) {
                            let conflict = format!(
                                "INSERT OR IGNORE INTO _sync_conflict
                                    (table_name, local_id, remote_id, local_name, remote_name)
                                 SELECT '{table}', ?, ?, local.name, remote.name
                                   FROM main.{quoted_table} local, peer.{quoted_table} remote
                                  WHERE local.id = ? AND remote.id = ?"
                            );
                            sqlx::query(AssertSqlSafe(conflict))
                                .bind(existing_id)
                                .bind(incoming_id)
                                .bind(existing_id)
                                .bind(incoming_id)
                                .execute(&mut *transaction)
                                .await?;
                        }
                    } else {
                        sqlx::query("RELEASE sync_deduplicate")
                            .execute(&mut *transaction)
                            .await?;
                    }
                }
            }

            let conflict_columns = primary_key_columns
                .iter()
                .map(|row| quote_identifier(&row.get::<String, _>("name")))
                .collect::<Vec<_>>()
                .join(", ");
            let mutable_columns = columns
                .iter()
                .filter(|column| {
                    *column != "_sync_updated_at"
                        && !primary_key_columns
                            .iter()
                            .any(|row| row.get::<String, _>("name") == **column)
                })
                .collect::<Vec<_>>();
            let update_columns = mutable_columns
                .iter()
                .map(|column| {
                    let quoted = quote_identifier(column);
                    format!("{quoted} = excluded.{quoted}")
                })
                .collect::<Vec<_>>();
            let incoming_values = mutable_columns
                .iter()
                .map(|column| format!("excluded.{}", quote_identifier(column)))
                .collect::<Vec<_>>()
                .join(", ");
            let existing_values = mutable_columns
                .iter()
                .map(|column| format!("main.{quoted_table}.{}", quote_identifier(column)))
                .collect::<Vec<_>>()
                .join(", ");
            let update_assignments = update_columns
                .into_iter()
                .chain(std::iter::once(
                    "\"_sync_updated_at\" = excluded.\"_sync_updated_at\"".to_string(),
                ))
                .collect::<Vec<_>>()
                .join(", ");
            let statement = format!(
                "INSERT INTO main.{quoted_table} ({column_list})
                 SELECT {column_list} FROM peer.{quoted_table} WHERE 1
                 ON CONFLICT({conflict_columns}) DO UPDATE SET {update_assignments}
                 WHERE excluded.\"_sync_updated_at\" > main.{quoted_table}.\"_sync_updated_at\"
                    OR (excluded.\"_sync_updated_at\" = main.{quoted_table}.\"_sync_updated_at\"
                        AND json_array({incoming_values}) > json_array({existing_values}))"
            );
            sqlx::query(AssertSqlSafe(statement))
                .execute(&mut *transaction)
                .await?;
        }

        apply_tombstones(&mut transaction).await?;
        sqlx::query("DELETE FROM _sync_runtime WHERE key = 'merging'")
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await?;
        sqlx::query("DETACH DATABASE peer")
            .execute(&mut connection)
            .await?;
        Ok::<(), sqlx::Error>(())
    })
    .map_err(|error| error.to_string())?;
    refresh_conflicts(database_path)
}

async fn apply_tombstones(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
) -> Result<(), sqlx::Error> {
    for table in SYNC_TABLES {
        let quoted_table = quote_identifier(table);
        let pragma = format!("PRAGMA main.table_info({quoted_table})");
        let columns = sqlx::query(AssertSqlSafe(pragma))
            .fetch_all(&mut **transaction)
            .await?;
        let primary_key_columns = columns
            .iter()
            .filter(|row| row.get::<i64, _>("pk") > 0)
            .collect::<Vec<_>>();
        let matches_key = primary_key_columns
            .iter()
            .enumerate()
            .map(|(index, column)| {
                format!(
                    "live.{} IS json_extract(tombstone.primary_key, '$[{index}]')",
                    quote_identifier(&column.get::<String, _>("name"))
                )
            })
            .collect::<Vec<_>>()
            .join(" AND ");
        let delete = format!(
            "DELETE FROM main.{quoted_table} AS live
              WHERE EXISTS (
                SELECT 1 FROM main._sync_tombstone tombstone
                 WHERE tombstone.table_name = '{table}'
                   AND tombstone.deleted_at >= live._sync_updated_at
                   AND {matches_key}
              )"
        );
        sqlx::query(AssertSqlSafe(delete))
            .execute(&mut **transaction)
            .await?;

        let clear_resurrected = format!(
            "DELETE FROM main._sync_tombstone AS tombstone
              WHERE tombstone.table_name = '{table}'
                AND EXISTS (
                  SELECT 1 FROM main.{quoted_table} live
                   WHERE {matches_key}
                     AND live._sync_updated_at > tombstone.deleted_at
                )"
        );
        sqlx::query(AssertSqlSafe(clear_resurrected))
            .execute(&mut **transaction)
            .await?;
    }
    Ok(())
}

fn refresh_conflicts(database_path: &Path) -> Result<(), String> {
    let mut connection = open_database(database_path)?;
    tauri::async_runtime::block_on(async {
        for table in NAMED_TABLES {
            let quoted_table = quote_identifier(table);
            let pragma = format!("PRAGMA table_info({quoted_table})");
            let columns = sqlx::query(AssertSqlSafe(pragma))
                .fetch_all(&mut connection)
                .await?
                .into_iter()
                .map(|row| row.get::<String, _>("name"))
                .filter(|column| {
                    column != "id"
                        && column != "_sync_updated_at"
                        && !(ORDER_TABLES.contains(table) && column == "position")
                })
                .collect::<Vec<_>>();
            let differences = columns
                .iter()
                .map(|column| {
                    let quoted = quote_identifier(column);
                    format!("local.{quoted} IS remote.{quoted}")
                })
                .collect::<Vec<_>>()
                .join(" AND ");
            let query = format!(
                "INSERT OR IGNORE INTO _sync_conflict
                    (table_name, local_id, remote_id, local_name, remote_name)
                 SELECT '{table}', local.id, remote.id, local.name, remote.name
                   FROM {quoted_table} AS local
                   JOIN {quoted_table} AS remote
                     ON lower(trim(local.name)) = lower(trim(remote.name))
                    AND local.id < remote.id
                  WHERE NOT ({differences})"
            );
            sqlx::query(AssertSqlSafe(query))
                .execute(&mut connection)
                .await?;
        }
        Ok::<(), sqlx::Error>(())
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn sync_now(state: State<'_, SyncState>, app: AppHandle) -> Result<(), String> {
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    if let Some(error) = &state.network_error {
        emit_status(
            &app,
            "error",
            &format!("La synchronisation réseau n’a pas pu démarrer : {error}"),
        );
        return Err(error.clone());
    }
    let passphrase = read_passphrase(&app)?;
    if passphrase.trim().is_empty() {
        emit_status(
            &app,
            "disabled",
            "Configurez une phrase secrète dans les paramètres pour activer la synchronisation.",
        );
        return Ok(());
    }
    let peers = state.peer_list();
    if peers.is_empty() {
        emit_status(
            &app,
            if state.peer_list().is_empty() {
                "offline"
            } else {
                "waiting"
            },
            if state.peer_list().is_empty() {
                "Aucun autre ordinateur de la cuisine n’a été détecté sur le réseau."
            } else {
                "L’autre ordinateur lancera la synchronisation automatiquement."
            },
        );
        return Ok(());
    }

    let mut errors = Vec::new();
    for peer in peers {
        if let Err(error) = sync_peer(&state, &peer, &app, &passphrase) {
            errors.push(error);
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        let message = errors.join(" ");
        emit_status(&app, "error", &message);
        Err(message)
    }
}

#[tauri::command]
pub fn sync_ensure_ids(state: State<'_, SyncState>) -> Result<i64, String> {
    ensure_ids(&state.database_path, state.creator_id)
}

#[tauri::command]
pub fn database_execute_transaction(
    state: State<'_, SyncState>,
    statements: Vec<SqlTransactionStatement>,
) -> Result<(), String> {
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    let _guard = state
        .database_gate
        .lock()
        .map_err(|error| error.to_string())?;
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    execute_sql_transaction(&state.database_path, statements)
}

fn execute_sql_transaction(
    database_path: &Path,
    statements: Vec<SqlTransactionStatement>,
) -> Result<(), String> {
    let mut connection = tauri::async_runtime::block_on(SqliteConnection::connect_with(
        &database_options(database_path).foreign_keys(true),
    ))
    .map_err(|error| error.to_string())?;
    tauri::async_runtime::block_on(async {
        let mut transaction = connection.begin().await?;
        for statement in statements {
            let mut query = sqlx::query(AssertSqlSafe(statement.query.as_str()));
            for value in statement.values {
                query = match value {
                    serde_json::Value::Null => query.bind(Option::<String>::None),
                    serde_json::Value::Bool(value) => query.bind(i64::from(value)),
                    serde_json::Value::Number(value) => match value.as_i64() {
                        Some(value) => query.bind(value),
                        None => query.bind(value.as_f64().ok_or_else(|| {
                            sqlx::Error::Protocol(
                                "Transaction numeric parameter is invalid.".to_string(),
                            )
                        })?),
                    },
                    serde_json::Value::String(value) => query.bind(value),
                    value => query.bind(value.to_string()),
                };
            }
            query.execute(&mut *transaction).await?;
        }
        transaction.commit().await
    })
    .map_err(|error| error.to_string())
}

fn ensure_ids(database_path: &Path, creator_id: u32) -> Result<i64, String> {
    let mut connection = open_database(database_path)?;
    let offset = i64::from(creator_id) * 1_000_000;
    tauri::async_runtime::block_on(async {
        let mut transaction = connection.begin().await?;
        sqlx::query(
            "INSERT INTO _sync_runtime (key, value) VALUES ('merging', '1')
             ON CONFLICT(key) DO UPDATE SET value = '1'",
        )
        .execute(&mut *transaction)
        .await?;

        for table in ID_TABLES {
            let query = format!(
                "UPDATE {} SET id = id + ? WHERE id < 1000000",
                quote_identifier(table)
            );
            sqlx::query(AssertSqlSafe(query))
                .bind(offset)
                .execute(&mut *transaction)
                .await?;
        }

        for (table, column) in [
            ("meal", "meal_type_id"),
            ("meal", "culinary_group_id"),
            ("serving_price", "serving_id"),
            ("site", "chain_id"),
            ("site", "weight_group_id"),
            ("menu", "serving_id"),
            ("menu_serving", "menu_id"),
            ("menu_serving", "serving_id"),
            ("menu_meal", "menu_id"),
            ("menu_meal", "meal_id"),
            ("menu_meal_allergen", "menu_meal_id"),
            ("menu_meal_allergen", "allergen_id"),
            ("meal_production_setting", "meal_id"),
            ("meal_production_setting", "inherited_from_meal_id"),
            ("meal_production_part", "meal_id"),
            ("production_batch", "menu_id"),
            ("production_batch", "serving_id"),
            ("production_site", "batch_id"),
            ("production_site", "site_id"),
            ("production_item", "batch_id"),
            ("production_item", "menu_meal_id"),
            ("production_item", "meal_id"),
            ("production_item", "inherited_from_item_id"),
            ("production_item_part", "production_item_id"),
            ("rotation_meal", "rotation_id"),
            ("rotation_meal", "meal_id"),
            ("rotation", "serving_id"),
        ] {
            let query = format!(
                "UPDATE {} SET {} = {} + ?
                  WHERE {} IS NOT NULL AND {} < 1000000",
                quote_identifier(table),
                quote_identifier(column),
                quote_identifier(column),
                quote_identifier(column),
                quote_identifier(column),
            );
            sqlx::query(AssertSqlSafe(query))
                .bind(offset)
                .execute(&mut *transaction)
                .await?;
        }

        let mut max_sequence = 0_i64;
        for table in ID_TABLES {
            let query = format!(
                "SELECT MAX(id) AS max_id FROM {} WHERE id >= ? AND id < ?",
                quote_identifier(table)
            );
            let row = sqlx::query(AssertSqlSafe(query))
                .bind(offset)
                .bind(offset + 1_000_000)
                .fetch_one(&mut *transaction)
                .await?;
            if let Some(id) = row.get::<Option<i64>, _>("max_id") {
                max_sequence = max_sequence.max(id - offset);
            }
        }
        if let Some(row) = sqlx::query("SELECT value FROM app_setting WHERE key = ?")
            .bind(format!("id_sequence_{creator_id}"))
            .fetch_optional(&mut *transaction)
            .await?
        {
            max_sequence = max_sequence.max(
                row.get::<String, _>("value")
                    .parse::<i64>()
                    .unwrap_or_default(),
            );
        }
        sqlx::query("DELETE FROM _sync_runtime WHERE key = 'merging'")
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await.map(|_| max_sequence)
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn sync_export_database(
    state: State<'_, SyncState>,
    destination: String,
) -> Result<(), String> {
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    if destination.trim().is_empty() {
        return Err("Aucun emplacement de sauvegarde sélectionné.".to_string());
    }
    let destination = PathBuf::from(destination);
    if destination == state.database_path {
        return Err("La sauvegarde ne peut pas remplacer la base de données active.".to_string());
    }
    let _guard = state
        .database_gate
        .lock()
        .map_err(|error| error.to_string())?;
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    let snapshot = create_snapshot(&state.database_path)?;
    let result = fs::copy(&*snapshot, &destination).map_err(|error| error.to_string());
    result.map(|_| ())
}

#[derive(Serialize)]
pub struct ImportReport {
    pub imported_tables: Vec<String>,
    pub skipped_tables: Vec<String>,
    pub imported_rows: u64,
}

#[tauri::command]
pub fn sync_import_database(
    state: State<'_, SyncState>,
    source: String,
) -> Result<ImportReport, String> {
    if state.resetting.swap(true, Ordering::SeqCst) {
        return Err("La base de données est déjà en cours de modification.".to_string());
    }
    let result = (|| {
        let source_path = PathBuf::from(source)
            .canonicalize()
            .map_err(|error| error.to_string())?;
        let active_path = state
            .database_path
            .canonicalize()
            .map_err(|error| error.to_string())?;
        if !source_path.is_file() {
            return Err("Le fichier de base de données est introuvable.".to_string());
        }
        if source_path == active_path {
            return Err("Choisissez une sauvegarde différente de la base active.".to_string());
        }

        let _guard = state
            .database_gate
            .lock()
            .map_err(|error| error.to_string())?;
        import_database_file(&state.database_path, &source_path)
    })();
    if result.is_ok() {
        state.sync_epoch.fetch_add(1, Ordering::SeqCst);
    }
    state.resetting.store(false, Ordering::SeqCst);
    result
}

fn import_database_file(database_path: &Path, source_path: &Path) -> Result<ImportReport, String> {
    let mut connection = open_database(database_path)?;
    tauri::async_runtime::block_on(async {
        sqlx::query("ATTACH DATABASE ? AS imported")
            .bind(source_path.to_string_lossy().to_string())
            .execute(&mut connection)
            .await?;

        let source_tables =
            sqlx::query("SELECT name FROM imported.sqlite_master WHERE type = 'table'")
                .fetch_all(&mut connection)
                .await?
                .into_iter()
                .map(|row| row.get::<String, _>("name"))
                .collect::<HashSet<_>>();
        let mut schemas = HashMap::<String, Vec<(String, i64)>>::new();
        let mut has_compatible_table = false;
        for table in SYNC_TABLES {
            if !source_tables.contains(*table) {
                continue;
            }
            let quoted = quote_identifier(table);
            let source_info = sqlx::query(AssertSqlSafe(format!(
                "PRAGMA imported.table_info({quoted})"
            )))
            .fetch_all(&mut connection)
            .await?;
            let target_info =
                sqlx::query(AssertSqlSafe(format!("PRAGMA main.table_info({quoted})")))
                    .fetch_all(&mut connection)
                    .await?;
            let source_columns = source_info
                .iter()
                .map(|row| (row.get::<String, _>("name"), row.get::<i64, _>("pk")))
                .collect::<Vec<_>>();
            let target_keys = target_info
                .iter()
                .filter(|row| row.get::<i64, _>("pk") > 0)
                .map(|row| (row.get::<i64, _>("pk"), row.get::<String, _>("name")))
                .collect::<Vec<_>>();
            let source_keys = source_columns
                .iter()
                .filter(|(_, key_order)| *key_order > 0)
                .map(|(name, key_order)| (*key_order, name.clone()))
                .collect::<Vec<_>>();
            let mut target_keys = target_keys;
            let mut source_keys = source_keys;
            target_keys.sort_by_key(|(order, _)| *order);
            source_keys.sort_by_key(|(order, _)| *order);
            if target_keys.is_empty() || source_keys != target_keys {
                continue;
            }
            has_compatible_table = true;
            schemas.insert(table.to_string(), source_columns);
        }
        if !has_compatible_table {
            return Err(sqlx::Error::Protocol(
                "The selected file contains no compatible Kitchen Manager tables.".to_string(),
            ));
        }

        let mut transaction = connection.begin().await?;
        sqlx::query(
            "INSERT INTO _sync_runtime (key, value) VALUES ('merging', '1')
             ON CONFLICT(key) DO UPDATE SET value = '1'",
        )
        .execute(&mut *transaction)
        .await?;
        for table in SYNC_TABLES {
            let quoted_table = quote_identifier(table);
            let table_info = sqlx::query(AssertSqlSafe(format!(
                "PRAGMA main.table_info({quoted_table})"
            )))
            .fetch_all(&mut *transaction)
            .await?;
            let mut primary_keys = table_info
                .iter()
                .filter(|row| row.get::<i64, _>("pk") > 0)
                .map(|row| {
                    (
                        row.get::<i64, _>("pk"),
                        row.get::<String, _>("name"),
                    )
                })
                .collect::<Vec<_>>();
            primary_keys.sort_by_key(|(order, _)| *order);
            let source_has_keys = schemas.get(*table).is_some_and(|columns| {
                primary_keys
                    .iter()
                    .all(|(_, key)| columns.iter().any(|(name, _)| name == key))
            });
            let primary_key_json = primary_keys
                .iter()
                .map(|(_, key)| format!("local.{}", quote_identifier(key)))
                .collect::<Vec<_>>()
                .join(", ");
            let missing_in_source = if source_has_keys {
                let matches_key = primary_keys
                    .iter()
                    .map(|(_, key)| {
                        format!(
                            "source.{} IS local.{}",
                            quote_identifier(key),
                            quote_identifier(key)
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(" AND ");
                format!(
                    "NOT EXISTS (SELECT 1 FROM imported.{quoted_table} AS source WHERE {matches_key})"
                )
            } else {
                "1".to_string()
            };
            let query = format!(
                "INSERT INTO main._sync_tombstone (table_name, primary_key, deleted_at)
                 SELECT '{table}', json_array({primary_key_json}),
                        MAX(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), local._sync_updated_at)
                   FROM main.{quoted_table} AS local
                  WHERE {missing_in_source}
                 ON CONFLICT(table_name, primary_key) DO UPDATE
                   SET deleted_at = MAX(main._sync_tombstone.deleted_at, excluded.deleted_at)"
            );
            sqlx::query(AssertSqlSafe(query))
                .execute(&mut *transaction)
                .await?;
        }
        for table in SYNC_TABLES.iter().rev() {
            let query = format!("DELETE FROM main.{}", quote_identifier(table));
            sqlx::query(AssertSqlSafe(query))
                .execute(&mut *transaction)
                .await?;
        }
        sqlx::query("DELETE FROM main._sync_conflict")
            .execute(&mut *transaction)
            .await?;

        let mut imported_tables = Vec::new();
        let mut skipped_tables = Vec::new();
        let mut imported_rows = 0_u64;
        for table in SYNC_TABLES {
            let Some(source_columns) = schemas.get(*table) else {
                skipped_tables.push((*table).to_string());
                continue;
            };
            let source_names = source_columns
                .iter()
                .map(|(name, _)| name.as_str())
                .collect::<HashSet<_>>();
            let target_info = sqlx::query(AssertSqlSafe(format!(
                "PRAGMA main.table_info({})",
                quote_identifier(table)
            )))
            .fetch_all(&mut *transaction)
            .await?;
            let columns = target_info
                .iter()
                .map(|row| row.get::<String, _>("name"))
                .filter(|column| source_names.contains(column.as_str()))
                .collect::<Vec<_>>();
            if columns.is_empty() {
                skipped_tables.push((*table).to_string());
                continue;
            }
            let select_columns = columns
                .iter()
                .map(|column| format!("source.{}", quote_identifier(column)))
                .collect::<Vec<_>>()
                .join(", ");
            let column_list = columns
                .iter()
                .map(|column| quote_identifier(column))
                .collect::<Vec<_>>()
                .join(", ");
            let mut valid_references = Vec::new();
            for (parent, _, foreign_key) in SYNC_REFERENCES
                .iter()
                .filter(|(_, child, _)| *child == *table)
            {
                if !source_names.contains(foreign_key) {
                    continue;
                }
                let foreign_key = quote_identifier(foreign_key);
                if source_tables.contains(*parent)
                    && schemas
                        .get(*parent)
                        .is_some_and(|columns| columns.iter().any(|(name, _)| name == "id"))
                {
                    valid_references.push(format!(
                        "(source.{foreign_key} IS NULL OR EXISTS (
                            SELECT 1 FROM main.{} AS parent
                             WHERE parent.\"id\" = source.{foreign_key}
                        ))",
                        quote_identifier(parent)
                    ));
                } else {
                    valid_references.push(format!("source.{foreign_key} IS NULL"));
                }
            }
            let where_clause = if valid_references.is_empty() {
                "1".to_string()
            } else {
                valid_references.join(" AND ")
            };
            let query = format!(
                "INSERT OR IGNORE INTO main.{} ({column_list})
                 SELECT {select_columns} FROM imported.{} AS source
                 WHERE {where_clause}",
                quote_identifier(table),
                quote_identifier(table)
            );
            match sqlx::query(AssertSqlSafe(query))
                .execute(&mut *transaction)
                .await
            {
                Ok(result) => {
                    imported_rows += result.rows_affected();
                    imported_tables.push((*table).to_string());
                }
                Err(_) => skipped_tables.push((*table).to_string()),
            }
        }
        let tombstone_columns = sqlx::query("PRAGMA imported.table_info('_sync_tombstone')")
            .fetch_all(&mut *transaction)
            .await?
            .into_iter()
            .map(|row| row.get::<String, _>("name"))
            .collect::<HashSet<_>>();
        if ["table_name", "primary_key", "deleted_at"]
            .iter()
            .all(|column| tombstone_columns.contains(*column))
        {
            let supported_tables = SYNC_TABLES
                .iter()
                .map(|table| format!("'{table}'"))
                .collect::<Vec<_>>()
                .join(", ");
            sqlx::query(AssertSqlSafe(format!(
                "INSERT INTO main._sync_tombstone (table_name, primary_key, deleted_at)
                 SELECT table_name, primary_key, deleted_at
                   FROM imported._sync_tombstone
                  WHERE table_name IN ({supported_tables})
                    AND CASE WHEN json_valid(primary_key)
                             THEN json_type(primary_key) = 'array' ELSE 0 END
                 ON CONFLICT(table_name, primary_key) DO UPDATE
                   SET deleted_at = MAX(main._sync_tombstone.deleted_at, excluded.deleted_at)"
            )))
            .execute(&mut *transaction)
            .await?;
        }
        apply_tombstones(&mut transaction).await?;
        sqlx::query("DELETE FROM _sync_runtime WHERE key = 'merging'")
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await?;
        Ok::<ImportReport, sqlx::Error>(ImportReport {
            imported_tables,
            skipped_tables,
            imported_rows,
        })
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn sync_reset_database(state: State<'_, SyncState>, app: AppHandle) -> Result<(), String> {
    if state.resetting.swap(true, Ordering::SeqCst) {
        return Err("La base de données est déjà en cours de réinitialisation.".to_string());
    }
    let result = (|| {
        let _guard = state
            .database_gate
            .lock()
            .map_err(|error| error.to_string())?;
        let store = app
            .store("settings.json")
            .map_err(|error| error.to_string())?;
        let previous_passphrase = read_passphrase(&app)?;
        store.delete("sync_passphrase");
        if let Err(error) = store.save() {
            store.set("sync_passphrase", previous_passphrase.clone());
            return Err(store
                .save()
                .map(|_| error.to_string())
                .unwrap_or_else(|restore_error| {
                    format!(
                        "Impossible d’enregistrer la suppression de la phrase ({error}) et sa restauration a échoué ({restore_error})."
                    )
                }));
        }

        let reset_result = (|| {
            let mut connection = open_database(&state.database_path)?;
            tauri::async_runtime::block_on(async {
                let mut transaction = connection.begin().await?;
                for table in SYNC_TABLES.iter().rev() {
                    let query = format!("DELETE FROM {}", quote_identifier(table));
                    sqlx::query(AssertSqlSafe(query))
                        .execute(&mut *transaction)
                        .await?;
                }
                sqlx::query("DELETE FROM _sync_tombstone")
                    .execute(&mut *transaction)
                    .await?;
                sqlx::query("DELETE FROM _sync_conflict")
                    .execute(&mut *transaction)
                    .await?;
                sqlx::query("DELETE FROM app_setting")
                    .execute(&mut *transaction)
                    .await?;
                transaction.commit().await?;
                Ok::<(), sqlx::Error>(())
            })
            .map_err(|error| error.to_string())
        })();
        if let Err(error) = reset_result {
            store.set("sync_passphrase", previous_passphrase);
            store.save().map_err(|store_error| {
                format!(
                    "La réinitialisation a échoué ({error}) et la phrase n’a pas pu être restaurée ({store_error}). La sauvegarde créée reste disponible."
                )
            })?;
            return Err(error);
        }
        Ok(())
    })();
    if result.is_ok() {
        state.sync_epoch.fetch_add(1, Ordering::SeqCst);
    }
    state.resetting.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn sync_conflicts(state: State<'_, SyncState>) -> Result<Vec<Conflict>, String> {
    let _guard = state
        .database_gate
        .lock()
        .map_err(|error| error.to_string())?;
    let mut connection = open_database(&state.database_path)?;
    tauri::async_runtime::block_on(async {
        let mut conflicts = Vec::new();
        for table in NAMED_TABLES {
            let quoted_table = quote_identifier(table);
            let columns = sqlx::query(AssertSqlSafe(format!("PRAGMA table_info({quoted_table})")))
                .fetch_all(&mut connection)
                .await?
                .into_iter()
                .map(|row| row.get::<String, _>("name"))
                .filter(|column| column != "id" && column != "_sync_updated_at")
                .collect::<Vec<_>>();
            let local_json = columns
                .iter()
                .map(|column| {
                    format!(
                        "'{}', local.{}",
                        column.replace('\'', "''"),
                        quote_identifier(column)
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            let remote_json = columns
                .iter()
                .map(|column| {
                    format!(
                        "'{}', remote.{}",
                        column.replace('\'', "''"),
                        quote_identifier(column)
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            let query = format!(
                "SELECT conflict.table_name, conflict.local_id, conflict.remote_id,
                        conflict.local_name, conflict.remote_name,
                        json_object({local_json}) AS local_details,
                        json_object({remote_json}) AS remote_details
                   FROM _sync_conflict conflict
                   JOIN {quoted_table} local ON local.id = conflict.local_id
                   JOIN {quoted_table} remote ON remote.id = conflict.remote_id
                  WHERE conflict.table_name = ? AND conflict.resolved = 0
                  ORDER BY conflict.local_name"
            );
            let rows = sqlx::query(AssertSqlSafe(query))
                .bind(table)
                .fetch_all(&mut connection)
                .await?;
            conflicts.extend(rows.into_iter().map(|row| Conflict {
                table_name: row.get("table_name"),
                local_id: row.get("local_id"),
                remote_id: row.get("remote_id"),
                local_name: row.get("local_name"),
                remote_name: row.get("remote_name"),
                local_details: row.get("local_details"),
                remote_details: row.get("remote_details"),
            }));
        }
        Ok::<Vec<Conflict>, sqlx::Error>(conflicts)
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn resolve_sync_conflict(
    state: State<'_, SyncState>,
    table_name: String,
    local_id: i64,
    remote_id: i64,
    strategy: String,
) -> Result<(), String> {
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    if !NAMED_TABLES.contains(&table_name.as_str())
        || local_id >= remote_id
        || !["keep_first", "keep_second", "keep_both"].contains(&strategy.as_str())
    {
        return Err("Conflit de synchronisation invalide.".to_string());
    }
    let _guard = state
        .database_gate
        .lock()
        .map_err(|error| error.to_string())?;
    if state.resetting.load(Ordering::SeqCst) {
        return Err("La base de données est en cours de réinitialisation.".to_string());
    }
    let mut connection = open_database(&state.database_path)?;
    tauri::async_runtime::block_on(async {
        let mut transaction = connection.begin().await?;
        if strategy != "keep_both" {
            let winner_id = if strategy == "keep_first" {
                local_id
            } else {
                remote_id
            };
            let loser_id = if winner_id == local_id {
                remote_id
            } else {
                local_id
            };
            for (_, child, foreign_key) in SYNC_REFERENCES
                .iter()
                .filter(|(parent, _, _)| *parent == table_name.as_str())
            {
                let query = format!(
                    "UPDATE main.{} SET {} = ? WHERE {} = ?",
                    quote_identifier(child),
                    quote_identifier(foreign_key),
                    quote_identifier(foreign_key),
                );
                sqlx::query(AssertSqlSafe(query))
                    .bind(winner_id)
                    .bind(loser_id)
                    .execute(&mut *transaction)
                    .await?;
            }
            sqlx::query(AssertSqlSafe(format!(
                "DELETE FROM main.{} WHERE id = ?",
                quote_identifier(&table_name)
            )))
            .bind(loser_id)
            .execute(&mut *transaction)
            .await?;
        }
        sqlx::query(
            "UPDATE _sync_conflict SET resolved = 1
              WHERE table_name = ? AND local_id = ? AND remote_id = ?",
        )
        .bind(table_name)
        .bind(local_id)
        .bind(remote_id)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await.map(|_| ())
    })
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tcp_discovery_works_when_udp_replies_are_lost() {
        let mac_udp = UdpSocket::bind("127.0.0.1:0").unwrap();
        let windows_udp = UdpSocket::bind("127.0.0.1:0").unwrap();
        let mac_tcp = TcpListener::bind("127.0.0.1:0").unwrap();
        let windows_tcp = TcpListener::bind("127.0.0.1:0").unwrap();
        windows_udp
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mac_peers = Mutex::new(HashMap::new());
        let windows_peers = Mutex::new(HashMap::new());
        let mac_beacon = Beacon {
            protocol: PROTOCOL_VERSION,
            device_id: "mac".to_string(),
            creator_id: 1,
            tcp_port: mac_tcp.local_addr().unwrap().port(),
            reply: false,
            tcp_discovery: true,
        };
        let windows_announcement = TcpDiscovery {
            kind: "discovery".to_string(),
            protocol: PROTOCOL_VERSION,
            device_id: "windows".to_string(),
            creator_id: 2,
            tcp_port: windows_tcp.local_addr().unwrap().port(),
        };
        mac_udp
            .send_to(
                &serde_json::to_vec(&mac_beacon).unwrap(),
                windows_udp.local_addr().unwrap(),
            )
            .unwrap();
        let mut buffer = [0; 2048];
        let (length, source) = windows_udp.recv_from(&mut buffer).unwrap();
        let peer = process_discovery(
            &windows_udp,
            &buffer[..length],
            source,
            "windows",
            b"unused UDP reply",
            &windows_peers,
        )
        .unwrap()
        .unwrap();

        send_tcp_discovery(peer.address, &windows_announcement).unwrap();
        let (mut stream, source) = mac_tcp.accept().unwrap();
        configure_stream(&stream).unwrap();
        let ConnectionRequest::Discovery(announcement) =
            read_connection_request(&mut stream).unwrap()
        else {
            panic!("expected TCP discovery announcement");
        };
        register_tcp_discovery(announcement, source, "mac", &mac_peers).unwrap();
        let windows_address = mac_peers.lock().unwrap()["windows"].address;
        let _connection = TcpStream::connect_timeout(&windows_address, Duration::from_secs(2))
            .expect("discovered Windows TCP listener should be reachable");
        let _accepted = windows_tcp.accept().unwrap();
    }

    #[test]
    fn tcp_discovery_rejects_invalid_peers() {
        let peers = Mutex::new(HashMap::new());
        for (protocol, device_id, tcp_port) in [
            (PROTOCOL_VERSION + 1, "windows", 1234),
            (PROTOCOL_VERSION, "mac", 1234),
            (PROTOCOL_VERSION, "windows", 0),
        ] {
            let announcement = TcpDiscovery {
                kind: "discovery".to_string(),
                protocol,
                device_id: device_id.to_string(),
                creator_id: 1,
                tcp_port,
            };
            assert!(register_tcp_discovery(
                announcement,
                "127.0.0.1:1234".parse().unwrap(),
                "mac",
                &peers,
            )
            .is_err());
        }
        assert!(peers.lock().unwrap().is_empty());
    }

    #[test]
    fn existing_sync_handshake_remains_compatible() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        let legacy_handshake = serde_json::json!({
            "protocol": PROTOCOL_VERSION,
            "schema_version": PROTOCOL_VERSION,
            "device_id": "windows",
            "creator_id": 2,
            "passphrase": "kitchen"
        });
        write_json(&mut client, &legacy_handshake).unwrap();
        let ConnectionRequest::Sync(handshake) = read_connection_request(&mut server).unwrap()
        else {
            panic!("expected sync handshake");
        };
        assert_eq!(handshake.device_id, "windows");
        assert_eq!(handshake.passphrase, "kitchen");
    }

    #[test]
    fn discovery_reply_finds_peer_with_one_way_announcements() {
        let mac = UdpSocket::bind("127.0.0.1:0").unwrap();
        let windows = UdpSocket::bind("127.0.0.1:0").unwrap();
        mac.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        windows
            .set_read_timeout(Some(Duration::from_millis(100)))
            .unwrap();
        let mac_peers = Mutex::new(HashMap::new());
        let windows_peers = Mutex::new(HashMap::new());
        let mac_beacon = serde_json::to_vec(&serde_json::json!({
            "protocol": PROTOCOL_VERSION, "device_id": "mac", "creator_id": 1, "tcp_port": 1234
        }))
        .unwrap();
        let mac_reply = serde_json::to_vec(&Beacon {
            protocol: PROTOCOL_VERSION,
            device_id: "mac".to_string(),
            creator_id: 1,
            tcp_port: 1234,
            reply: true,
            tcp_discovery: true,
        })
        .unwrap();
        let windows_reply = serde_json::to_vec(&Beacon {
            protocol: PROTOCOL_VERSION,
            device_id: "windows".to_string(),
            creator_id: 2,
            tcp_port: 5678,
            reply: true,
            tcp_discovery: true,
        })
        .unwrap();

        mac.send_to(&mac_beacon, windows.local_addr().unwrap())
            .unwrap();
        let mut buffer = [0; 2048];
        let (length, source) = windows.recv_from(&mut buffer).unwrap();
        assert!(process_discovery(
            &windows,
            &buffer[..length],
            source,
            "windows",
            &windows_reply,
            &windows_peers,
        )
        .unwrap()
        .is_none());
        let (length, source) = mac.recv_from(&mut buffer).unwrap();
        process_discovery(
            &mac,
            &buffer[..length],
            source,
            "mac",
            &mac_reply,
            &mac_peers,
        )
        .unwrap();

        let mac_peers = mac_peers.lock().unwrap();
        assert_eq!(mac_peers["windows"].address.port(), 5678);
        assert_eq!(mac_peers["windows"].creator_id, 2);
        assert_eq!(windows_peers.lock().unwrap()["mac"].address.port(), 1234);
        let error = windows.recv_from(&mut buffer).unwrap_err();
        assert!(matches!(
            error.kind(),
            io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
        ));
    }

    #[test]
    fn discovery_ignores_own_and_incompatible_announcements() {
        let receiver = UdpSocket::bind("127.0.0.1:0").unwrap();
        let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
        sender
            .set_read_timeout(Some(Duration::from_millis(100)))
            .unwrap();
        let peers = Mutex::new(HashMap::new());
        for payload in [
            serde_json::json!({
                "protocol": PROTOCOL_VERSION, "device_id": "mac", "creator_id": 1, "tcp_port": 1234
            }),
            serde_json::json!({
                "protocol": PROTOCOL_VERSION + 1, "device_id": "windows", "creator_id": 2, "tcp_port": 5678
            }),
        ] {
            process_discovery(
                &receiver,
                &serde_json::to_vec(&payload).unwrap(),
                sender.local_addr().unwrap(),
                "mac",
                b"reply",
                &peers,
            )
            .unwrap();
        }
        assert!(peers.lock().unwrap().is_empty());
        let mut buffer = [0; 16];
        let error = sender.recv_from(&mut buffer).unwrap_err();
        assert!(matches!(
            error.kind(),
            io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
        ));
    }

    fn test_path(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "kitchen-manager-sync-{label}-{}-{unique}.db",
            std::process::id()
        ))
    }

    fn create_fixture(path: &Path) {
        let mut connection = tauri::async_runtime::block_on(SqliteConnection::connect_with(
            &SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(true)
                .foreign_keys(false),
        ))
        .unwrap();
        tauri::async_runtime::block_on(async {
            for table in SYNC_TABLES {
                let quoted = quote_identifier(table);
                let schema = if ID_TABLES.contains(table) {
                    format!(
                        "CREATE TABLE {quoted} (
                           id INTEGER PRIMARY KEY,
                           name TEXT NOT NULL,
                           details TEXT NOT NULL,
                           position INTEGER,
                           date TEXT,
                           serving_id INTEGER,
                           closure_type TEXT,
                           menu_id INTEGER,
                           meal_id INTEGER,
                           quantity REAL,
                           meal_type_id INTEGER,
                           culinary_group_id INTEGER,
                           chain_id INTEGER,
                           weight_group_id INTEGER,
                           site_id INTEGER,
                           container_id INTEGER,
                           allergen_id INTEGER,
                           menu_meal_id INTEGER,
                           batch_id INTEGER,
                           production_item_id INTEGER,
                           inherited_from_item_id INTEGER,
                           rotation_id INTEGER,
                           _sync_updated_at TEXT NOT NULL
                         )"
                    )
                } else {
                    format!(
                        "CREATE TABLE {quoted} (
                           row_key INTEGER PRIMARY KEY,
                           meal_id INTEGER,
                           inherited_from_meal_id INTEGER,
                           container_id INTEGER,
                           rotation_id INTEGER,
                           allergen_id INTEGER,
                           menu_meal_id INTEGER,
                           menu_id INTEGER,
                           batch_id INTEGER,
                           site_id INTEGER,
                           weight_group_id INTEGER,
                           chain_id INTEGER,
                           serving_id INTEGER,
                           production_item_id INTEGER,
                           inherited_from_item_id INTEGER,
                           _sync_updated_at TEXT NOT NULL
                         )"
                    )
                };
                sqlx::query(AssertSqlSafe(schema))
                    .execute(&mut connection)
                    .await
                    .unwrap();
            }
            sqlx::query(
                "CREATE TABLE _sync_conflict (
                   table_name TEXT NOT NULL,
                   local_id INTEGER NOT NULL,
                   remote_id INTEGER NOT NULL,
                   local_name TEXT NOT NULL,
                   remote_name TEXT NOT NULL,
                   resolved INTEGER NOT NULL DEFAULT 0,
                   PRIMARY KEY(table_name, local_id, remote_id)
                 )",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "CREATE TABLE _sync_tombstone (
                   table_name TEXT NOT NULL,
                   primary_key TEXT NOT NULL,
                   deleted_at TEXT NOT NULL,
                   PRIMARY KEY(table_name, primary_key)
                 )",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "CREATE TABLE _sync_runtime (
                   key TEXT PRIMARY KEY,
                   value TEXT NOT NULL
                 )",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "CREATE TABLE app_setting (
                   key TEXT PRIMARY KEY,
                   value TEXT NOT NULL
                 )",
            )
            .execute(&mut connection)
            .await
            .unwrap();
        });
    }

    fn use_production_schema(path: &Path) {
        let mut connection = open_database(path).unwrap();
        tauri::async_runtime::block_on(async {
            for table in [
                "production_item_part",
                "production_item",
                "production_site",
                "production_batch",
            ] {
                let query = format!("DROP TABLE {table}");
                sqlx::query(AssertSqlSafe(query))
                    .execute(&mut connection)
                    .await
                    .unwrap();
            }
            for schema in [
                "CREATE TABLE production_batch (
                   id INTEGER PRIMARY KEY,
                   menu_id INTEGER NOT NULL UNIQUE,
                   date TEXT NOT NULL,
                   serving_id INTEGER NOT NULL,
                   status TEXT NOT NULL,
                   created_at TEXT NOT NULL,
                   printed_at TEXT,
                   completed_at TEXT,
                   _sync_updated_at TEXT NOT NULL
                 )",
                "CREATE TABLE production_site (
                   id INTEGER PRIMARY KEY,
                   batch_id INTEGER NOT NULL,
                   site_id INTEGER NOT NULL,
                   included INTEGER NOT NULL,
                   people_count INTEGER NOT NULL,
                   weight_multiplier REAL NOT NULL,
                   max_size TEXT NOT NULL,
                   _sync_updated_at TEXT NOT NULL,
                   UNIQUE(batch_id, site_id)
                 )",
                "CREATE TABLE production_item (
                   id INTEGER PRIMARY KEY,
                   batch_id INTEGER NOT NULL,
                   menu_meal_id INTEGER,
                   meal_id INTEGER NOT NULL,
                   meal_name TEXT NOT NULL,
                   delivery_height INTEGER NOT NULL,
                   quantity_per_person REAL NOT NULL,
                   unit_type TEXT NOT NULL,
                   status TEXT NOT NULL,
                   split_enabled INTEGER NOT NULL,
                   max_per_gn1_1 REAL,
                   allow_overfill INTEGER NOT NULL,
                   inherited_from_item_id INTEGER,
                   canceled_at TEXT,
                   _sync_updated_at TEXT NOT NULL,
                   UNIQUE(batch_id, menu_meal_id)
                 )",
                "CREATE TABLE production_item_part (
                   id INTEGER PRIMARY KEY,
                   production_item_id INTEGER NOT NULL,
                   name TEXT NOT NULL,
                   proportion_kind TEXT NOT NULL,
                   proportion_value REAL,
                   topping_quantity REAL,
                   unit_type TEXT NOT NULL,
                   max_per_gn1_1 REAL,
                   position INTEGER NOT NULL,
                   _sync_updated_at TEXT NOT NULL,
                   UNIQUE(production_item_id, position)
                 )",
            ] {
                sqlx::query(schema).execute(&mut connection).await.unwrap();
            }
        });
    }

    fn insert_meal(path: &Path, id: i64, name: &str, details: &str, updated_at: &str) {
        let mut connection = open_database(path).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO meal (id, name, details, _sync_updated_at)
                 VALUES (?, ?, ?, ?)",
            )
            .bind(id)
            .bind(name)
            .bind(details)
            .bind(updated_at)
            .execute(&mut connection)
            .await
            .unwrap();
        });
    }

    #[test]
    fn accepted_connections_wait_for_a_slow_peer() {
        let source = test_path("transfer");
        let payload = vec![7_u8; 8 * 1024 * 1024];
        fs::write(&source, &payload).unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();

        let client_source = source.clone();
        let client = thread::spawn(move || {
            let mut stream = TcpStream::connect(address).unwrap();
            configure_stream(&stream).unwrap();
            thread::sleep(Duration::from_millis(200));
            send_snapshot(&mut stream, &client_source).unwrap();
            thread::sleep(Duration::from_millis(200));
            let received = receive_snapshot(&mut stream, &client_source).unwrap();
            fs::read(&*received).unwrap()
        });

        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(10));
                }
                Err(error) => panic!("{error}"),
            }
        };
        configure_stream(&stream).unwrap();
        let received = receive_snapshot(&mut stream, &source).unwrap();
        send_snapshot(&mut stream, &received).unwrap();

        assert_eq!(client.join().unwrap(), payload);
        remove_file(&source);
    }

    #[test]
    fn database_transaction_rolls_back_every_statement_on_failure() {
        let path = test_path("transaction-rollback");
        create_fixture(&path);
        let result = execute_sql_transaction(
            &path,
            vec![
                SqlTransactionStatement {
                    query: "INSERT INTO meal (id, name, details, _sync_updated_at) VALUES ($1, $2, $3, $4)".to_string(),
                    values: vec![
                        serde_json::json!(1),
                        serde_json::json!("Plat"),
                        serde_json::json!("données"),
                        serde_json::json!("2026-01-01"),
                    ],
                },
                SqlTransactionStatement {
                    query: "INSERT INTO missing_table (id) VALUES ($1)".to_string(),
                    values: vec![serde_json::json!(2)],
                },
            ],
        );
        assert!(result.is_err());
        let mut connection = open_database(&path).unwrap();
        let count = tauri::async_runtime::block_on(async {
            sqlx::query("SELECT COUNT(*) AS count FROM meal")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count")
        });
        assert_eq!(count, 0);
        drop(connection);
        remove_file(&path);
    }

    #[test]
    fn database_import_replaces_data_and_skips_missing_references_and_tables() {
        let local = test_path("import-local");
        let source = test_path("import-source");
        create_fixture(&local);
        create_fixture(&source);
        insert_meal(&local, 99, "Local", "old", "2026-01-01");

        let mut connection = open_database(&source).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query("DROP TABLE serving")
                .execute(&mut connection)
                .await
                .unwrap();
            sqlx::query(
                "INSERT INTO culinary_group
                 (id, name, details, position, _sync_updated_at)
                 VALUES (1, 'Sandwich', 'group', 0, '2026-01-01')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO meal
                 (id, name, details, culinary_group_id, _sync_updated_at)
                 VALUES
                   (101, 'Burger', 'valid', 1, '2026-01-01'),
                   (102, 'Invalid', 'missing group', 999, '2026-01-01')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
        });
        drop(connection);

        let report = import_database_file(&local, &source).unwrap();
        assert!(report
            .imported_tables
            .contains(&"culinary_group".to_string()));
        assert!(report.skipped_tables.contains(&"serving".to_string()));

        let mut connection = open_database(&local).unwrap();
        tauri::async_runtime::block_on(async {
            let meals = sqlx::query("SELECT id FROM meal ORDER BY id")
                .fetch_all(&mut connection)
                .await
                .unwrap();
            assert_eq!(meals.len(), 1);
            assert_eq!(meals[0].get::<i64, _>("id"), 101);
            let servings = sqlx::query("SELECT COUNT(*) AS count FROM serving")
                .fetch_one(&mut connection)
                .await
                .unwrap();
            assert_eq!(servings.get::<i64, _>("count"), 0);
            let deletion = sqlx::query(
                "SELECT COUNT(*) AS count FROM _sync_tombstone
                  WHERE table_name = 'meal' AND primary_key = '[99]'",
            )
            .fetch_one(&mut connection)
            .await
            .unwrap();
            assert_eq!(deletion.get::<i64, _>("count"), 1);
        });

        remove_file(&local);
        remove_file(&source);
    }

    fn insert_menu(path: &Path, id: i64, closure: Option<&str>, updated_at: &str) {
        let mut connection = open_database(path).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO menu (id, name, details, date, serving_id, closure_type, menu_id,
                                   meal_id, quantity, _sync_updated_at)
                 VALUES (?, '', '', '2026-01-05', 7, ?, NULL, NULL, NULL, ?)",
            )
            .bind(id)
            .bind(closure)
            .bind(updated_at)
            .execute(&mut connection)
            .await
            .unwrap();
        });
    }

    fn insert_menu_meal(path: &Path, id: i64, menu_id: i64, meal_id: i64) {
        let mut connection = open_database(path).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO menu_meal (id, name, details, date, serving_id, closure_type,
                                        menu_id, meal_id, quantity, _sync_updated_at)
                 VALUES (?, '', '', NULL, NULL, NULL, ?, ?, 150, '2026-01-01T10:00:00.000Z')",
            )
            .bind(id)
            .bind(menu_id)
            .bind(meal_id)
            .execute(&mut connection)
            .await
            .unwrap();
        });
    }

    #[test]
    fn sync_imports_new_rows_and_applies_newer_edits() {
        let local = test_path("local");
        let peer = test_path("peer");
        create_fixture(&local);
        create_fixture(&peer);
        insert_meal(&local, 10, "Soupe", "crème", "2026-01-01T10:00:00.000Z");
        insert_meal(&peer, 10, "Soupe", "tomate", "2026-01-02T10:00:00.000Z");
        insert_meal(&peer, 20, "Ragoût", "boeuf", "2026-01-02T10:00:00.000Z");

        merge_snapshot(&local, &peer).unwrap();

        let mut connection = open_database(&local).unwrap();
        let (details, count, conflicts) = tauri::async_runtime::block_on(async {
            let row = sqlx::query("SELECT details FROM meal WHERE id = 10")
                .fetch_one(&mut connection)
                .await
                .unwrap();
            let count = sqlx::query("SELECT COUNT(*) AS count FROM meal")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count");
            let conflicts = sqlx::query("SELECT COUNT(*) AS count FROM _sync_conflict")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count");
            (row.get::<String, _>("details"), count, conflicts)
        });
        assert_eq!(details, "tomate");
        assert_eq!(count, 2);
        assert_eq!(conflicts, 0);

        remove_file(&local);
        remove_file(&peer);
    }

    #[test]
    fn sync_records_same_name_rows_with_different_properties_for_review() {
        let local = test_path("conflict-local");
        let peer = test_path("conflict-peer");
        create_fixture(&local);
        create_fixture(&peer);
        insert_meal(&local, 10, "Soupe", "crème", "2026-01-01T10:00:00.000Z");
        insert_meal(&peer, 20, "Soupe", "tomate", "2026-01-02T10:00:00.000Z");

        merge_snapshot(&local, &peer).unwrap();

        let mut connection = open_database(&local).unwrap();
        let (count, local_id, remote_id) = tauri::async_runtime::block_on(async {
            let row = sqlx::query(
                "SELECT COUNT(*) AS count, MIN(local_id) AS local_id, MAX(remote_id) AS remote_id
                   FROM _sync_conflict",
            )
            .fetch_one(&mut connection)
            .await
            .unwrap();
            (
                row.get::<i64, _>("count"),
                row.get::<i64, _>("local_id"),
                row.get::<i64, _>("remote_id"),
            )
        });
        assert_eq!(count, 1);
        assert_eq!((local_id, remote_id), (10, 20));

        remove_file(&local);
        remove_file(&peer);
    }

    #[test]
    fn sync_automatically_deduplicates_identical_records() {
        let local = test_path("identical-local");
        let peer = test_path("identical-peer");
        create_fixture(&local);
        create_fixture(&peer);
        insert_meal(&local, 10, "Soupe", "crème", "2026-01-01T10:00:00.000Z");
        insert_meal(&peer, 20, "Soupe", "crème", "2026-01-02T10:00:00.000Z");

        merge_snapshot(&local, &peer).unwrap();

        let mut connection = open_database(&local).unwrap();
        let count = tauri::async_runtime::block_on(async {
            sqlx::query("SELECT COUNT(*) AS count FROM meal")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count")
        });
        assert_eq!(count, 1);
        remove_file(&local);
        remove_file(&peer);
    }

    #[test]
    fn sync_deduplicates_concurrent_production_batches_and_children() {
        let local = test_path("production-local");
        let peer = test_path("production-peer");
        create_fixture(&local);
        create_fixture(&peer);
        use_production_schema(&local);
        use_production_schema(&peer);
        let mut local_connection = open_database(&local).unwrap();
        let mut peer_connection = open_database(&peer).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO production_batch
                   (id, menu_id, date, serving_id, status, created_at, _sync_updated_at)
                 VALUES (100, 10, '2026-11-09', 5, 'todo', '2026-11-01', '2026-11-01T10:00:00.000Z')",
            )
            .execute(&mut local_connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO production_site
                   (id, batch_id, site_id, included, people_count, weight_multiplier, max_size, _sync_updated_at)
                 VALUES (101, 100, 20, 1, 10, 1, '1/1', '2026-11-01T10:00:00.000Z')",
            )
            .execute(&mut local_connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO production_item
                   (id, batch_id, menu_meal_id, meal_id, meal_name, delivery_height,
                    quantity_per_person, unit_type, status, split_enabled, allow_overfill, _sync_updated_at)
                 VALUES (102, 100, 30, 40, 'Local', 10, 100, 'weight', 'todo', 0, 0, '2026-11-01T10:00:00.000Z')",
            )
            .execute(&mut local_connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO production_item_part
                   (id, production_item_id, name, proportion_kind, proportion_value,
                    unit_type, position, _sync_updated_at)
                 VALUES (103, 102, 'Local part', 'percent', 100, 'weight', 0, '2026-11-01T10:00:00.000Z')",
            )
            .execute(&mut local_connection)
            .await
            .unwrap();

            sqlx::query(
                "INSERT INTO production_batch
                   (id, menu_id, date, serving_id, status, created_at, _sync_updated_at)
                 VALUES (200, 10, '2026-11-09', 5, 'ongoing', '2026-11-01', '2026-11-02T10:00:00.000Z')",
            )
            .execute(&mut peer_connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO production_site
                   (id, batch_id, site_id, included, people_count, weight_multiplier, max_size, _sync_updated_at)
                 VALUES (201, 200, 20, 1, 20, 1, '1/2', '2026-11-02T10:00:00.000Z')",
            )
            .execute(&mut peer_connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO production_item
                   (id, batch_id, menu_meal_id, meal_id, meal_name, delivery_height,
                    quantity_per_person, unit_type, status, split_enabled, allow_overfill, _sync_updated_at)
                 VALUES (202, 200, 30, 40, 'Remote', 12, 120, 'weight', 'ongoing', 0, 0, '2026-11-02T10:00:00.000Z')",
            )
            .execute(&mut peer_connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO production_item_part
                   (id, production_item_id, name, proportion_kind, proportion_value,
                    unit_type, position, _sync_updated_at)
                 VALUES (203, 202, 'Remote part', 'percent', 100, 'weight', 0, '2026-11-02T10:00:00.000Z')",
            )
            .execute(&mut peer_connection)
            .await
            .unwrap();
        });
        drop(local_connection);
        drop(peer_connection);

        merge_snapshot(&local, &peer).unwrap();

        let mut connection = open_database(&local).unwrap();
        let results = tauri::async_runtime::block_on(async {
            let batch = sqlx::query(
                "SELECT COUNT(*) AS count, MIN(id) AS id, MIN(status) AS status FROM production_batch",
            )
            .fetch_one(&mut connection)
            .await
            .unwrap();
            let site = sqlx::query(
                "SELECT COUNT(*) AS count, MIN(batch_id) AS batch_id, MIN(people_count) AS people_count
                   FROM production_site",
            )
            .fetch_one(&mut connection)
            .await
            .unwrap();
            let item = sqlx::query(
                "SELECT COUNT(*) AS count, MIN(batch_id) AS batch_id, MIN(id) AS id, MIN(meal_name) AS meal_name
                   FROM production_item",
            )
            .fetch_one(&mut connection)
            .await
            .unwrap();
            let part = sqlx::query(
                "SELECT COUNT(*) AS count, MIN(production_item_id) AS item_id, MIN(name) AS name
                   FROM production_item_part",
            )
            .fetch_one(&mut connection)
            .await
            .unwrap();
            (
                (
                    batch.get::<i64, _>("count"),
                    batch.get::<i64, _>("id"),
                    batch.get::<String, _>("status"),
                ),
                (
                    site.get::<i64, _>("count"),
                    site.get::<i64, _>("batch_id"),
                    site.get::<i64, _>("people_count"),
                ),
                (
                    item.get::<i64, _>("count"),
                    item.get::<i64, _>("batch_id"),
                    item.get::<i64, _>("id"),
                    item.get::<String, _>("meal_name"),
                ),
                (
                    part.get::<i64, _>("count"),
                    part.get::<i64, _>("item_id"),
                    part.get::<String, _>("name"),
                ),
            )
        });
        assert_eq!(
            results,
            (
                (1, 100, "ongoing".to_string()),
                (1, 100, 20),
                (1, 100, 102, "Remote".to_string()),
                (1, 102, "Remote part".to_string())
            )
        );
        drop(connection);
        remove_file(&local);
        remove_file(&peer);
    }

    #[test]
    fn sync_deduplicates_ordered_records_and_keeps_the_newer_position() {
        let local = test_path("ordered-local");
        let peer = test_path("ordered-peer");
        create_fixture(&local);
        create_fixture(&peer);
        let mut connection = open_database(&local).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO serving (id, name, details, position, _sync_updated_at)
                 VALUES (10, 'Midi', 'jours', 0, '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
        });
        drop(connection);
        let mut connection = open_database(&peer).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO serving (id, name, details, position, _sync_updated_at)
                 VALUES (20, 'Midi', 'jours', 3, '2026-01-02T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
        });
        drop(connection);

        merge_snapshot(&local, &peer).unwrap();

        let mut connection = open_database(&local).unwrap();
        let (count, position, conflicts) = tauri::async_runtime::block_on(async {
            let row =
                sqlx::query("SELECT COUNT(*) AS count, MAX(position) AS position FROM serving")
                    .fetch_one(&mut connection)
                    .await
                    .unwrap();
            let conflicts = sqlx::query("SELECT COUNT(*) AS count FROM _sync_conflict")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count");
            (
                row.get::<i64, _>("count"),
                row.get::<i64, _>("position"),
                conflicts,
            )
        });
        assert_eq!(count, 1);
        assert_eq!(position, 3);
        assert_eq!(conflicts, 0);
        remove_file(&local);
        remove_file(&peer);
    }

    #[test]
    fn same_menu_is_merged_and_distinct_menu_items_are_unioned() {
        let local = test_path("menu-local");
        let peer = test_path("menu-peer");
        create_fixture(&local);
        create_fixture(&peer);
        insert_menu(&local, 10, None, "2026-01-01T10:00:00.000Z");
        insert_menu(&peer, 20, Some("holiday"), "2026-01-02T10:00:00.000Z");
        insert_menu_meal(&local, 100, 10, 5);
        insert_menu_meal(&peer, 200, 20, 6);

        merge_snapshot(&local, &peer).unwrap();

        let mut connection = open_database(&local).unwrap();
        let (menus, items, closure) = tauri::async_runtime::block_on(async {
            let menus = sqlx::query("SELECT COUNT(*) AS count FROM menu")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count");
            let items = sqlx::query("SELECT COUNT(*) AS count FROM menu_meal")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count");
            let closure = sqlx::query("SELECT closure_type FROM menu WHERE id = 10")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<Option<String>, _>("closure_type");
            (menus, items, closure)
        });
        assert_eq!(menus, 1);
        assert_eq!(items, 2);
        assert_eq!(closure.as_deref(), Some("holiday"));
        remove_file(&local);
        remove_file(&peer);
    }

    #[test]
    fn synced_tombstones_remove_deleted_rows() {
        let local = test_path("delete-local");
        let peer = test_path("delete-peer");
        create_fixture(&local);
        create_fixture(&peer);
        insert_meal(&local, 10, "Soupe", "crème", "2026-01-01T10:00:00.000Z");
        insert_meal(&peer, 10, "Soupe", "crème", "2026-01-01T10:00:00.000Z");
        let mut connection = open_database(&peer).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO _sync_tombstone (table_name, primary_key, deleted_at)
                 VALUES ('meal', '[10]', '2026-01-02T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
        });
        drop(connection);

        merge_snapshot(&local, &peer).unwrap();

        let mut connection = open_database(&local).unwrap();
        let count = tauri::async_runtime::block_on(async {
            sqlx::query("SELECT COUNT(*) AS count FROM meal")
                .fetch_one(&mut connection)
                .await
                .unwrap()
                .get::<i64, _>("count")
        });
        assert_eq!(count, 0);
        remove_file(&local);
        remove_file(&peer);
    }

    #[test]
    fn existing_ids_are_namespaced_once_and_relationships_stay_valid() {
        let local = test_path("ids");
        create_fixture(&local);
        let mut connection = open_database(&local).unwrap();
        tauri::async_runtime::block_on(async {
            sqlx::query(
                "INSERT INTO culinary_group (id, name, details, _sync_updated_at)
                 VALUES (5, 'Sandwich', '', '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO meal_type (id, name, details, _sync_updated_at)
                 VALUES (1, 'Plat', '', '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO meal (id, name, details, meal_type_id, culinary_group_id, _sync_updated_at)
                 VALUES (2, 'Soupe', 'crème', 1, 5, '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO serving (id, name, details, _sync_updated_at)
                 VALUES (3, 'Midi', '', '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO rotation (id, name, details, serving_id, _sync_updated_at)
                 VALUES (4, 'Pizza', '', 3, '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
        });
        drop(connection);

        assert_eq!(ensure_ids(&local, 1234).unwrap(), 5);
        assert_eq!(ensure_ids(&local, 1234).unwrap(), 5);

        let mut connection = open_database(&local).unwrap();
        let (meal_id, meal_type_id, culinary_group_id, group_id, rotation_id, rotation_serving_id) =
            tauri::async_runtime::block_on(async {
                let row = sqlx::query(
                    "SELECT id, meal_type_id, culinary_group_id FROM meal WHERE name = 'Soupe'",
                )
                .fetch_one(&mut connection)
                .await
                .unwrap();
                let group = sqlx::query("SELECT id FROM culinary_group WHERE name = 'Sandwich'")
                    .fetch_one(&mut connection)
                    .await
                    .unwrap()
                    .get::<i64, _>("id");
                let rotation =
                    sqlx::query("SELECT id, serving_id FROM rotation WHERE name = 'Pizza'")
                        .fetch_one(&mut connection)
                        .await
                        .unwrap();
                (
                    row.get::<i64, _>("id"),
                    row.get::<i64, _>("meal_type_id"),
                    row.get::<i64, _>("culinary_group_id"),
                    group,
                    rotation.get::<i64, _>("id"),
                    rotation.get::<i64, _>("serving_id"),
                )
            });
        assert_eq!(meal_id, 1_234_000_002);
        assert_eq!(meal_type_id, 1_234_000_001);
        assert_eq!(culinary_group_id, 1_234_000_005);
        assert_eq!(group_id, culinary_group_id);
        assert_eq!(rotation_id, 1_234_000_004);
        assert_eq!(rotation_serving_id, 1_234_000_003);
        remove_file(&local);
    }
}
