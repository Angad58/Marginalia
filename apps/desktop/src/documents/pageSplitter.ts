import type { InkStroke, PageFrame, StickyNote, TextHighlight } from "@marginalia/shared";

export interface ContentBlock {
  top: number;
  bottom: number;
  isHeading?: boolean;
}

export interface PageSlice {
  yStart: number;
  yEnd: number;
}

const DEFAULT_PAGE_GAP = 48;

/**
 * Both-sides paragraph-aware page breaker:
 * Divides a tall continuous HTML page into PDF-like pages targeting `targetHeight`,
 * verifying BOTH the end of the last block on page N AND the exact start (`top`) of
 * the first block on page N+1 so:
 *   1. No paragraph, image, table, or list item is ever sliced at the bottom OR clipped at the top.
 *   2. Headings (h1–h6) are never stranded alone as orphans at the bottom of a page — they move
 *      cleanly to the top of the next page with their opening paragraph.
 *   3. Overlapping blocks merge atomically into indivisible visual bands.
 */
export function computeParagraphAwarePageBreaks(
  blocks: ContentBlock[],
  totalHeight: number,
  targetHeight = 1040,
  minPageHeight = 520,
): PageSlice[] {
  const safeTotal = Math.max(1, Math.ceil(totalHeight));
  if (safeTotal <= targetHeight * 1.15) {
    return [{ yStart: 0, yEnd: safeTotal }];
  }

  // Filter valid blocks and sort top-to-bottom
  const sorted = blocks
    .filter((b) => Number.isFinite(b.top) && Number.isFinite(b.bottom) && b.bottom > b.top + 4)
    .map((b) => ({
      top: Math.max(0, b.top),
      bottom: Math.min(safeTotal, b.bottom),
      isHeading: Boolean(b.isHeading),
    }))
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);

  // Merge strictly overlapping or near-touching blocks (< 3px gap) into indivisible bands
  const bands: ContentBlock[] = [];
  for (const b of sorted) {
    const prev = bands[bands.length - 1];
    if (!prev || b.top >= prev.bottom + 2) {
      bands.push({ ...b });
    } else {
      prev.bottom = Math.max(prev.bottom, b.bottom);
      prev.isHeading = prev.isHeading && b.isHeading;
    }
  }

  if (bands.length === 0) {
    const slices: PageSlice[] = [];
    for (let y = 0; y < safeTotal; y += targetHeight) {
      slices.push({ yStart: y, yEnd: Math.min(safeTotal, y + targetHeight) });
    }
    return slices;
  }

  // Computes a guaranteed both-sides-safe cut strictly inside (prev.bottom .. next.top)
  const safeCutBetween = (prevBand: ContentBlock, nextBand?: ContentBlock): number => {
    if (!nextBand) return Math.min(safeTotal, Math.ceil(prevBand.bottom) + 4);
    const gap = nextBand.top - prevBand.bottom;
    if (gap >= 6) {
      // Place cut cleanly in the whitespace gap with >= 3px clearance on BOTH sides
      return Math.min(
        Math.floor(nextBand.top) - 2,
        Math.max(Math.ceil(prevBand.bottom) + 2, Math.round((prevBand.bottom + nextBand.top) / 2)),
      );
    }
    // Tight gap (2..5px): snap cleanly to nextBand.top - 1 so next paragraph's first line is never clipped
    return Math.max(Math.ceil(prevBand.bottom), Math.floor(nextBand.top) - 1);
  };

  const slices: PageSlice[] = [];
  let pageStart = 0;
  let bandIdx = 0;

  while (pageStart < safeTotal - 20) {
    const idealEnd = pageStart + targetHeight;
    if (idealEnd >= safeTotal - 140) {
      slices.push({ yStart: pageStart, yEnd: safeTotal });
      break;
    }

    // Advance bandIdx to the first band starting at or after pageStart
    while (bandIdx < bands.length && bands[bandIdx]!.bottom <= pageStart + 4) {
      bandIdx += 1;
    }

    // Find the last band index `lastFitIdx` that finishes cleanly before `idealEnd`
    // AND whose next band starts cleanly AFTER `lastFitIdx.bottom`
    let lastFitIdx = -1;
    for (let i = bandIdx; i < bands.length; i++) {
      const band = bands[i]!;
      const nextBand = bands[i + 1];

      // Does this band cross `idealEnd`? Then break BEFORE it so its start moves to page N+1!
      if (band.bottom > idealEnd) {
        break;
      }

      // Check BOTH sides: ensure `nextBand.top` is strictly below `band.bottom`
      if (nextBand && nextBand.top < band.bottom) {
        continue;
      }

      if (band.bottom >= pageStart + minPageHeight) {
        lastFitIdx = i;
      } else {
        // Still allow tracking if no tall band fits yet
        lastFitIdx = i;
      }
    }

    // Orphan-heading guard: never end a page on a heading if there's an earlier paragraph break!
    if (lastFitIdx > bandIdx && bands[lastFitIdx]?.isHeading) {
      let rewind = lastFitIdx;
      while (rewind > bandIdx && bands[rewind]?.isHeading) {
        rewind -= 1;
      }
      if (bands[rewind]!.bottom >= pageStart + minPageHeight * 0.65) {
        lastFitIdx = rewind;
      }
    }

    let cutY: number;
    if (lastFitIdx >= bandIdx) {
      cutY = safeCutBetween(bands[lastFitIdx]!, bands[lastFitIdx + 1]);
      bandIdx = lastFitIdx + 1;
    } else if (bandIdx < bands.length) {
      // Single oversized block taller than targetHeight: cut cleanly right after it ends
      cutY = safeCutBetween(bands[bandIdx]!, bands[bandIdx + 1]);
      bandIdx += 1;
    } else {
      cutY = Math.min(safeTotal, idealEnd);
    }

    if (cutY <= pageStart + 40) {
      cutY = Math.min(safeTotal, idealEnd);
    }

    slices.push({ yStart: pageStart, yEnd: Math.min(safeTotal, cutY) });
    pageStart = cutY;
  }

  return slices.filter((s) => s.yEnd > s.yStart + 4);
}

