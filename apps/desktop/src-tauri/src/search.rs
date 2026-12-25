use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RustSearchHit {
    pub doc_id: String,
    pub doc_title: String,
    pub kind: String,
    pub snippet: String,
    pub target_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FileStamp {
    modified: Option<SystemTime>,
    len: u64,
}

#[derive(Clone, Debug)]
struct IndexedEntry {
    kind: String,
    text: String,
    text_lower: String,
    target_id: Option<String>,
}

#[derive(Default, Clone, Debug)]
struct CachedDocIndex {
    doc_id: String,
    doc_title: String,
    doc_title_lower: String,
    meta_stamp: Option<FileStamp>,
    blocks_stamp: Option<FileStamp>,
    highlights_stamp: Option<FileStamp>,
    stickies_stamp: Option<FileStamp>,
    text_boxes_stamp: Option<FileStamp>,
    blocks: Vec<IndexedEntry>,
    highlights: Vec<IndexedEntry>,
    stickies: Vec<IndexedEntry>,
    text_boxes: Vec<IndexedEntry>,
}

#[derive(Default)]
struct LibrarySearchIndex {
    libraries: HashMap<PathBuf, HashMap<PathBuf, CachedDocIndex>>,
}

static SEARCH_INDEX: OnceLock<Mutex<LibrarySearchIndex>> = OnceLock::new();

fn get_search_index() -> &'static Mutex<LibrarySearchIndex> {
    SEARCH_INDEX.get_or_init(|| Mutex::new(LibrarySearchIndex::default()))
}

fn read_file_stamp(path: &Path) -> Option<FileStamp> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    Some(FileStamp {
        modified: meta.modified().ok(),
        len: meta.len(),
    })
}

fn extract_inlines_plain_text(inlines: &Value, out: &mut String) {
    let Some(arr) = inlines.as_array() else {
        return;
    };
    for node in arr {
        let node_type = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match node_type {
            "text" => {
                if let Some(t) = node.get("text").and_then(|v| v.as_str()) {
                    out.push_str(t);
                }
            }
            "link" => {
                if let Some(children) = node.get("children") {
                    extract_inlines_plain_text(children, out);
                }
            }
            "inline-math" => {
                if let Some(t) = node.get("fallbackText").and_then(|v| v.as_str()) {
                    out.push_str(t);
                }
            }
            "inline-image" => {
                if let Some(t) = node.get("alt").and_then(|v| v.as_str()) {
                    out.push_str(t);
                }
            }
            "badge" => {
                if let Some(t) = node.get("text").and_then(|v| v.as_str()) {
                    out.push_str(t);
                }
            }
            _ => {}
        }
    }
}

fn push_body_entry(entries: &mut Vec<IndexedEntry>, text: String, target_id: Option<String>) {
    if text.trim().is_empty() {
        return;
    }
    let text_lower = text.to_lowercase();
    entries.push(IndexedEntry {
        kind: "body".into(),
        text,
        text_lower,
        target_id,
    });
}

fn extract_table_row_text(row: &Value) -> String {
    let Some(cells) = row.as_array() else {
        return String::new();
    };
    let mut parts = Vec::new();
    for cell in cells {
        let mut cell_text = String::new();
        extract_inlines_plain_text(cell, &mut cell_text);
        let trimmed = cell_text.trim();
        if !trimmed.is_empty() {
            parts.push(trimmed.to_string());
        }
    }
    parts.join(" | ")
}

