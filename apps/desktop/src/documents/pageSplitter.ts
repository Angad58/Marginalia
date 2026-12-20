import type { InkStroke, PageFrame, StickyNote, TextHighlight } from "@marginalia/shared";

export interface ContentBlock {
  top: number;
  bottom: number;
}

export interface PageSlice {
  yStart: number;
  yEnd: number;
}

const DEFAULT_PAGE_GAP = 48;

/**
 * Pure paragraph-aware page breaker:
 * Divides a tall continuous HTML page into PDF-like pages targeting `targetHeight`,
 * snapping every cut cleanly between content blocks (paragraphs, headings, images,
 * tables, blockquotes, list items) so NO paragraph or graphic is ever cut in half.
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
    .map((b) => ({ top: Math.max(0, b.top), bottom: Math.min(safeTotal, b.bottom) }))
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);

  // Merge strictly overlapping sibling blocks into indivisible visual bands
  const bands: ContentBlock[] = [];
  for (const b of sorted) {
    const prev = bands[bands.length - 1];
    if (!prev || b.top >= prev.bottom - 2) {
      bands.push({ ...b });
    } else {
      prev.bottom = Math.max(prev.bottom, b.bottom);
    }
  }

  if (bands.length === 0) {
    const slices: PageSlice[] = [];
    for (let y = 0; y < safeTotal; y += targetHeight) {
      slices.push({ yStart: y, yEnd: Math.min(safeTotal, y + targetHeight) });
    }
    return slices;
  }

  const slices: PageSlice[] = [];
  let pageStart = 0;

  while (pageStart < safeTotal - 20) {
    const idealEnd = pageStart + targetHeight;
    if (idealEnd >= safeTotal - 140) {
      slices.push({ yStart: pageStart, yEnd: safeTotal });
      break;
    }

    // Find the last band that ends cleanly before or near idealEnd without cutting inside a band
    let bestCut: number | null = null;
    for (let i = 0; i < bands.length; i++) {
      const band = bands[i]!;
      const nextBand = bands[i + 1];
      if (band.bottom <= pageStart + minPageHeight) continue;

      if (band.bottom <= idealEnd) {
        // Cut in the exact whitespace gap between this band and the next
        const gapMid = nextBand
          ? Math.round((band.bottom + Math.max(band.bottom, nextBand.top)) / 2)
          : band.bottom;
        bestCut = Math.min(safeTotal, gapMid);
      } else {
        // This band crosses idealEnd — stop looking so we break BEFORE it (never mid-paragraph!)
        if (bestCut === null) {
          // Oversized single block taller than targetHeight: cut cleanly right after it ends
          const gapMid = nextBand
            ? Math.round((band.bottom + Math.max(band.bottom, nextBand.top)) / 2)
            : band.bottom;
          bestCut = Math.min(safeTotal, gapMid);
        }
        break;
      }
    }

    const cutY = bestCut !== null && bestCut > pageStart + 40 ? bestCut : Math.min(safeTotal, idealEnd);
    slices.push({ yStart: pageStart, yEnd: cutY });
    pageStart = cutY;
  }

  return slices.filter((s) => s.yEnd > s.yStart + 4);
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
    blocks.push({ top, bottom });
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

  // Shift any subsequent frames down cleanly and re-number all frames 0..N-1
  const combined = [...newFrames, ...otherFrames].map((f, idx) => ({ ...f, index: idx }));
  return {
    frames: combined,
    strokes: nextStrokes,
    highlights: nextHighlights,
    stickies: nextStickies,
  };
}
