import {
  resolveHighlightRects,
  type BlockLayoutContext,
  type InkPoint,
  type InkStroke,
  type Rect,
  type TextHighlight,
} from "@marginalia/shared";

export interface TextWordSpan {
  text: string;
  /** Tight page-local bounding box matching the exact height & width of the word */
  rect: Rect;
  /** Reading-order index on the page */
  index: number;
}

export interface TextMatchResult {
  rects: Rect[];
  exactText: string;
  contextBefore: string;
  contextAfter: string;
  matchedWords?: TextWordSpan[];
}

function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  r: Rect,
  padX = 2,
  padY = 1,
): boolean {
  const minX = r.x - padX;
  const maxX = r.x + r.width + padX;
  const minY = r.y - padY;
  const maxY = r.y + r.height + padY;

  // Quick AABB reject
  if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX) return false;
  if (Math.max(ay, by) < minY || Math.min(ay, by) > maxY) return false;

  // Sample points along the segment (fast & exact enough for word boxes)
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 6));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    if (px >= minX && px <= maxX && py >= minY && py <= maxY) {
      return true;
    }
  }
  return false;
}

/**
 * Merges matched words on the same visual line into crisp, word-height highlight rectangles.
 */
export function mergeWordRectsByLine(words: TextWordSpan[]): Rect[] {
  if (words.length === 0) return [];

  const sorted = [...words].sort((a, b) => a.index - b.index);
  const lines: TextWordSpan[][] = [];

  for (const w of sorted) {
    const wMidY = w.rect.y + w.rect.height / 2;
    let placed = false;

    for (const line of lines) {
      const ref = line[0]!;
      const refMidY = ref.rect.y + ref.rect.height / 2;
      const tol = Math.max(ref.rect.height, w.rect.height) * 0.55;
      if (Math.abs(wMidY - refMidY) <= tol) {
        line.push(w);
        placed = true;
        break;
      }
    }

    if (!placed) {
      lines.push([w]);
    }
  }

  const merged: Rect[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.rect.x - b.rect.x);
    let current: Rect | null = null;
    for (const w of line) {
      if (!current) {
        current = { ...w.rect };
        continue;
      }
      // Merge consecutive words on the same line if gap is reasonable (<= 2.2x line height)
      const gap = w.rect.x - (current.x + current.width);
      const maxGap = Math.max(current.height, w.rect.height) * 2.2;
      if (gap <= maxGap) {
        const minY = Math.min(current.y, w.rect.y);
        const maxY = Math.max(current.y + current.height, w.rect.y + w.rect.height);
        const maxX = Math.max(current.x + current.width, w.rect.x + w.rect.width);
        current = {
          x: Math.min(current.x, w.rect.x),
          y: minY,
          width: maxX - Math.min(current.x, w.rect.x),
          height: maxY - minY,
        };
      } else {
        merged.push(current);
        current = { ...w.rect };
      }
    }
    if (current) merged.push(current);
  }

  return merged;
}

function buildContextAround(
  allWords: TextWordSpan[],
  matched: TextWordSpan[],
): { exactText: string; contextBefore: string; contextAfter: string } {
  const ordered = [...matched].sort((a, b) => a.index - b.index);
  const firstIdx = ordered[0]!.index;
  const lastIdx = ordered[ordered.length - 1]!.index;

  const exactText = ordered.map((w) => w.text).join(" ").trim();
  const beforeSlice = allWords
    .filter((w) => w.index >= Math.max(0, firstIdx - 8) && w.index < firstIdx)
    .map((w) => w.text)
    .join(" ")
    .trim();
  const afterSlice = allWords
    .filter((w) => w.index > lastIdx && w.index <= lastIdx + 8)
    .map((w) => w.text)
    .join(" ")
    .trim();

  return {
    exactText,
    contextBefore: beforeSlice,
    contextAfter: afterSlice,
  };
}

/**
 * Line-aware highlighter matcher: finds every word swept by the pointer trajectory and
 * snaps them to crisp rectangles matching the exact height of the words.
 */