fn collect_block_entries(block: &Value, entries: &mut Vec<IndexedEntry>) {
    let block_id = block
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(String::from);
    let block_type = block.get("type").and_then(|v| v.as_str()).unwrap_or("");

    match block_type {
        "heading" | "paragraph" => {
            if let Some(inlines) = block.get("inlines") {
                let mut text = String::new();
                extract_inlines_plain_text(inlines, &mut text);
                push_body_entry(entries, text, block_id);
            }
        }
        "blockquote" => {
            if let Some(children) = block.get("children").and_then(|v| v.as_array()) {
                for child in children {
                    collect_block_entries(child, entries);
                }
            }
            if let Some(citation) = block.get("citation").and_then(|v| v.as_str()) {
                push_body_entry(entries, citation.to_string(), block_id);
            }
        }
        "list" => {
            if let Some(items) = block.get("items").and_then(|v| v.as_array()) {
                for item in items {
                    if let Some(inlines) = item.get("inlines") {
                        let mut text = String::new();
                        extract_inlines_plain_text(inlines, &mut text);
                        push_body_entry(entries, text, block_id.clone());
                    }
                    if let Some(children) = item.get("children").and_then(|v| v.as_array()) {
                        for child in children {
                            collect_block_entries(child, entries);
                        }
                    }
                }
            }
        }
        "callout" => {
            if let Some(title) = block.get("title").and_then(|v| v.as_str()) {
                push_body_entry(entries, title.to_string(), block_id);
            }
            if let Some(children) = block.get("children").and_then(|v| v.as_array()) {
                for child in children {
                    collect_block_entries(child, entries);
                }
            }
        }
        "columns" => {
            if let Some(columns) = block.get("columns").and_then(|v| v.as_array()) {
                for col in columns {
                    if let Some(col_blocks) = col.as_array() {
                        for child in col_blocks {
                            collect_block_entries(child, entries);
                        }
                    }
                }
            }
        }
        "table" => {
            let mut lines = Vec::new();
            if let Some(caption) = block.get("caption").and_then(|v| v.as_str()) {
                if !caption.trim().is_empty() {
                    lines.push(caption.to_string());
                }
            }
            if let Some(headers) = block.get("headers").and_then(|v| v.as_array()) {
                for row in headers {
                    let row_text = extract_table_row_text(row);
                    if !row_text.is_empty() {
                        lines.push(row_text);
                    }
                }
            }
            if let Some(rows) = block.get("rows").and_then(|v| v.as_array()) {
                for row in rows {
                    let row_text = extract_table_row_text(row);
                    if !row_text.is_empty() {
                        lines.push(row_text);
                    }
                }
            }
            push_body_entry(entries, lines.join("\n"), block_id);
        }
        "code" => {
            let mut parts = Vec::new();
            if let Some(caption) = block.get("caption").and_then(|v| v.as_str()) {
                if !caption.trim().is_empty() {
                    parts.push(caption);
                }
            }
            if let Some(code) = block.get("code").and_then(|v| v.as_str()) {
                if !code.trim().is_empty() {
                    parts.push(code);
                }
            }
            push_body_entry(entries, parts.join("\n"), block_id);
        }
        "math" => {
            if let Some(fallback) = block.get("fallbackText").and_then(|v| v.as_str()) {
                push_body_entry(entries, fallback.to_string(), block_id);
            }
        }
        "image" => {
            let mut parts = Vec::new();
            if let Some(alt) = block.get("alt").and_then(|v| v.as_str()) {
                if !alt.trim().is_empty() {
                    parts.push(alt);
                }
            }
            if let Some(caption) = block.get("caption").and_then(|v| v.as_str()) {
                if !caption.trim().is_empty() {
                    parts.push(caption);
                }
            }
            push_body_entry(entries, parts.join("\n"), block_id);
        }
        "disclosure" => {
            if let Some(summary) = block.get("summary") {
                let mut text = String::new();
                extract_inlines_plain_text(summary, &mut text);
                push_body_entry(entries, text, block_id);
            }
            if let Some(children) = block.get("children").and_then(|v| v.as_array()) {
                for child in children {
                    collect_block_entries(child, entries);
                }
            }
        }
        "tabs" => {
            if let Some(tabs) = block.get("tabs").and_then(|v| v.as_array()) {
                for tab in tabs {
                    if let Some(label) = tab.get("label").and_then(|v| v.as_str()) {
                        push_body_entry(entries, label.to_string(), block_id.clone());
                    }
                    if let Some(children) = tab.get("children").and_then(|v| v.as_array()) {
                        for child in children {
                            collect_block_entries(child, entries);
                        }
                    }
                }
            }
        }
        "svg-figure" => {
            let mut parts = Vec::new();
            if let Some(caption) = block.get("caption").and_then(|v| v.as_str()) {
                if !caption.trim().is_empty() {
                    parts.push(caption);
                }
            }
            if let Some(fallback) = block.get("fallbackText").and_then(|v| v.as_str()) {
                if !fallback.trim().is_empty() {
                    parts.push(fallback);
                }
            }
            push_body_entry(entries, parts.join("\n"), block_id);
        }
        "raw-fragment" => {
            if let Some(fallback) = block.get("fallbackText").and_then(|v| v.as_str()) {
                push_body_entry(entries, fallback.to_string(), block_id);
            }
        }
        _ => {}
    }
}

