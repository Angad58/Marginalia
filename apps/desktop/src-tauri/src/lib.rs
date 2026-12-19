use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub default_library_dir: String,
}

fn resolve_default_library_dir() -> PathBuf {
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(profile)
            .join("Documents")
            .join("Marginalia Library");
    }
    PathBuf::from("Marginalia Library")
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Marginalia",
        version: env!("CARGO_PKG_VERSION"),
        default_library_dir: resolve_default_library_dir().to_string_lossy().into_owned(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_app_info])
        .run(tauri::generate_context!())
        .expect("error while running Marginalia");
}