export function matchLineAwareHighlight(
  points: InkPoint[],
  words: TextWordSpan[],
): TextMatchResult | null {
  if (points.length === 0 || words.length === 0) return null;

  const matchedSet = new Set<number>();

  if (points.length === 1) {
    const p = points[0]!;
    for (const w of words) {
      if (segmentIntersectsRect(p.x, p.y, p.x, p.y, w.rect, 2, 1)) {
        matchedSet.add(w.index);
      }
    }
  } else {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      for (const w of words) {
        if (matchedSet.has(w.index)) continue;
        if (segmentIntersectsRect(a.x, a.y, b.x, b.y, w.rect, 1, 0.5)) {
          matchedSet.add(w.index);
        }
      }
    }
  }

  if (matchedSet.size === 0) return null;

  // Fill tiny single-word gaps within the same horizontal sweep on the same line
  const minIdx = Math.min(...matchedSet);
  const maxIdx = Math.max(...matchedSet);
  const matchedWords = words.filter((w) => {
    if (matchedSet.has(w.index)) return true;
    if (w.index > minIdx && w.index < maxIdx) {
      // Only fill gap if previous and next words on the same line are both matched
      const prevMatched = matchedSet.has(w.index - 1);
      const nextMatched = matchedSet.has(w.index + 1);
      return prevMatched && nextMatched;
    }
    return false;
  });

  if (matchedWords.length === 0) return null;

  const orderedWords = [...matchedWords].sort((a, b) => a.index - b.index);
  const rects = mergeWordRectsByLine(orderedWords);
  const { exactText, contextBefore, contextAfter } = buildContextAround(words, orderedWords);
  return { rects, exactText, contextBefore, contextAfter, matchedWords: orderedWords };
}

/**
 * Pen underline text matcher: when a user underlines beneath a line of text with their HP pen
 * or mouse, finds the words resting right above (or intersected by) the horizontal underline.
 */
