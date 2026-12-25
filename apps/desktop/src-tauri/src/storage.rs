use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};

static TMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn doc_lock(dir: &Path) -> Arc<Mutex<()>> {
    static DOC_LOCKS: OnceLock<Mutex<HashMap<PathBuf, Weak<Mutex<()>>>>> = OnceLock::new();
    let map_mutex = DOC_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = map_mutex.lock().unwrap_or_else(|e| e.into_inner());
    if map.len() > 64 {
        map.retain(|_, w| w.strong_count() > 0);
    }
    let key: PathBuf = dir.components().collect();
    if let Some(existing) = map.get(&key).and_then(|w| w.upgrade()) {
        return existing;
    }
    let lock = Arc::new(Mutex::new(()));
    map.insert(key, Arc::downgrade(&lock));
    lock
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoadedBundle {
    pub doc_id: String,
    pub meta_json: String,
    pub frames_json: Option<String>,
    pub strokes_json: Option<String>,
    pub highlights_json: Option<String>,
    pub callouts_json: Option<String>,
    pub stickies_json: Option<String>,
    pub text_boxes_json: Option<String>,
    pub bookmarks_json: Option<String>,
    pub view_state_json: Option<String>,
    pub pdf_bytes: Option<Vec<u8>>,
    pub snapshot_html: Option<String>,
    pub block_doc_json: Option<String>,
}

/// Writes bytes atomically using a temporary file + fsync + rename so cloud sync tools
/// (OneDrive, Google Drive, Dropbox, Syncthing) never observe partial or corrupted JSON.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating directory: {e}"))?;
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("bundle");
    let seq = TMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let tmp_path = path.with_file_name(format!(".{file_name}.tmp.{}.{seq}", std::process::id()));

    {
        let mut file = File::create(&tmp_path)
            .map_err(|e| format!("Failed creating temp file {}: {e}", tmp_path.display()))?;
        if let Err(e) = file.write_all(bytes) {
            drop(file);
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed writing temp file: {e}"));
        }
        if let Err(e) = file.sync_all() {
            drop(file);
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed fsync on temp file: {e}"));
        }
    }

    if let Err(e) = fs::remove_file(path) {
        if e.kind() != ErrorKind::NotFound {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed replacing existing file: {e}"));
        }
    }
    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed atomic rename to {}: {e}", path.display()));
    }
    Ok(())
}

fn bundle_dir(library_dir: &Path, doc_id: &str) -> PathBuf {
    library_dir.join("docs").join(doc_id)
}

#[allow(clippy::too_many_arguments)]
pub fn save_bundle(
    library_dir: &Path,
    doc_id: &str,
    meta_json: &str,
    frames_json: &str,
    strokes_json: &str,
    highlights_json: &str,
    callouts_json: &str,
    stickies_json: &str,
    text_boxes_json: Option<&str>,
    bookmarks_json: Option<&str>,
    view_state_json: Option<&str>,
    device_id: &str,
    pdf_bytes: Option<&[u8]>,
    snapshot_html: Option<&str>,
    block_doc_json: Option<&str>,
) -> Result<(), String> {
    let dir = bundle_dir(library_dir, doc_id);
    let doc_mutex = doc_lock(&dir);
    let _guard = doc_mutex.lock().unwrap_or_else(|e| e.into_inner());
    let ann_dir = dir.join("annotations");

    write_atomic(&dir.join("meta.json"), meta_json.as_bytes())?;
    write_atomic(&dir.join("frames.json"), frames_json.as_bytes())?;
    write_atomic(&ann_dir.join("strokes.json"), strokes_json.as_bytes())?;
    write_atomic(&ann_dir.join("highlights.json"), highlights_json.as_bytes())?;
    write_atomic(&ann_dir.join("callouts.json"), callouts_json.as_bytes())?;
    write_atomic(&ann_dir.join("stickies.json"), stickies_json.as_bytes())?;
    if let Some(tb) = text_boxes_json {
        write_atomic(&ann_dir.join("text_boxes.json"), tb.as_bytes())?;
    }
    if let Some(bm) = bookmarks_json {
        write_atomic(&ann_dir.join("bookmarks.json"), bm.as_bytes())?;
    }

    if let Some(vs) = view_state_json {
        let safe_device = device_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect::<String>();
        let vs_name = format!("view-state.{safe_device}.json");
        write_atomic(&dir.join(vs_name), vs.as_bytes())?;
    }

    if let Some(bytes) = pdf_bytes {
        let pdf_path = dir.join("source.pdf");
        if !pdf_path.exists() {
            write_atomic(&pdf_path, bytes)?;
        }
    }

    if let Some(html) = snapshot_html {
        let snap_path = dir.join("snapshot").join("index.html");
        if !snap_path.exists() {
            write_atomic(&snap_path, html.as_bytes())?;
        }
    }

    if let Some(block_doc) = block_doc_json {
        write_atomic(&dir.join("blocks.json"), block_doc.as_bytes())?;
    }

    Ok(())
}

