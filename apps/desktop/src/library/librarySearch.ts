import {
  extractBlockPlainText,
  extractInlinesPlainText,
  walkBlocks,
  type Block,
} from "@marginalia/shared";
import type { StoredDocumentBundle } from "../storage/libraryBridge";

export interface GlobalSearchHit {
  id: string;
  docId: string;
  docTitle: string;
  docSource: "pdf" | "web" | "demo";
  kind: "document" | "underline" | "highlight" | "sticky" | "body";
  snippet: string;
  context?: string;
  pageNumber?: number;
  highlightId?: string;
  stickyId?: string;
  blockId?: string;
}

const HIDDEN_CHROME_NOISE_RE = /^(?:[—–-]+\s*end of omitted text\s*[—–-]+|\[\s*\.\.\.\s*\])$/i;

function extractOwnBlockSearchText(block: Block): string {
  switch (block.type) {
    case "heading":
    case "paragraph":
    case "table":
    case "code":
    case "math":
    case "image":
    case "svg-figure":
    case "raw-fragment":
      return extractBlockPlainText(block);
    case "blockquote":
      return block.citation ?? "";
    case "callout":
      return block.title ?? "";
    case "disclosure":
      return extractInlinesPlainText(block.summary);
    case "list":
      return block.items
        .map((item) => (item.inlines ? extractInlinesPlainText(item.inlines) : ""))
        .filter((s) => s.trim().length > 0)
        .join("\n");
    case "tabs":
      return block.tabs
        .map((tab) => tab.label)
        .filter((s) => s.trim().length > 0)
        .join("\n");
    case "columns":
    case "divider":
      return "";
    default: {
      const _exhaustive: never = block;
      void _exhaustive;
      return "";
    }
  }
}

function buildBodySnippet(text: string, queryLower: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= 160) return normalized;
  const idx = normalized.toLowerCase().indexOf(queryLower);
  if (idx === -1) return `${normalized.slice(0, 157)}…`;
  const start = Math.max(0, idx - 50);
  const end = Math.min(normalized.length, idx + queryLower.length + 85);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < normalized.length ? "…" : "";
  return `${prefix}${normalized.slice(start, end).trim()}${suffix}`;
}

/**
 * Instant cross-library global search over every saved document bundle:
 * searches titles, tags, source URLs, block-IR body prose, underlined lines,
 * highlights (including surrounding context), and Sticky Note text so you can
 * jump straight to any marked or matching line across your entire bookshelf.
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
    const pageByBlockId = new Map<string, number>();
    for (const frame of bundle.frames) {
      const pageNum = frame.index + 1;
      for (const bid of frame.blockIds ?? []) {
        pageByBlockId.set(bid, pageNum);
      }
    }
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

    // 4. Match block-IR body content (including headings, disclosures, tabs, tables, code, footnotes)
    if (bundle.blockDoc) {
      const seenBlockIds = new Set<string>();
      const defaultPageNumber = bundle.frames[0] ? bundle.frames[0].index + 1 : 1;

      const visitBlock = (block: Block, ancestors: Block[], fallbackPageNum: number) => {
        if (seenBlockIds.has(block.id)) return;
        const ownText = extractOwnBlockSearchText(block).trim();
        if (!ownText || HIDDEN_CHROME_NOISE_RE.test(ownText)) return;
        if (!ownText.toLowerCase().includes(q)) return;

        seenBlockIds.add(block.id);
        const topAncestorId = ancestors[0]?.id ?? block.id;
        const pageNumber =
          pageByBlockId.get(block.id) ?? pageByBlockId.get(topAncestorId) ?? fallbackPageNum;

        hits.push({
          id: `body-${meta.id}-${block.id}`,
          docId: meta.id,
          docTitle: meta.title,
          docSource: meta.source,
          kind: "body",
          snippet: buildBodySnippet(ownText, q),
          pageNumber,
          blockId: block.id,
        });
      };

      walkBlocks(bundle.blockDoc.blocks, (block, ancestors) => {
        visitBlock(block, ancestors, defaultPageNumber);
      });

      const lastPageNum =
        bundle.frames.length > 0
          ? bundle.frames[bundle.frames.length - 1]!.index + 1
          : defaultPageNumber;
      for (const fnBlocks of Object.values(bundle.blockDoc.footnotes ?? {})) {
        walkBlocks(fnBlocks, (block, ancestors) => {
          visitBlock(block, ancestors, lastPageNum);
        });
      }
    }
  }

  return hits;
}
