import type { StoredDocumentBundle } from "../storage/libraryBridge";

export interface GlobalSearchHit {
  id: string;
  docId: string;
  docTitle: string;
  docSource: "pdf" | "web" | "demo";
  kind: "document" | "underline" | "highlight" | "sticky";
  snippet: string;
  context?: string;
  pageNumber?: number;
  highlightId?: string;
  stickyId?: string;
}

/**
 * Instant cross-library global search over every saved document bundle:
 * searches titles, tags, source URLs, underlined lines, highlights (including surrounding context),
 * and Sticky Note text so you can jump straight to any marked line across your entire bookshelf.
 */
export function searchLibraryBundles(
  bundles: StoredDocumentBundle[],
  rawQuery: string,
): GlobalSearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];

  const hits: GlobalSearchHit[] = [];

  for (const bundle of bundles) {
    const pageIndexById = new Map(bundle.frames.map((f) => [f.id, f.index + 1]));
    const { meta } = bundle;

    // 1. Match document title, tags, or source URL
    const titleMatch = meta.title.toLowerCase().includes(q);
    const tagMatch = meta.tags.some((t) => t.toLowerCase().includes(q));
    const urlMatch = (meta.sourceUrl ?? "").toLowerCase().includes(q);
    if (titleMatch || tagMatch || urlMatch) {
      hits.push({
        id: `doc-${meta.id}`,
        docId: meta.id,
        docTitle: meta.title,
        docSource: meta.source,
        kind: "document",
        snippet: meta.title,
        context: meta.tags.length > 0 ? meta.tags.join(" · ") : meta.sourceUrl,
      });
    }

    // 2. Match underlines & highlights
    for (const hl of bundle.highlights ?? []) {
      const exactHit = hl.exactText.toLowerCase().includes(q);
      const ctxHit =
        hl.contextBefore.toLowerCase().includes(q) || hl.contextAfter.toLowerCase().includes(q);
      if (exactHit || ctxHit) {
        hits.push({
          id: `hl-${meta.id}-${hl.id}`,
          docId: meta.id,
          docTitle: meta.title,
          docSource: meta.source,
          kind: hl.source === "pen-underline" ? "underline" : "highlight",
          snippet: hl.exactText,
          context: [hl.contextBefore, hl.exactText, hl.contextAfter].filter(Boolean).join(" "),
          pageNumber: pageIndexById.get(hl.pageId) ?? 1,
          highlightId: hl.id,
        });
      }
    }

    // 3. Match sticky notes & freeform text boxes
    for (const st of bundle.stickies ?? []) {
      if (st.typedText.toLowerCase().includes(q)) {
        const pageNum = st.pageId
          ? pageIndexById.get(st.pageId)
          : st.anchors?.[0]?.pageId
            ? pageIndexById.get(st.anchors[0].pageId)
            : undefined;
        hits.push({
          id: `st-${meta.id}-${st.id}`,
          docId: meta.id,
          docTitle: meta.title,
          docSource: meta.source,
          kind: "sticky",
          snippet: st.typedText.trim(),
          pageNumber: pageNum,
          stickyId: st.id,
        });
      }
    }

    for (const tb of bundle.textBoxes ?? []) {
      if (tb.text.toLowerCase().includes(q)) {
        const pageNum = tb.pageId ? pageIndexById.get(tb.pageId) : undefined;
        hits.push({
          id: `tb-${meta.id}-${tb.id}`,
          docId: meta.id,
          docTitle: meta.title,
          docSource: meta.source,
          kind: "sticky",
          snippet: tb.text.trim(),
          pageNumber: pageNum,
        });
      }
    }
  }

  return hits;
}