pub fn load_bundle(
    library_dir: &Path,
    doc_id: &str,
    device_id: &str,
) -> Result<LoadedBundle, String> {
    let dir = bundle_dir(library_dir, doc_id);
    let doc_mutex = doc_lock(&dir);
    let _guard = doc_mutex.lock().unwrap_or_else(|e| e.into_inner());
    let ann_dir = dir.join("annotations");

    let meta_json = fs::read_to_string(dir.join("meta.json"))
        .map_err(|e| format!("Failed reading meta.json: {e}"))?;
    let frames_json = fs::read_to_string(dir.join("frames.json")).ok();
    let strokes_json = fs::read_to_string(ann_dir.join("strokes.json")).ok();
    let highlights_json = fs::read_to_string(ann_dir.join("highlights.json")).ok();
    let callouts_json = fs::read_to_string(ann_dir.join("callouts.json")).ok();
    let stickies_json = fs::read_to_string(ann_dir.join("stickies.json")).ok();
    let text_boxes_json = fs::read_to_string(ann_dir.join("text_boxes.json")).ok();
    let bookmarks_json = fs::read_to_string(ann_dir.join("bookmarks.json")).ok();

    let safe_device = device_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect::<String>();
    let view_state_json = fs::read_to_string(dir.join(format!("view-state.{safe_device}.json"))).ok();
    let pdf_bytes = fs::read(dir.join("source.pdf")).ok();
    let snapshot_html = fs::read_to_string(dir.join("snapshot").join("index.html")).ok();
    let block_doc_json = fs::read_to_string(dir.join("blocks.json")).ok();

    Ok(LoadedBundle {
        doc_id: doc_id.to_string(),
        meta_json,
        frames_json,
        strokes_json,
        highlights_json,
        callouts_json,
        stickies_json,
        text_boxes_json,
        bookmarks_json,
        view_state_json,
        pdf_bytes,
        snapshot_html,
        block_doc_json,
    })
}

pub fn list_document_metas(library_dir: &Path) -> Result<Vec<String>, String> {
    let docs_dir = library_dir.join("docs");
    if !docs_dir.exists() {
        return Ok(Vec::new());
    }

    let mut metas = Vec::new();
    let entries = fs::read_dir(&docs_dir).map_err(|e| format!("Failed reading docs dir: {e}"))?;
    for entry in entries.flatten() {
        let meta_path = entry.path().join("meta.json");
        if meta_path.is_file() {
            if let Ok(text) = fs::read_to_string(meta_path) {
                metas.push(text);
            }
        }
    }
    Ok(metas)
}

