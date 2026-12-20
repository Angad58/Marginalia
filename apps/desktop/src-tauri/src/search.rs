use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RustSearchHit {
    pub doc_id: String,
    pub doc_title: String,
    pub kind: String,
    pub snippet: String,
    pub target_id: Option<String>,
}

/// Fast local full-text search across all saved Marginalia document bundles (titles,
/// highlights, underlined lines, and sticky notes) with zero sync-conflicting DB locks.
pub fn search_library_bundles(library_dir: &Path, query: &str) -> Vec<RustSearchHit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }

    let docs_dir = library_dir.join("docs");
    let Ok(entries) = fs::read_dir(&docs_dir) else {
        return Vec::new();
    };

    let mut hits = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        let Ok(meta_str) = fs::read_to_string(dir.join("meta.json")) else {
            continue;
        };
        let Ok(meta) = serde_json::from_str::<serde_json::Value>(&meta_str) else {
            continue;
        };
        let doc_id = meta.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let doc_title = meta
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .to_string();

        if doc_title.to_lowercase().contains(&q) {
            hits.push(RustSearchHit {
                doc_id: doc_id.clone(),
                doc_title: doc_title.clone(),
                kind: "document".into(),
                snippet: doc_title.clone(),
                target_id: None,
            });
        }

        if let Ok(hl_str) = fs::read_to_string(dir.join("annotations").join("highlights.json")) {
            if let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&hl_str) {
                for hl in arr {
                    let exact = hl.get("exactText").and_then(|v| v.as_str()).unwrap_or("");
                    if exact.to_lowercase().contains(&q) {
                        let source = hl.get("source").and_then(|v| v.as_str()).unwrap_or("");
                        hits.push(RustSearchHit {
                            doc_id: doc_id.clone(),
                            doc_title: doc_title.clone(),
                            kind: if source == "pen-underline" {
                                "underline".into()
                            } else {
                                "highlight".into()
                            },
                            snippet: exact.to_string(),
                            target_id: hl.get("id").and_then(|v| v.as_str()).map(String::from),
                        });
                    }
                }
            }
        }

        if let Ok(st_str) = fs::read_to_string(dir.join("annotations").join("stickies.json")) {
            if let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&st_str) {
                for st in arr {
                    let text = st.get("typedText").and_then(|v| v.as_str()).unwrap_or("");
                    if text.to_lowercase().contains(&q) {
                        hits.push(RustSearchHit {
                            doc_id: doc_id.clone(),
                            doc_title: doc_title.clone(),
                            kind: "sticky".into(),
                            snippet: text.to_string(),
                            target_id: st.get("id").and_then(|v| v.as_str()).map(String::from),
                        });
                    }
                }
            }
        }
    }

    hits
}
