mod bridge;
mod paginator;
mod search;
mod storage;

use paginator::{ContentBlock, PageSlice};
use search::RustSearchHit;
use serde::Serialize;
use std::path::PathBuf;
use storage::LoadedBundle;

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

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn save_document_bundle(
    library_dir: String,
    doc_id: String,
    meta_json: String,
    frames_json: String,
    strokes_json: String,
    highlights_json: String,
    callouts_json: String,
    stickies_json: String,
    text_boxes_json: Option<String>,
    bookmarks_json: Option<String>,
    view_state_json: Option<String>,
    device_id: String,
    pdf_bytes: Option<Vec<u8>>,
    snapshot_html: Option<String>,
    block_doc_json: Option<String>,
) -> Result<(), String> {
    storage::save_bundle(
        &PathBuf::from(library_dir),
        &doc_id,
        &meta_json,
        &frames_json,
        &strokes_json,
        &highlights_json,
        &callouts_json,
        &stickies_json,
        text_boxes_json.as_deref(),
        bookmarks_json.as_deref(),
        view_state_json.as_deref(),
        &device_id,
        pdf_bytes.as_deref(),
        snapshot_html.as_deref(),
        block_doc_json.as_deref(),
    )
}

#[tauri::command]
fn load_document_bundle(
    library_dir: String,
    doc_id: String,
    device_id: String,
) -> Result<LoadedBundle, String> {
    storage::load_bundle(&PathBuf::from(library_dir), &doc_id, &device_id)
}

#[tauri::command]
fn list_library_documents(library_dir: String) -> Result<Vec<String>, String> {
    storage::list_document_metas(&PathBuf::from(library_dir))
}

#[tauri::command]
fn delete_document_bundle(library_dir: String, doc_id: String) -> Result<(), String> {
    storage::delete_bundle(&PathBuf::from(library_dir), &doc_id)
}

#[tauri::command]
fn search_library(library_dir: String, query: String) -> Vec<RustSearchHit> {
    search::search_library_bundles(&PathBuf::from(library_dir), &query)
}

#[tauri::command]
fn compute_page_breaks(
    blocks: Vec<ContentBlock>,
    total_height: f64,
    target_height: f64,
    min_page_height: f64,
) -> Vec<PageSlice> {
    paginator::compute_paragraph_aware_breaks(&blocks, total_height, target_height, min_page_height)
}

fn validate_external_url(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    let after_scheme = if lower.starts_with("https://") {
        &url["https://".len()..]
    } else if lower.starts_with("http://") {
        &url["http://".len()..]
    } else {
        return Err("Only http:// and https:// URLs are allowed".to_string());
    };
    if url
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '<' | '>'))
    {
        return Err("URL contains invalid control characters, whitespace, or unsafe delimiters".to_string());
    }
    let authority = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or("");
    let host = if host_port.starts_with('[') {
        host_port
            .split_once(']')
            .map(|(h, _)| h.trim_start_matches('['))
            .unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    if host.is_empty() {
        return Err("URL must include a non-empty host".to_string());
    }
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    validate_external_url(&url)?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| format!("Failed opening external URL: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Failed opening external URL: {e}"))?;
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Failed opening external URL: {e}"))?;
        return Ok(());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            bridge::spawn_clip_bridge(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            save_document_bundle,
            load_document_bundle,
            list_library_documents,
            delete_document_bundle,
            search_library,
            compute_page_breaks,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running Marginalia");
}

#[cfg(test)]
mod tests {
    use super::validate_external_url;

    #[test]
    fn validates_external_http_urls_and_rejects_unsafe_inputs() {
        assert!(validate_external_url("https://example.com/path?a=1#frag").is_ok());
        assert!(validate_external_url("http://localhost:3000/test").is_ok());
        assert!(validate_external_url("HTTPS://LENSACADEMY.ORG/a").is_ok());
        assert!(validate_external_url("https://[::1]:8080/ok").is_ok());

        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///C:/Windows/win.ini").is_err());
        assert!(validate_external_url("ftp://example.com").is_err());
        assert!(validate_external_url("https://example.com/with space").is_err());
        assert!(validate_external_url("https://example.com/\nfoo").is_err());
        assert!(validate_external_url("https://example.com/\0foo").is_err());
        assert!(validate_external_url("https://").is_err());
        assert!(validate_external_url("http://").is_err());
        assert!(validate_external_url("https:///path").is_err());
        assert!(validate_external_url("https://:8080").is_err());
        assert!(validate_external_url("https://user@").is_err());
        assert!(validate_external_url("https://example.com/\"quote").is_err());
        assert!(validate_external_url("https://example.com/<script>").is_err());
    }
}