pub fn delete_bundle(library_dir: &Path, doc_id: &str) -> Result<(), String> {
    let dir = bundle_dir(library_dir, doc_id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Failed removing bundle: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_atomic_bundle_and_isolates_device_view_state() {
        let tmp = std::env::temp_dir().join(format!("marginalia_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        save_bundle(
            &tmp,
            "doc-1",
            r#"{"id":"doc-1","title":"Test Book"}"#,
            r#"[]"#,
            r#"[{"id":"s1"}]"#,
            r#"[{"id":"h1"}]"#,
            r#"[{"id":"c1"}]"#,
            r#"[{"id":"st1"}]"#,
            Some(r#"[{"id":"tb1","text":"Margin note"}]"#),
            Some(r#"[{"id":"bm1","pageId":"p1","pageIndex":0,"label":"Key figure","kind":"manual"}]"#),
            Some(r#"{"deviceId":"pc","scale":1.2}"#),
            "pc",
            Some(b"%PDF-1.7 test"),
            Some("<html><body>Clipped</body></html>"),
            Some(r#"{"irVersion":1,"title":"Test Book","blocks":[]}"#),
        )
        .expect("save should succeed");

        let loaded_pc = load_bundle(&tmp, "doc-1", "pc").expect("load pc should succeed");
        assert!(loaded_pc.view_state_json.unwrap().contains("1.2"));
        assert!(loaded_pc.callouts_json.unwrap().contains("c1"));
        assert!(loaded_pc.stickies_json.unwrap().contains("st1"));
        assert!(loaded_pc.text_boxes_json.unwrap().contains("tb1"));
        assert!(loaded_pc.bookmarks_json.unwrap().contains("bm1"));
        assert_eq!(loaded_pc.pdf_bytes.unwrap(), b"%PDF-1.7 test");
        assert!(loaded_pc.snapshot_html.unwrap().contains("Clipped"));
        assert!(loaded_pc.block_doc_json.unwrap().contains("irVersion"));

        let loaded_laptop =
            load_bundle(&tmp, "doc-1", "hp-laptop").expect("load laptop should succeed");
        assert!(loaded_laptop.view_state_json.is_none());
        assert!(loaded_laptop.strokes_json.unwrap().contains("s1"));

        // Legacy bundle without text_boxes.json or blocks.json loads cleanly with None
        save_bundle(
            &tmp,
            "doc-legacy",
            r#"{"id":"doc-legacy","title":"Legacy"}"#,
            r#"[]"#,
            r#"[]"#,
            r#"[]"#,
            r#"[]"#,
            r#"[]"#,
            None,
            None,
            None,
            "pc",
            None,
            None,
            None,
        )
        .expect("legacy save should succeed");

        let loaded_legacy = load_bundle(&tmp, "doc-legacy", "pc").expect("load legacy should succeed");
        assert!(loaded_legacy.text_boxes_json.is_none());
        assert!(loaded_legacy.bookmarks_json.is_none());
        assert!(loaded_legacy.block_doc_json.is_none());

        let metas = list_document_metas(&tmp).expect("list should succeed");
        assert_eq!(metas.len(), 2);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn concurrent_saves_to_same_doc_do_not_collide_or_corrupt() {
        let tmp = std::env::temp_dir().join(format!(
            "marginalia_concurrency_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);

        let threads: Vec<_> = (0..8)
            .map(|tid| {
                let lib_dir = tmp.clone();
                std::thread::spawn(move || {
                    for iter in 0..15 {
                        let meta = format!(
                            r#"{{"id":"shared-doc","title":"Writer {tid}-{iter}"}}"#
                        );
                        let strokes = format!(r#"[{{"id":"s-{tid}-{iter}"}}]"#);
                        save_bundle(
                            &lib_dir,
                            "shared-doc",
                            &meta,
                            r#"[]"#,
                            &strokes,
                            r#"[]"#,
                            r#"[]"#,
                            r#"[]"#,
                            Some(r#"[]"#),
                            Some(r#"[]"#),
                            Some(r#"{"scale":1.0}"#),
                            "pc",
                            None,
                            None,
                            Some(r#"{"irVersion":1,"title":"Concurrent","blocks":[]}"#),
                        )
                        .expect("concurrent save_bundle must not fail");
                    }
                })
            })
            .collect();

        for handle in threads {
            handle.join().expect("worker thread panicked");
        }

        let loaded = load_bundle(&tmp, "shared-doc", "pc").expect("load after concurrent saves");
        assert!(loaded.meta_json.contains("\"id\":\"shared-doc\""));
        assert!(loaded.strokes_json.unwrap().contains("\"id\":\"s-"));
        assert!(loaded.block_doc_json.unwrap().contains("\"irVersion\":1"));

        // Ensure no leftover temporary files remain in the bundle directory
        let doc_dir = bundle_dir(&tmp, "shared-doc");
        for entry in fs::read_dir(&doc_dir).unwrap().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            assert!(!name.contains(".tmp."), "leftover temp file: {name}");
        }

        let _ = fs::remove_dir_all(&tmp);
    }
}
