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
    view_state_json: Option<String>,
    device_id: String,
    pdf_bytes: Option<Vec<u8>>,
    snapshot_html: Option<String>,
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
        view_state_json.as_deref(),
        &device_id,
        pdf_bytes.as_deref(),
        snapshot_html.as_deref(),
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
            compute_page_breaks
        ])
        .run(tauri::generate_context!())
        .expect("error while running Marginalia");
}