export function matchPenUnderlineText(
  stroke: InkStroke,
  words: TextWordSpan[],
): TextMatchResult | null {
  if (words.length === 0) return null;

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  if (stroke.snappedShape) {
    minX = Math.min(stroke.snappedShape.x1, stroke.snappedShape.x2);
    maxX = Math.max(stroke.snappedShape.x1, stroke.snappedShape.x2);
    minY = Math.min(stroke.snappedShape.y1, stroke.snappedShape.y2);
    maxY = Math.max(stroke.snappedShape.y1, stroke.snappedShape.y2);
  } else {
    for (const p of stroke.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const width = maxX - minX;
  const height = maxY - minY;

  // Must look reasonably like a horizontal underline (not a vertical margin bracket or tall doodle)
  if (width < 22 || height > 36 || width / Math.max(height, 1) < 1.8) {
    return null;
  }

  const avgY = (minY + maxY) / 2;

  const matched = words.filter((w) => {
    const wordBottom = w.rect.y + w.rect.height;
    const wordCenterX = w.rect.x + w.rect.width / 2;
    const horizOverlap =
      Math.min(maxX, w.rect.x + w.rect.width) - Math.max(minX, w.rect.x);
    const mostlyCovered =
      horizOverlap >= Math.min(w.rect.width * 0.45, 14) ||
      (wordCenterX >= minX && wordCenterX <= maxX);

    if (!mostlyCovered) return false;

    // Underline sits near or slightly below the word's bottom baseline (or through the lower half)
    const verticalDistFromBottom = avgY - wordBottom;
    return (
      verticalDistFromBottom >= -w.rect.height * 0.65 &&
      verticalDistFromBottom <= Math.max(16, w.rect.height * 0.85)
    );
  });

  if (matched.length === 0) return null;

  const orderedWords = [...matched].sort((a, b) => a.index - b.index);
  const rects = mergeWordRectsByLine(orderedWords);
  const { exactText, contextBefore, contextAfter } = buildContextAround(words, orderedWords);
  return { rects, exactText, contextBefore, contextAfter, matchedWords: orderedWords };
}

/**
 * Pen circle / loop / box text matcher: when a user circles or boxes a word or multi-line
 * passage with their pen or mouse, captures every word whose center sits inside the loop.
 */
export function matchCircledText(
  stroke: InkStroke,
  words: TextWordSpan[],
): TextMatchResult | null {
  if (words.length === 0 || stroke.snappedShape || stroke.points.length < 8) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let arcLength = 0;

  for (let i = 0; i < stroke.points.length; i++) {
    const p = stroke.points[i]!;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      const prev = stroke.points[i - 1]!;
      arcLength += Math.hypot(p.x - prev.x, p.y - prev.y);
    }
  }

  const width = maxX - minX;
  const height = maxY - minY;
  if (width < 22 || height < 16) {
    return null;
  }

  const first = stroke.points[0]!;
  const last = stroke.points[stroke.points.length - 1]!;
  const endDist = Math.hypot(last.x - first.x, last.y - first.y);
  const diag = Math.hypot(width, height);

  const isClosedLoop =
    endDist <= Math.max(36, diag * 0.48) && arcLength >= (width + height) * 1.1;
  const isTallEnclosingLoop = height >= 24 && arcLength >= (width + height) * 1.45;

  if (!isClosedLoop && !isTallEnclosingLoop) {
    return null;
  }

  const pad = 4;
  const matched = words.filter((w) => {
    const cx = w.rect.x + w.rect.width / 2;
    const cy = w.rect.y + w.rect.height / 2;
    return (
      cx >= minX - pad &&
      cx <= maxX + pad &&
      cy >= minY - pad &&
      cy <= maxY + pad
    );
  });

  if (matched.length === 0) return null;

  const orderedWords = [...matched].sort((a, b) => a.index - b.index);
  const rects = mergeWordRectsByLine(orderedWords);
  const { exactText, contextBefore, contextAfter } = buildContextAround(words, orderedWords);
  return { rects, exactText, contextBefore, contextAfter, matchedWords: orderedWords };
}

/**
 * Extracts tight page-local TextWordSpan[] from a rendered DOM page element (Demo Essay / Chrome Snapshots).
 * When `useViewportOrigin` is true (inside a sandboxed iframe), coordinates are measured from the
 * iframe viewport origin (0, 0) instead of `pageEl.getBoundingClientRect()` so body/margin offsets
 * never shift highlights off-grid.
 */
export function extractDomWordSpans(
  pageEl: HTMLElement,
  currentScale: number,
  useViewportOrigin = false,
): TextWordSpan[] {
  const ownerDoc = pageEl.ownerDocument;
  const pageRect = useViewportOrigin ? { left: 0, top: 0 } : pageEl.getBoundingClientRect();
  const scrollX = useViewportOrigin ? (ownerDoc.defaultView?.scrollX ?? 0) : 0;
  const scrollY = useViewportOrigin ? (ownerDoc.defaultView?.scrollY ?? 0) : 0;
  const scale = Math.max(0.05, currentScale);
  const spans: TextWordSpan[] = [];

  const walker = ownerDoc.createTreeWalker(pageEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest(".paper-drag-bar, style, script")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const range = ownerDoc.createRange();
  let node: Node | null;
  let index = 0;

  while ((node = walker.nextNode())) {
    const text = node.nodeValue ?? "";
    const regex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const clientRect = range.getBoundingClientRect();
      if (clientRect.width > 0.5 && clientRect.height > 0.5) {
        spans.push({
          text: match[0],
          rect: {
            x: (clientRect.left + scrollX - pageRect.left) / scale,
            y: (clientRect.top + scrollY - pageRect.top) / scale,
            width: clientRect.width / scale,
            height: clientRect.height / scale,
          },
          index: index++,
        });
      }
    }
  }

  return spans;
}

/**
 * Hit-tests a world point against line-aware TextHighlights (so the Eraser can erase highlights too).
 */
export function hitTestHighlight(
  wx: number,
  wy: number,
  highlight: TextHighlight,
  frameX: number,
  frameY: number,
  radius: number,
  layoutCtx?: BlockLayoutContext,
): boolean {
  let rects = highlight.rects;
  if (layoutCtx) {
    const resolved = resolveHighlightRects(highlight, layoutCtx);
    if (!resolved.visible) return false;
    rects = resolved.rects;
  }
  const lx = wx - frameX;
  const ly = wy - frameY;
  for (const r of rects) {
    if (
      lx >= r.x - radius &&
      lx <= r.x + r.width + radius &&
      ly >= r.y - radius &&
      ly <= r.y + r.height + radius
    ) {
      return true;
    }
  }
  return false;
}
