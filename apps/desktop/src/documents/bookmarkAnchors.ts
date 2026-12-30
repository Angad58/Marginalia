import {
  extractBlockPlainText,
  walkBlocks,
  type AnchorRef,
  type Block,
  type BlockLayoutContext,
  type BookmarkEntry,
  type CameraState,
  type MarginaliaBlockDocument,
  type PageFrame,
  type TextHighlight,
} from "@marginalia/shared";

function findBlockInDoc(blocks: Block[], blockId: string): Block | null {
  let found: Block | null = null;
  walkBlocks(blocks, (block) => {
    if (!found && block.id === blockId) found = block;
  });
  return found;
}
import type { BlockLayoutRegistry, BlockWordSpan } from "./blockLayoutMap";
import type { TextWordSpan } from "../ink/UnderlineTextMatcher";

/** Screen-relative focal reading line (22% down from top, cleanly below the top chrome bar). */
export const READING_LINE_VIEWPORT_RATIO = 0.22;
const MAX_EXCERPT_LEN = 72;

export interface CapturedReadingLineSpot {
  frame: PageFrame;
  pageId: string;
  pageIndex: number;
  blockId?: string;
  anchor: AnchorRef;
  lineY: number;
  excerpt?: string;
  scrollPercent: number;
}

export interface ResolvedBookmarkPosition {
  worldY: number;
  pageId: string;
  pageIndex: number;
  frame?: PageFrame;
  hiddenByBlockId?: string;
}

export function truncateLineExcerpt(raw: string, maxLen = MAX_EXCERPT_LEN): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > maxLen * 0.55 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

export function computeDocumentScrollPercent(
  frames: readonly PageFrame[],
  focalWorldY: number,
): number {
  if (frames.length === 0) return 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const f of frames) {
    if (f.y < minY) minY = f.y;
    if (f.y + f.height > maxY) maxY = f.y + f.height;
  }
  const span = maxY - minY;
  if (!Number.isFinite(span) || span <= 1) return 0;
  const pct = ((focalWorldY - minY) / span) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

function findLineSpansNearY<T extends TextWordSpan>(
  spans: readonly T[],
  localY: number,
  maxDistancePx = 56,
): T[] {
  if (spans.length === 0) return [];
  let bestSpan: T | null = null;
  let bestDist = Infinity;

  for (const s of spans) {
    const midY = s.rect.y + s.rect.height / 2;
    const dist = Math.abs(midY - localY);
    if (dist < bestDist) {
      bestDist = dist;
      bestSpan = s;
    }
  }

  if (!bestSpan || bestDist > maxDistancePx) return [];
  const lineMidY = bestSpan.rect.y + bestSpan.rect.height / 2;
  const lineTolerance = Math.max(10, bestSpan.rect.height * 0.7);
  return spans
    .filter((s) => Math.abs(s.rect.y + s.rect.height / 2 - lineMidY) <= lineTolerance)
    .sort((a, b) => a.rect.x - b.rect.x);
}

/**
 * Captures the user's current reading line (reflow-safe Block IR anchor when available,
 * falling back to page-local `lineY` + excerpt for PDFs & legacy snapshots).
 */