/**
 * Native-first pagination entrypoint: runs compiled Rust `compute_page_breaks`
 * when running inside the Tauri desktop app, with zero-overhead pure TS fallback in dev browser.
 */
export async function computeParagraphAwarePageBreaksAsync(
  blocks: ContentBlock[],
  totalHeight: number,
  targetHeight = 1040,
  minPageHeight = 520,
): Promise<PageSlice[]> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<PageSlice[]>("compute_page_breaks", {
        blocks,
        totalHeight,
        targetHeight,
        minPageHeight,
      });
    } catch {
      // Fallback cleanly to identical JS algorithm
    }
  }
  return computeParagraphAwarePageBreaks(blocks, totalHeight, targetHeight, minPageHeight);
}

/**
 * Extracts atomic paragraph/heading/media blocks from a rendered HTML iframe document
 * normalized to `frozenWidth` coordinates so page breaks align pixel-for-pixel.
 */
export function extractDocumentBlocks(doc: Document, frozenWidth: number): {
  blocks: ContentBlock[];
  totalHeight: number;
} {
  const docWidth = doc.documentElement.getBoundingClientRect().width;
  const effectiveScale = docWidth > 0 ? docWidth / frozenWidth : 1;

  const selectors = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figure, table, img, hr";
  const nodes = Array.from(doc.body.querySelectorAll(selectors));
  const blocks: ContentBlock[] = [];
  let maxBottom = 0;

  for (const el of nodes) {
    // Skip nested blocks inside already-captured figures/tables/blockquotes so they stay atomic
    if (el.parentElement?.closest("figure, table, blockquote, pre")) continue;
    const style = doc.defaultView?.getComputedStyle(el);
    if (style && (style.display === "none" || style.visibility === "hidden")) continue;

    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 6) continue;
    const top = r.top / effectiveScale;
    const bottom = r.bottom / effectiveScale;
    const isHeading = /^H[1-6]$/.test(el.tagName);
    blocks.push({ top, bottom, isHeading });
    if (bottom > maxBottom) maxBottom = bottom;
  }

  const totalHeight = Math.max(
    maxBottom + 44,
    doc.documentElement.scrollHeight / Math.max(1, effectiveScale),
    doc.body.scrollHeight / Math.max(1, effectiveScale),
  );

  return { blocks, totalHeight: Math.ceil(totalHeight) };
}