fn parse_blocks_entries(path: &Path) -> Vec<IndexedEntry> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(doc) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    if let Some(blocks) = doc.get("blocks").and_then(|v| v.as_array()) {
        for block in blocks {
            collect_block_entries(block, &mut entries);
        }
    }
    if let Some(footnotes) = doc.get("footnotes").and_then(|v| v.as_object()) {
        for fn_blocks in footnotes.values() {
            if let Some(arr) = fn_blocks.as_array() {
                for block in arr {
                    collect_block_entries(block, &mut entries);
                }
            }
        }
    }
    entries
}

fn parse_highlights_entries(path: &Path) -> Vec<IndexedEntry> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(arr) = serde_json::from_str::<Vec<Value>>(&raw) else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    for hl in arr {
        let exact = hl.get("exactText").and_then(|v| v.as_str()).unwrap_or("");
        if exact.trim().is_empty() {
            continue;
        }
        let source = hl.get("source").and_then(|v| v.as_str()).unwrap_or("");
        entries.push(IndexedEntry {
            kind: if source == "pen-underline" {
                "underline".into()
            } else {
                "highlight".into()
            },
            text: exact.to_string(),
            text_lower: exact.to_lowercase(),
            target_id: hl.get("id").and_then(|v| v.as_str()).map(String::from),
        });
    }
    entries
}

fn parse_stickies_entries(path: &Path) -> Vec<IndexedEntry> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(arr) = serde_json::from_str::<Vec<Value>>(&raw) else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    for st in arr {
        let text = st.get("typedText").and_then(|v| v.as_str()).unwrap_or("");
        if text.trim().is_empty() {
            continue;
        }
        entries.push(IndexedEntry {
            kind: "sticky".into(),
            text: text.to_string(),
            text_lower: text.to_lowercase(),
            target_id: st.get("id").and_then(|v| v.as_str()).map(String::from),
        });
    }
    entries
}

fn parse_text_boxes_entries(path: &Path) -> Vec<IndexedEntry> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(arr) = serde_json::from_str::<Vec<Value>>(&raw) else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    for tb in arr {
        let text = tb.get("text").and_then(|v| v.as_str()).unwrap_or("");
        if text.trim().is_empty() {
            continue;
        }
        entries.push(IndexedEntry {
            kind: "textbox".into(),
            text: text.to_string(),
            text_lower: text.to_lowercase(),
            target_id: tb.get("id").and_then(|v| v.as_str()).map(String::from),
        });
    }
    entries
}

fn refresh_doc_entry(dir: &Path, entry: &mut CachedDocIndex) -> bool {
    let meta_path = dir.join("meta.json");
    let meta_stamp = read_file_stamp(&meta_path);
    if meta_stamp.is_none() {
        return false;
    }
    if entry.meta_stamp != meta_stamp {
        let Ok(meta_str) = fs::read_to_string(&meta_path) else {
            return false;
        };
        let Ok(meta) = serde_json::from_str::<Value>(&meta_str) else {
            return false;
        };
        entry.doc_id = meta
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        entry.doc_title = meta
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .to_string();
        entry.doc_title_lower = entry.doc_title.to_lowercase();
        entry.meta_stamp = meta_stamp;
    }

    let blocks_path = dir.join("blocks.json");
    let blocks_stamp = read_file_stamp(&blocks_path);
    if entry.blocks_stamp != blocks_stamp {
        entry.blocks = if blocks_stamp.is_some() {
            parse_blocks_entries(&blocks_path)
        } else {
            Vec::new()
        };
        entry.blocks_stamp = blocks_stamp;
    }

    let ann_dir = dir.join("annotations");

    let hl_path = ann_dir.join("highlights.json");
    let hl_stamp = read_file_stamp(&hl_path);
    if entry.highlights_stamp != hl_stamp {
        entry.highlights = if hl_stamp.is_some() {
            parse_highlights_entries(&hl_path)
        } else {
            Vec::new()
        };
        entry.highlights_stamp = hl_stamp;
    }

    let st_path = ann_dir.join("stickies.json");
    let st_stamp = read_file_stamp(&st_path);
    if entry.stickies_stamp != st_stamp {
        entry.stickies = if st_stamp.is_some() {
            parse_stickies_entries(&st_path)
        } else {
            Vec::new()
        };
        entry.stickies_stamp = st_stamp;
    }

    let tb_path = ann_dir.join("text_boxes.json");
    let tb_stamp = read_file_stamp(&tb_path);
    if entry.text_boxes_stamp != tb_stamp {
        entry.text_boxes = if tb_stamp.is_some() {
            parse_text_boxes_entries(&tb_path)
        } else {
            Vec::new()
        };
        entry.text_boxes_stamp = tb_stamp;
    }

    true
}