export function captureReadingLineSpot(args: {
  frames: readonly PageFrame[];
  camera: CameraState;
  viewportHeight: number;
  blockLayoutRegistry?: BlockLayoutRegistry | null;
  wordSpansByPage?: Map<string, TextWordSpan[]> | null;
  blockDoc?: MarginaliaBlockDocument;
}): CapturedReadingLineSpot | null {
  const { frames, camera, viewportHeight, blockLayoutRegistry, wordSpansByPage, blockDoc } = args;
  if (frames.length === 0) return null;

  const safeScale = Math.max(0.1, Number.isFinite(camera.scale) ? camera.scale : 1);
  const focalWorldY = (viewportHeight * READING_LINE_VIEWPORT_RATIO - camera.y) / safeScale;

  // Pick frame spanning or closest to focalWorldY
  let targetFrame = frames[0]!;
  let bestFrameDist = Infinity;
  for (const f of frames) {
    const clamped = Math.max(f.y, Math.min(f.y + f.height, focalWorldY));
    const d = Math.abs(clamped - focalWorldY);
    if (d < bestFrameDist) {
      bestFrameDist = d;
      targetFrame = f;
    }
  }

  let lineY = Math.max(0, Math.min(targetFrame.height, focalWorldY - targetFrame.y));
  const scrollPercent = computeDocumentScrollPercent(frames, focalWorldY);

  // 1. Block IR reflow-safe anchoring (text-range preferred, else block anchor)
  if (targetFrame.contentKind === "block-ir" && blockLayoutRegistry) {
    const boxes = blockLayoutRegistry.getAllBlockBoxes(targetFrame.id);
    let bestBlock: { blockId: string; y: number; height: number; dist: number; area: number } | null =
      null;

    for (const [blockId, box] of boxes) {
      if (!box.visible || box.height <= 0.5) continue;
      const clamped = Math.max(box.y, Math.min(box.y + box.height, lineY));
      const dist = Math.abs(clamped - lineY);
      const area = box.width * box.height;
      if (
        !bestBlock ||
        dist < bestBlock.dist - 0.5 ||
        (Math.abs(dist - bestBlock.dist) <= 0.5 && area < bestBlock.area)
      ) {
        bestBlock = { blockId, y: box.y, height: box.height, dist, area };
      }
    }

    if (bestBlock) {
      const spans: BlockWordSpan[] = blockLayoutRegistry.getBlockWordSpans(
        targetFrame.id,
        bestBlock.blockId,
      );
      const lineSpans = findLineSpansNearY(spans, lineY, 72);
      if (lineSpans.length > 0) {
        const first = lineSpans[0]!;
        const last = lineSpans[lineSpans.length - 1]!;
        const exact = lineSpans.map((s) => s.text).join(" ");
        const excerpt = truncateLineExcerpt(exact);
        lineY = Math.max(0, first.rect.y);
        return {
          frame: targetFrame,
          pageId: targetFrame.id,
          pageIndex: targetFrame.index,
          blockId: bestBlock.blockId,
          anchor: {
            kind: "text-range",
            pageId: targetFrame.id,
            blockId: bestBlock.blockId,
            charStart: first.charStart,
            charEnd: last.charEnd,
            exactText: exact,
            contextBefore: "",
            contextAfter: "",
            baselineOffsetY: 0,
            commitOriginX: first.rect.x,
            commitOriginY: first.rect.y,
          },
          lineY,
          excerpt: excerpt || undefined,
          scrollPercent,
        };
      }

      const rawBlock = blockDoc ? findBlockInDoc(blockDoc.blocks, bestBlock.blockId) : null;
      const fallbackText = rawBlock ? truncateLineExcerpt(extractBlockPlainText(rawBlock)) : "";
      const offsetY = Math.max(0, Math.min(bestBlock.height, lineY - bestBlock.y));
      return {
        frame: targetFrame,
        pageId: targetFrame.id,
        pageIndex: targetFrame.index,
        blockId: bestBlock.blockId,
        anchor: {
          kind: "block",
          pageId: targetFrame.id,
          blockId: bestBlock.blockId,
          edge: "body",
          dx: 0,
          dy: offsetY,
          commitOriginX: 0,
          commitOriginY: bestBlock.y,
        },
        lineY,
        excerpt: fallbackText || undefined,
        scrollPercent,
      };
    }
  }

  // 2. PDF / legacy HTML / demo page-local line anchoring
  const pageSpans = wordSpansByPage?.get(targetFrame.id) ?? [];
  const nearLine = findLineSpansNearY(pageSpans, lineY, 56);
  let excerpt: string | undefined;
  if (nearLine.length > 0) {
    excerpt = truncateLineExcerpt(nearLine.map((s) => s.text).join(" ")) || undefined;
    lineY = Math.max(0, nearLine[0]!.rect.y);
  }

  return {
    frame: targetFrame,
    pageId: targetFrame.id,
    pageIndex: targetFrame.index,
    anchor: { kind: "page", pageId: targetFrame.id },
    lineY,
    excerpt,
    scrollPercent,
  };
}

/**
 * Builds a pinpoint line-anchored bookmark directly from a text highlight or underline mark.
 */