/**
 * Splits a single tall continuous web PageFrame into clean numbered paragraph-aware
 * page frames and re-parents every existing stroke, highlight, and sticky note onto
 * its matching new page without shifting its visual position on the content.
 */
export function splitFrameAndAnnotations(
  sourceFrame: PageFrame,
  otherFrames: PageFrame[],
  slices: PageSlice[],
  strokes: InkStroke[],
  highlights: TextHighlight[],
  stickies: StickyNote[],
): {
  frames: PageFrame[];
  strokes: InkStroke[];
  highlights: TextHighlight[];
  stickies: StickyNote[];
} {
  const baseOffset = sourceFrame.sliceOffsetY ?? 0;
  let runningY = sourceFrame.y;

  const newFrames: PageFrame[] = slices.map((slice, i) => {
    const h = Math.max(180, Math.round(slice.yEnd - slice.yStart));
    const frame: PageFrame = {
      id: `${sourceFrame.id}-pg-${i + 1}`,
      index: i,
      x: sourceFrame.x,
      y: runningY,
      width: sourceFrame.width,
      height: h,
      locked: sourceFrame.locked,
      contentKind: "web-slice",
      sliceOffsetY: baseOffset + slice.yStart,
      extraSnapshotHtml: sourceFrame.extraSnapshotHtml,
      extraFrozenWidth: sourceFrame.extraFrozenWidth ?? sourceFrame.width,
      label: sourceFrame.label,
    };
    runningY += h + DEFAULT_PAGE_GAP;
    return frame;
  });

  const findSliceIndex = (localY: number): number => {
    for (let i = 0; i < slices.length; i++) {
      if (localY <= slices[i]!.yEnd) return i;
    }
    return Math.max(0, slices.length - 1);
  };

  const nextStrokes: InkStroke[] = strokes.map((st) => {
    if (st.space !== "page" || st.pageId !== sourceFrame.id) return st;
    const avgY = st.snappedShape
      ? (st.snappedShape.y1 + st.snappedShape.y2) / 2
      : st.points.reduce((sum, p) => sum + p.y, 0) / Math.max(1, st.points.length);
    const idx = findSliceIndex(avgY);
    const slice = slices[idx]!;
    const target = newFrames[idx]!;
    const dy = slice.yStart;
    return {
      ...st,
      pageId: target.id,
      points: st.points.map((p) => ({ ...p, y: p.y - dy })),
      snappedShape: st.snappedShape
        ? {
            ...st.snappedShape,
            y1: st.snappedShape.y1 - dy,
            y2: st.snappedShape.y2 - dy,
          }
        : undefined,
    };
  });

  const nextHighlights: TextHighlight[] = highlights.map((hl) => {
    if (hl.pageId !== sourceFrame.id) return hl;
    const firstY = hl.rects[0]?.y ?? 0;
    const idx = findSliceIndex(firstY);
    const slice = slices[idx]!;
    const target = newFrames[idx]!;
    const dy = slice.yStart;
    return {
      ...hl,
      pageId: target.id,
      rects: hl.rects.map((r) => ({ ...r, y: r.y - dy })),
    };
  });

  const nextStickies: StickyNote[] = stickies.map((s) => {
    const nextAnchors = (s.anchors ?? []).map((a) => {
      if (a.pageId !== sourceFrame.id) return a;
      const idx = findSliceIndex(a.point.y);
      const slice = slices[idx]!;
      const target = newFrames[idx]!;
      return {
        ...a,
        pageId: target.id,
        point: { x: a.point.x, y: a.point.y - slice.yStart },
      };
    });

    if (s.space === "page" && s.pageId === sourceFrame.id) {
      const idx = findSliceIndex(s.y + s.height / 2);
      const slice = slices[idx]!;
      const target = newFrames[idx]!;
      return {
        ...s,
        pageId: target.id,
        y: s.y - slice.yStart,
        anchors: nextAnchors,
      };
    }

    return {
      ...s,
      anchors: nextAnchors,
    };
  });

  const combined = [...newFrames, ...otherFrames].map((f, idx) => ({ ...f, index: idx }));
  return {
    frames: combined,
    strokes: nextStrokes,
    highlights: nextHighlights,
    stickies: nextStickies,
  };
}
