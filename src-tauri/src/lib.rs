mod sync;

use tauri::Manager;

#[tauri::command]
fn device_id() -> String {
    #[cfg(target_os = "macos")]
    let id = {
        // IOPlatformUUID survives renames, OS reinstalls, everything.
        std::process::Command::new("ioreg")
            .args(["-rd1", "-c", "IOPlatformExpertDevice"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| {
                s.lines()
                    .find(|l| l.contains("IOPlatformUUID"))
                    .and_then(|l| l.split('"').nth(3).map(|s| s.to_string()))
            })
    };

    #[cfg(target_os = "linux")]
    let id = std::fs::read_to_string("/etc/machine-id")
        .ok()
        .map(|s| s.trim().to_string());

    #[cfg(target_os = "windows")]
    let id = {
        std::process::Command::new("reg")
            .args([
                "query",
                r"HKLM\SOFTWARE\Microsoft\Cryptography",
                "/v",
                "MachineGuid",
            ])
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| {
                s.split_whitespace()
                    .find(|t| t.contains('-') && t.len() > 20)
                    .map(|s| s.to_string())
            })
    };

    id.unwrap_or_else(|| {
        // Fallback: hostname (still unique in practice for two chefs)
        std::process::Command::new("hostname")
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| "unknown-device".to_string())
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let database_path = data_dir.join("cuisine-du-parc.db");
            let state = sync::SyncState::start(&app.handle(), database_path, device_id());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            device_id,
            sync::sync_now,
            sync::sync_ensure_ids,
            sync::database_execute_transaction,
            sync::sync_conflicts,
            sync::resolve_sync_conflict,
            sync::sync_export_database,
            sync::sync_import_database,
            sync::sync_reset_database
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
