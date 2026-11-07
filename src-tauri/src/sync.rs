use serde::{Deserialize, Serialize};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteConnection},
    AssertSqlSafe, Connection, Row,
};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream, UdpSocket},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, State};

const DISCOVERY_PORT: u16 = 48_372;
const MAX_SNAPSHOT_SIZE: u64 = 512 * 1024 * 1024;
const PROTOCOL_VERSION: u32 = 1;
const SYNC_TABLES: &[&str] = &[
    "meal_type",
    "meal",
    "allergen",
    "serving",
    "serving_price",
    "weight_group",
    "site_chain",
    "site",
    "container",
    "meal_container",
    "menu",
    "menu_serving",
    "site_count",
    "menu_meal",
    "menu_meal_allergen",
    "production_sheet",
    "production_sheet_line",
    "rotation",
    "rotation_meal",
    "site_max_container",
];
const ID_TABLES: &[&str] = &[
    "meal_type",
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
    "site_count",
    "menu_meal",
    "production_sheet",
    "production_sheet_line",
    "rotation",
];
const NAMED_TABLES: &[&str] = &[
    "meal_type",
    "meal",
    "allergen",
    "serving",
    "weight_group",
    "site_chain",
    "container",
    "rotation",
];
const SYNC_REFERENCES: &[(&str, &str, &str)] = &[
    ("meal_type", "meal", "meal_type_id"),
    ("meal", "menu_meal", "meal_id"),
    ("meal", "rotation_meal", "meal_id"),
    ("meal", "meal_container", "meal_id"),
    ("allergen", "menu_meal_allergen", "allergen_id"),
    ("serving", "serving_price", "serving_id"),
    ("serving", "menu", "serving_id"),
    ("serving", "menu_serving", "serving_id"),
    ("weight_group", "site", "weight_group_id"),
    ("site_chain", "site", "chain_id"),
    ("site", "site_count", "site_id"),
    ("site", "production_sheet", "site_id"),
    ("site", "site_max_container", "site_id"),
    ("container", "meal_container", "container_id"),
    ("container", "production_sheet_line", "container_id"),
    ("container", "site_max_container", "container_id"),
    ("menu", "menu_serving", "menu_id"),
    ("menu", "site_count", "menu_id"),
    ("menu", "menu_meal", "menu_id"),
    ("menu", "production_sheet", "menu_id"),
    ("menu_meal", "menu_meal_allergen", "menu_meal_id"),
    ("menu_meal", "production_sheet_line", "menu_meal_id"),
    ("production_sheet", "production_sheet_line", "production_sheet_id"),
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
    network_error: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Beacon {
    protocol: u32,
    device_id: String,
    creator_id: u32,
    tcp_port: u16,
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

#[derive(Clone, Serialize)]
struct SyncStatus {
    status: String,
    message: String,
}

impl SyncState {
    pub fn start(app: &AppHandle, database_path: PathBuf, device_id: String) -> Self {
        let peers = Arc::new(Mutex::new(HashMap::<String, Peer>::new()));
        let network_error = match TcpListener::bind(("0.0.0.0", 0)) {
            Ok(listener) => match listener.local_addr().and_then(|address| {
                listener.set_nonblocking(true)?;
                Ok((listener, address.port()))
            }) {
                Ok((listener, port)) => {
                    start_tcp_listener(listener, app.clone(), database_path.clone(), device_id.clone());
                    start_discovery(
                        app.clone(),
                        device_id.clone(),
                        port,
                        Arc::clone(&peers),
                    )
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
) {
    thread::spawn(move || loop {
        match listener.accept() {
            Ok((stream, _)) => {
                let app = app.clone();
                let database_path = database_path.clone();
                let device_id = device_id.clone();
                thread::spawn(move || {
                    if let Err(error) =
                        handle_connection(stream, &app, &database_path, &device_id)
                    {
                        emit_status(&app, "error", &format!("Échec de synchronisation : {error}"));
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
    thread::spawn(move || {
        let beacon = Beacon {
            protocol: PROTOCOL_VERSION,
            device_id: device_id.clone(),
            creator_id: creator_id(&device_id),
            tcp_port,
        };
        let Ok(payload) = serde_json::to_vec(&beacon) else {
            return;
        };
        let broadcast = SocketAddr::from(([255, 255, 255, 255], DISCOVERY_PORT));
        let mut last_announcement = SystemTime::UNIX_EPOCH;
        let mut buffer = [0_u8; 2048];

        loop {
            if last_announcement.elapsed().unwrap_or_default() >= Duration::from_secs(2) {
                if let Err(error) = socket.send_to(&payload, broadcast) {
                    eprintln!("Sync discovery announcement failed: {error}");
                }
                last_announcement = SystemTime::now();
            }

            match socket.recv_from(&mut buffer) {
                Ok((length, source)) => {
                    let Ok(beacon) = serde_json::from_slice::<Beacon>(&buffer[..length]) else {
                        continue;
                    };
                    if beacon.protocol != PROTOCOL_VERSION || beacon.device_id == device_id {
                        continue;
                    }
                    let peer = Peer {
                        address: SocketAddr::new(source.ip(), beacon.tcp_port),
                        device_id: beacon.device_id,
                        creator_id: beacon.creator_id,
                    };
                    if let Ok(mut known_peers) = peers.lock() {
                        known_peers.insert(peer.device_id.clone(), peer);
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

fn emit_status(app: &AppHandle, status: &str, message: &str) {
    let _ = app.emit(
        "sync-status",
        SyncStatus {
            status: status.to_string(),
            message: message.to_string(),
        },
    );
}

fn handle_connection(
    mut stream: TcpStream,
    app: &AppHandle,
    database_path: &Path,
    device_id: &str,
) -> Result<(), String> {
    stream
        .set_read_timeout(Some(Duration::from_secs(120)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(120)))
        .map_err(|error| error.to_string())?;
    let request: Handshake = read_json(&mut stream)?;
    let local_passphrase = read_passphrase(database_path)?;
    let error = if request.protocol != PROTOCOL_VERSION {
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
    merge_snapshot(database_path, &incoming)?;
    let response = create_snapshot(database_path)?;
    send_snapshot(&mut stream, &response)?;
    remove_file(&incoming);
    remove_file(&response);
    emit_status(app, "synced", "Synchronisation terminée.");
    Ok(())
}

fn sync_peer(
    state: &SyncState,
    peer: &Peer,
    app: &AppHandle,
    passphrase: &str,
) -> Result<(), String> {
    let mut stream = TcpStream::connect_timeout(&peer.address, Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(120)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(120)))
        .map_err(|error| error.to_string())?;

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
        return Err("Les identifiants de ces ordinateurs sont trop proches pour synchroniser.".to_string());
    }

    emit_status(
        app,
        "syncing",
        &format!("Échange des modifications avec l’ordinateur {}…", response.peer_role),
    );
    let outgoing = create_snapshot(&state.database_path)?;
    send_snapshot(&mut stream, &outgoing)?;
    let incoming = receive_snapshot(&mut stream, &state.database_path)?;
    merge_snapshot(&state.database_path, &incoming)?;
    remove_file(&outgoing);
    remove_file(&incoming);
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

fn read_passphrase(path: &Path) -> Result<String, String> {
    let mut connection = open_database(path)?;
    tauri::async_runtime::block_on(async {
        sqlx::query("SELECT value FROM app_setting WHERE key = 'sync_passphrase'")
            .fetch_optional(&mut connection)
            .await
            .map(|row| row.map(|row| row.get::<String, _>("value")).unwrap_or_default())
    })
    .map_err(|error| error.to_string())
}

fn create_snapshot(database_path: &Path) -> Result<PathBuf, String> {
    let snapshot_path = temporary_path(database_path);
    let mut connection = open_database(database_path)?;
    tauri::async_runtime::block_on(async {
        sqlx::query("VACUUM INTO ?")
            .bind(snapshot_path.to_string_lossy().to_string())
            .execute(&mut connection)
            .await
    })
    .map_err(|error| error.to_string())?;
    Ok(snapshot_path)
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
            eprintln!("Unable to remove sync temporary file {}: {error}", path.display());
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
        return Err("La base de données dépasse la taille maximale de synchronisation.".to_string());
    }
    stream
        .write_all(&length.to_be_bytes())
        .map_err(|error| error.to_string())?;
    io::copy(&mut file, stream).map_err(|error| error.to_string())?;
    Ok(())
}

fn receive_snapshot(stream: &mut TcpStream, database_path: &Path) -> Result<PathBuf, String> {
    let mut length_bytes = [0_u8; 8];
    stream
        .read_exact(&mut length_bytes)
        .map_err(|error| error.to_string())?;
    let length = u64::from_be_bytes(length_bytes);
    if length == 0 || length > MAX_SNAPSHOT_SIZE {
        return Err("Taille de base de données reçue invalide.".to_string());
    }
    let path = temporary_path(database_path);
    let mut file = File::create(&path).map_err(|error| error.to_string())?;
    let mut limited_stream = (&mut *stream).take(length);
    io::copy(&mut limited_stream, &mut file).map_err(|error| error.to_string())?;
    file.flush().map_err(|error| error.to_string())?;
    if file.metadata().map_err(|error| error.to_string())?.len() != length {
        remove_file(&path);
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
                .await?
                ;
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
                    .filter(|column| column.as_str() != "id" && column.as_str() != "_sync_updated_at")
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
                .collect::<Vec<_>>()
                ;
            let incoming_values = mutable_columns
                .iter()
                .map(|column| format!("excluded.{}", quote_identifier(column)))
                .collect::<Vec<_>>()
                .join(", ");
            let existing_values = mutable_columns
                .iter()
                .map(|column| {
                    format!(
                        "main.{quoted_table}.{}",
                        quote_identifier(column)
                    )
                })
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
                .filter(|column| column != "id" && column != "_sync_updated_at")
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
pub fn sync_now(
    state: State<'_, SyncState>,
    app: AppHandle,
    force: bool,
) -> Result<(), String> {
    if let Some(error) = &state.network_error {
        emit_status(
            &app,
            "error",
            &format!("La synchronisation réseau n’a pas pu démarrer : {error}"),
        );
        return Err(error.clone());
    }
    let passphrase = read_passphrase(&state.database_path)?;
    if passphrase.trim().is_empty() {
        emit_status(
            &app,
            "disabled",
            "Configurez une phrase secrète dans les paramètres pour activer la synchronisation.",
        );
        return Ok(());
    }
    let peers = state
        .peer_list()
        .into_iter()
        .filter(|peer| force || state.device_id < peer.device_id)
        .collect::<Vec<_>>();
    if peers.is_empty() {
        emit_status(
            &app,
            if state.peer_list().is_empty() { "offline" } else { "waiting" },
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
pub fn sync_ensure_ids(state: State<'_, SyncState>) -> Result<(), String> {
    ensure_ids(&state.database_path, state.creator_id)
}

fn ensure_ids(database_path: &Path, creator_id: u32) -> Result<(), String> {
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
            ("serving_price", "serving_id"),
            ("site", "chain_id"),
            ("site", "weight_group_id"),
            ("meal_container", "meal_id"),
            ("meal_container", "container_id"),
            ("menu", "serving_id"),
            ("menu_serving", "menu_id"),
            ("menu_serving", "serving_id"),
            ("site_count", "menu_id"),
            ("site_count", "site_id"),
            ("menu_meal", "menu_id"),
            ("menu_meal", "meal_id"),
            ("menu_meal_allergen", "menu_meal_id"),
            ("menu_meal_allergen", "allergen_id"),
            ("production_sheet", "menu_id"),
            ("production_sheet", "site_id"),
            ("production_sheet_line", "production_sheet_id"),
            ("production_sheet_line", "menu_meal_id"),
            ("production_sheet_line", "container_id"),
            ("rotation_meal", "rotation_id"),
            ("rotation_meal", "meal_id"),
            ("site_max_container", "site_id"),
            ("site_max_container", "container_id"),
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
        sqlx::query(
            "INSERT INTO app_setting (key, value) VALUES (?, ?)
             ON CONFLICT(key) DO UPDATE
               SET value = MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))",
        )
        .bind(format!("id_sequence_{creator_id}"))
        .bind(max_sequence.to_string())
        .execute(&mut *transaction)
        .await?;
        sqlx::query("DELETE FROM _sync_runtime WHERE key = 'merging'")
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await.map(|_| ())
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn sync_conflicts(state: State<'_, SyncState>) -> Result<Vec<Conflict>, String> {
    let mut connection = open_database(&state.database_path)?;
    tauri::async_runtime::block_on(async {
        let mut conflicts = Vec::new();
        for table in NAMED_TABLES {
            let quoted_table = quote_identifier(table);
            let columns = sqlx::query(AssertSqlSafe(format!(
                "PRAGMA table_info({quoted_table})"
            )))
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
    if !NAMED_TABLES.contains(&table_name.as_str())
        || local_id >= remote_id
        || !["keep_first", "keep_second", "keep_both"].contains(&strategy.as_str())
    {
        return Err("Conflit de synchronisation invalide.".to_string());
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
                           date TEXT,
                           serving_id INTEGER,
                           closure_type TEXT,
                           menu_id INTEGER,
                           meal_id INTEGER,
                           quantity REAL,
                           meal_type_id INTEGER,
                           chain_id INTEGER,
                           weight_group_id INTEGER,
                           site_id INTEGER,
                           container_id INTEGER,
                           allergen_id INTEGER,
                           menu_meal_id INTEGER,
                           production_sheet_id INTEGER,
                           rotation_id INTEGER,
                           _sync_updated_at TEXT NOT NULL
                         )"
                    )
                } else {
                    format!(
                        "CREATE TABLE {quoted} (
                           row_key INTEGER PRIMARY KEY,
                           meal_id INTEGER,
                           container_id INTEGER,
                           rotation_id INTEGER,
                           allergen_id INTEGER,
                           menu_meal_id INTEGER,
                           menu_id INTEGER,
                           site_id INTEGER,
                           weight_group_id INTEGER,
                           chain_id INTEGER,
                           serving_id INTEGER,
                           production_sheet_id INTEGER,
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
                "INSERT INTO meal_type (id, name, details, _sync_updated_at)
                 VALUES (1, 'Plat', '', '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO meal (id, name, details, meal_type_id, _sync_updated_at)
                 VALUES (2, 'Soupe', 'crème', 1, '2026-01-01T10:00:00.000Z')",
            )
            .execute(&mut connection)
            .await
            .unwrap();
        });
        drop(connection);

        ensure_ids(&local, 1234).unwrap();
        ensure_ids(&local, 1234).unwrap();

        let mut connection = open_database(&local).unwrap();
        let (meal_id, meal_type_id, sequence) = tauri::async_runtime::block_on(async {
            let row = sqlx::query("SELECT id, meal_type_id FROM meal WHERE name = 'Soupe'")
                .fetch_one(&mut connection)
                .await
                .unwrap();
            let sequence = sqlx::query(
                "SELECT value FROM app_setting WHERE key = 'id_sequence_1234'",
            )
            .fetch_one(&mut connection)
            .await
            .unwrap()
            .get::<String, _>("value");
            (
                row.get::<i64, _>("id"),
                row.get::<i64, _>("meal_type_id"),
                sequence,
            )
        });
        assert_eq!(meal_id, 1_234_000_002);
        assert_eq!(meal_type_id, 1_234_000_001);
        assert_eq!(sequence, "2");
        remove_file(&local);
    }
}