/// Fast local full-text search across all saved Marginalia document bundles (titles,
/// block-IR body content, highlights, underlined lines, sticky notes, and text boxes)
/// with an mtime-cached in-memory index and zero sync-conflicting DB locks.
pub fn search_library_bundles(library_dir: &Path, query: &str) -> Vec<RustSearchHit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }

    let docs_dir = library_dir.join("docs");
    let mut index_guard = get_search_index()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let Ok(dir_entries) = fs::read_dir(&docs_dir) else {
        index_guard.libraries.remove(library_dir);
        return Vec::new();
    };

    let lib_cache = index_guard
        .libraries
        .entry(library_dir.to_path_buf())
        .or_default();

    let mut active_dirs = HashSet::new();
    for dir_entry in dir_entries.flatten() {
        let dir = dir_entry.path();
        if !dir.is_dir() {
            continue;
        }
        let cached = lib_cache.entry(dir.clone()).or_default();
        if refresh_doc_entry(&dir, cached) {
            active_dirs.insert(dir);
        }
    }

    // Prune deleted or invalid document directories from the cache
    lib_cache.retain(|dir, _| active_dirs.contains(dir));

    let mut hits = Vec::new();
    for doc in lib_cache.values() {
        if doc.doc_title_lower.contains(&q) {
            hits.push(RustSearchHit {
                doc_id: doc.doc_id.clone(),
                doc_title: doc.doc_title.clone(),
                kind: "document".into(),
                snippet: doc.doc_title.clone(),
                target_id: None,
            });
        }

        for entry in doc
            .highlights
            .iter()
            .chain(doc.stickies.iter())
            .chain(doc.text_boxes.iter())
            .chain(doc.blocks.iter())
        {
            if entry.text_lower.contains(&q) {
                hits.push(RustSearchHit {
                    doc_id: doc.doc_id.clone(),
                    doc_title: doc.doc_title.clone(),
                    kind: entry.kind.clone(),
                    snippet: entry.text.clone(),
                    target_id: entry.target_id.clone(),
                });
            }
        }
    }

    hits
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    fn make_temp_library(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "marginalia_search_test_{name}_{}_{nanos}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("docs")).unwrap();
        dir
    }

    fn write_doc_file(doc_dir: &Path, rel: &str, contents: &str) {
        let path = doc_dir.join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, contents).unwrap();
    }

    #[test]
    fn searches_block_ir_body_and_text_boxes_recursively() {
        let lib = make_temp_library("blocks_and_textboxes");
        let doc_dir = lib.join("docs").join("doc-ir-1");

        write_doc_file(
            &doc_dir,
            "meta.json",
            r#"{"id":"doc-ir-1","title":"AI Timelines Study"}"#,
        );
        write_doc_file(
            &doc_dir,
            "blocks.json",
            r#"{
              "irVersion": 1,
              "title": "AI Timelines Study",
              "sourceUrl": "https://example.com/ai",
              "capturedAt": "2026-01-01T00:00:00Z",
              "blocks": [
                {
                  "id": "blk-h1",
                  "type": "heading",
                  "level": 1,
                  "inlines": [{ "type": "text", "text": "Forecast Horizon" }]
                },
                {
                  "id": "blk-disc-1",
                  "type": "disclosure",
                  "variant": "omission",
                  "defaultOpen": false,
                  "summary": [{ "type": "text", "text": "Omitted technical appendix" }],
                  "children": [
                    {
                      "id": "blk-nested-p",
                      "type": "paragraph",
                      "inlines": [
                        { "type": "text", "text": "Compute scaling uses " },
                        {
                          "type": "link",
                          "href": "https://example.com/scaling",
                          "targetKind": "external",
                          "children": [{ "type": "text", "text": "Chinchilla Frontier" }]
                        }
                      ]
                    }
                  ]
                },
                {
                  "id": "blk-tabs-1",
                  "type": "tabs",
                  "defaultTabId": "tab-a",
                  "tabs": [
                    {
                      "id": "tab-b",
                      "label": "Sensitivity",
                      "children": [
                        {
                          "id": "blk-tab-code",
                          "type": "code",
                          "language": "python",
                          "code": "def extrapolate_compute(): return 42"
                        }
                      ]
                    }
                  ]
                }
              ],
              "footnotes": {
                "fn-1": [
                  {
                    "id": "blk-fn-p",
                    "type": "paragraph",
                    "inlines": [{ "type": "text", "text": "Footnote calibration note" }]
                  }
                ]
              }
            }"#,
        );
        write_doc_file(
            &doc_dir,
            "annotations/text_boxes.json",
            r##"[
              {"id":"tb-margin-1","space":"page","pageId":"p1","x":40,"y":120,"width":220,"text":"Check Chinchilla Frontier exponent","color":"#1F2328","fontSize":15,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"}
            ]"##,
        );

        let frontier_hits = search_library_bundles(&lib, "chinchilla frontier");
        assert!(
            frontier_hits
                .iter()
                .any(|h| h.doc_id == "doc-ir-1"
                    && h.kind == "body"
                    && h.target_id.as_deref() == Some("blk-nested-p")),
            "expected body hit on nested disclosure paragraph, got {frontier_hits:?}"
        );
        assert!(
            frontier_hits
                .iter()
                .any(|h| h.doc_id == "doc-ir-1"
                    && h.kind == "textbox"
                    && h.target_id.as_deref() == Some("tb-margin-1")),
            "expected textbox hit, got {frontier_hits:?}"
        );

        let code_hits = search_library_bundles(&lib, "extrapolate_compute");
        assert_eq!(code_hits.len(), 1);
        assert_eq!(code_hits[0].kind, "body");
        assert_eq!(code_hits[0].target_id.as_deref(), Some("blk-tab-code"));

        let fn_hits = search_library_bundles(&lib, "calibration note");
        assert_eq!(fn_hits.len(), 1);
        assert_eq!(fn_hits[0].kind, "body");
        assert_eq!(fn_hits[0].target_id.as_deref(), Some("blk-fn-p"));

        let _ = fs::remove_dir_all(&lib);
    }

    #[test]
    fn invalidates_cached_entries_on_disk_updates_and_prunes_deleted_docs() {
        let lib = make_temp_library("cache_invalidation");
        let doc1 = lib.join("docs").join("doc-1");
        let doc2 = lib.join("docs").join("doc-2");

        write_doc_file(&doc1, "meta.json", r#"{"id":"doc-1","title":"Doc One"}"#);
        write_doc_file(
            &doc1,
            "blocks.json",
            r#"{"irVersion":1,"blocks":[{"id":"b1","type":"paragraph","inlines":[{"type":"text","text":"alpha original phrase"}]}]}"#,
        );
        write_doc_file(
            &doc1,
            "annotations/text_boxes.json",
            r#"[{"id":"tb1","text":"initial margin box"}]"#,
        );

        write_doc_file(&doc2, "meta.json", r#"{"id":"doc-2","title":"Doc Two"}"#);
        write_doc_file(
            &doc2,
            "blocks.json",
            r#"{"irVersion":1,"blocks":[{"id":"b2","type":"paragraph","inlines":[{"type":"text","text":"ephemeral doc two"}]}]}"#,
        );

        assert_eq!(search_library_bundles(&lib, "alpha original").len(), 1);
        assert_eq!(search_library_bundles(&lib, "initial margin").len(), 1);
        assert_eq!(search_library_bundles(&lib, "ephemeral doc two").len(), 1);

        // Sleep briefly so filesystem mtime advances even if content length matches
        thread::sleep(Duration::from_millis(25));

        write_doc_file(
            &doc1,
            "blocks.json",
            r#"{"irVersion":1,"blocks":[{"id":"b1","type":"paragraph","inlines":[{"type":"text","text":"omega updated phrase"}]}]}"#,
        );
        write_doc_file(
            &doc1,
            "annotations/text_boxes.json",
            r#"[{"id":"tb1","text":"revised margin box note"}]"#,
        );
        fs::remove_dir_all(&doc2).unwrap();

        assert!(search_library_bundles(&lib, "alpha original").is_empty());
        let updated_body = search_library_bundles(&lib, "omega updated");
        assert_eq!(updated_body.len(), 1);
        assert_eq!(updated_body[0].target_id.as_deref(), Some("b1"));

        assert!(search_library_bundles(&lib, "initial margin").is_empty());
        let updated_tb = search_library_bundles(&lib, "revised margin box");
        assert_eq!(updated_tb.len(), 1);
        assert_eq!(updated_tb[0].kind, "textbox");
        assert_eq!(updated_tb[0].target_id.as_deref(), Some("tb1"));

        assert!(search_library_bundles(&lib, "ephemeral doc two").is_empty());

        let _ = fs::remove_dir_all(&lib);
    }
}