export function buildBookmarkFromHighlight(args: {
  id: string;
  highlight: TextHighlight;
  frames: readonly PageFrame[];
  camera: CameraState;
  now?: string;
}): BookmarkEntry | null {
  const { id, highlight, frames, camera } = args;
  const frame = frames.find((f) => f.id === highlight.pageId) ?? frames[0];
  if (!frame) return null;

  const firstRect = highlight.rects[0];
  const lineY = firstRect ? Math.max(0, firstRect.y) : 0;
  const worldY = frame.y + lineY;
  const scrollPercent = computeDocumentScrollPercent(frames, worldY);
  const excerpt = truncateLineExcerpt(highlight.exactText);
  const now = args.now ?? new Date().toISOString();

  const blockId =
    highlight.anchor &&
    (highlight.anchor.kind === "text-range" || highlight.anchor.kind === "block")
      ? highlight.anchor.blockId
      : undefined;

  return {
    id,
    pageId: frame.id,
    pageIndex: frame.index,
    cameraX: camera.x,
    cameraY: camera.y,
    scale: camera.scale,
    label: excerpt || (frames.length > 1 ? `Page ${frame.index + 1}` : `${scrollPercent}%`),
    note: "",
    kind: "manual",
    blockId,
    anchor: highlight.anchor ?? { kind: "page", pageId: frame.id },
    lineY,
    excerpt: excerpt || undefined,
    scrollPercent,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Resolves a bookmark to its live world Y coordinate (reflow-aware for Block IR anchors,
 * page-local `lineY` for PDFs/HTML, and legacy camera fallback for older saved bookmarks).
 */
export function resolveBookmarkWorldPosition(
  bookmark: BookmarkEntry,
  frames: readonly PageFrame[],
  layoutCtx?: BlockLayoutContext | null,
): ResolvedBookmarkPosition {
  const framesById = new Map(frames.map((f) => [f.id, f]));
  const frame = framesById.get(bookmark.pageId) ?? frames[bookmark.pageIndex];

  const anchor = bookmark.anchor;
  if (anchor && layoutCtx && (anchor.kind === "text-range" || anchor.kind === "block")) {
    const hostFrame = framesById.get(anchor.pageId) ?? frame;
    const box = layoutCtx.getBlockBox(anchor.pageId, anchor.blockId);

    if (box && !box.visible) {
      const fallbackFrame = hostFrame ?? frames[0];
      const fallbackY = fallbackFrame
        ? fallbackFrame.y + (typeof bookmark.lineY === "number" ? bookmark.lineY : 0)
        : 0;
      return {
        worldY: fallbackY,
        pageId: fallbackFrame?.id ?? bookmark.pageId,
        pageIndex: fallbackFrame?.index ?? bookmark.pageIndex,
        frame: fallbackFrame,
        hiddenByBlockId: box.collapsedHostBlockId,
      };
    }

    if (anchor.kind === "text-range") {
      const rects = layoutCtx.getTextRangeRects(
        anchor.pageId,
        anchor.blockId,
        anchor.charStart,
        anchor.charEnd,
        anchor.exactText,
      );
      if (rects && rects.length > 0) {
        return {
          worldY: (hostFrame?.y ?? 0) + rects[0]!.y,
          pageId: hostFrame?.id ?? anchor.pageId,
          pageIndex: hostFrame?.index ?? bookmark.pageIndex,
          frame: hostFrame,
        };
      }
    }

    if (box) {
      const dy = anchor.kind === "block" ? anchor.dy : 0;
      return {
        worldY: (hostFrame?.y ?? 0) + box.y + dy,
        pageId: hostFrame?.id ?? anchor.pageId,
        pageIndex: hostFrame?.index ?? bookmark.pageIndex,
        frame: hostFrame,
      };
    }
  }

  if (frame && typeof bookmark.lineY === "number" && Number.isFinite(bookmark.lineY)) {
    const clampedLocal = Math.max(0, Math.min(frame.height, bookmark.lineY));
    return {
      worldY: frame.y + clampedLocal,
      pageId: frame.id,
      pageIndex: frame.index,
      frame,
    };
  }

  const camScale = Math.max(0.05, Number.isFinite(bookmark.scale) ? bookmark.scale : 1);
  const legacyWorldY = -bookmark.cameraY / camScale;
  if (frame) {
    const worldY =
      Number.isFinite(legacyWorldY) &&
      legacyWorldY >= frame.y - 80 &&
      legacyWorldY <= frame.y + frame.height + 80
        ? Math.max(frame.y, Math.min(frame.y + frame.height, legacyWorldY))
        : frame.y + Math.min(24, frame.height * 0.1);
    return {
      worldY,
      pageId: frame.id,
      pageIndex: frame.index,
      frame,
    };
  }

  return {
    worldY: Number.isFinite(legacyWorldY) ? legacyWorldY : 0,
    pageId: bookmark.pageId,
    pageIndex: bookmark.pageIndex,
  };
}

/**
 * Formats a bookmark's location pill cleanly:
 * - Multi-page PDFs / split articles: `"Page 4"` (plus optional percent)
 * - Continuous single-page articles: `"38%"` (instead of repeating `"Page 1"`)
 */
export function formatBookmarkLocation(
  bookmark: Pick<BookmarkEntry, "pageIndex" | "scrollPercent">,
  totalPages: number,
  pageNumberOverride?: number,
): string {
  const pageNum = pageNumberOverride ?? bookmark.pageIndex + 1;
  if (totalPages > 1) {
    return `Page ${pageNum}`;
  }
  if (typeof bookmark.scrollPercent === "number" && Number.isFinite(bookmark.scrollPercent)) {
    return `${Math.round(bookmark.scrollPercent)}%`;
  }
  return "Line mark";
}
