import type { InkPoint, InkStroke, PageFrame, Rect, SnappedShape } from "./schema.js";

export interface Point2D {
  x: number;
  y: number;
}

export interface CameraState {
  /** World coordinate offset rendered at screen origin (screen = world * scale + offset) */
  x: number;
  y: number;
  scale: number;
}

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 5.0;

export function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

export function screenToWorld(sx: number, sy: number, camera: CameraState): Point2D {
  return {
    x: (sx - camera.x) / camera.scale,
    y: (sy - camera.y) / camera.scale,
  };
}

export function worldToScreen(wx: number, wy: number, camera: CameraState): Point2D {
  return {
    x: wx * camera.scale + camera.x,
    y: wy * camera.scale + camera.y,
  };
}

export function zoomCameraAtScreenPoint(
  camera: CameraState,
  targetScale: number,
  screenX: number,
  screenY: number,
): CameraState {
  const nextScale = clampZoom(targetScale);
  const worldFocus = screenToWorld(screenX, screenY, camera);
  return {
    x: screenX - worldFocus.x * nextScale,
    y: screenY - worldFocus.y * nextScale,
    scale: nextScale,
  };
}

export function worldToPageLocal(wx: number, wy: number, frame: PageFrame): Point2D {
  return {
    x: wx - frame.x,
    y: wy - frame.y,
  };
}

export function pageLocalToWorld(px: number, py: number, frame: PageFrame): Point2D {
  return {
    x: px + frame.x,
    y: py + frame.y,
  };
}

export function findPageAtWorldPoint(
  wx: number,
  wy: number,
  frames: PageFrame[],
  padding = 0,
): PageFrame | undefined {
  for (const frame of frames) {
    if (
      wx >= frame.x - padding &&
      wx <= frame.x + frame.width + padding &&
      wy >= frame.y - padding &&
      wy <= frame.y + frame.height + padding
    ) {
      return frame;
    }
  }
  return undefined;
}

/**
 * Computes a centered reading-width camera that preserves current vertical reading
 * position when `preserveWorldY` is provided, or starts neatly at the top of page 1.
 */
export function computeReadingWidthCamera(
  frames: PageFrame[],
  viewportWidth: number,
  viewportHeight: number,
  marginRatio = 0.22,
  preserveWorldY?: number,
): CameraState {
  const primary = frames[0];
  if (!primary || viewportWidth <= 0 || viewportHeight <= 0) {
    return { x: 0, y: 40, scale: 1 };
  }

  const usableWidth = viewportWidth * (1 - marginRatio);
  const scale = clampZoom(Math.min(1.14, usableWidth / primary.width));
  const centeredX = viewportWidth / 2 - (primary.x + primary.width / 2) * scale;

  const y =
    preserveWorldY !== undefined
      ? viewportHeight * 0.35 - preserveWorldY * scale
      : 68 - primary.y * scale;

  return { x: centeredX, y, scale };
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export interface QuickShapeOptions {
  /** Force arrow snapping when user is using the Arrow tool */
  forceArrow?: boolean;
  /** Snap nearly-horizontal lines (within angleDeg) to perfectly level underlines */
  horizontalSnapDeg?: number;
}

/**
 * Recognizes a straight line or arrow when the user pauses at the end of a stroke (QuickShape).
 * Returns null if the stroke is too short or too curved to be a line/arrow.
 */
export function recognizeQuickShape(
  points: InkPoint[],
  options: QuickShapeOptions = {},
): SnappedShape | null {
  if (points.length < 2) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const chord = dist(first, last);
  if (chord < 24) return null;

  let arcLength = 0;
  let maxDeviation = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    arcLength += dist(prev, curr);
    const dev = pointToSegmentDistance(curr, first, last);
    if (dev > maxDeviation) maxDeviation = dev;
  }

  // Straightness check: allow gentle human hand wobble (~16% of chord or <= 18px)
  const straightnessRatio = arcLength / Math.max(chord, 1);
  const maxAllowedDev = Math.max(14, chord * 0.16);
  if (!options.forceArrow && (straightnessRatio > 1.32 || maxDeviation > maxAllowedDev)) {
    return null;
  }

  let x2 = last.x;
  let y2 = last.y;
  const snapDeg = options.horizontalSnapDeg ?? 5.5;
  const angleDeg = Math.abs((Math.atan2(y2 - first.y, x2 - first.x) * 180) / Math.PI);
  const nearHorizontal = angleDeg <= snapDeg || Math.abs(180 - angleDeg) <= snapDeg;
  const nearVertical = Math.abs(90 - angleDeg) <= snapDeg;

  if (nearHorizontal) {
    y2 = first.y;
  } else if (nearVertical) {
    x2 = first.x;
  }

  return {
    kind: options.forceArrow ? "arrow" : "line",
    x1: first.x,
    y1: first.y,
    x2,
    y2,
  };
}

export interface VerticalInterval {
  y: number;
  height: number;
}

/**
 * Collision-free margin callout vertical slot solver.
 * Finds a Y position closest to `desiredY` that does not overlap any existing card
 * in the same margin column, maintaining at least `gap` pixels of breathing room.
 */
export function solveMarginSlot(
  desiredY: number,
  cardHeight: number,
  existing: VerticalInterval[],
  gap = 14,
): number {
  if (existing.length === 0) return desiredY;

  const sorted = [...existing].sort((a, b) => a.y - b.y);
  const overlaps = (candidateY: number): boolean => {
    const top = candidateY;
    const bottom = candidateY + cardHeight;
    return sorted.some((slot) => !(bottom + gap <= slot.y || top >= slot.y + slot.height + gap));
  };

  if (!overlaps(desiredY)) {
    return desiredY;
  }

  const candidates: number[] = [];
  for (const slot of sorted) {
    // Candidate immediately above this slot
    const above = slot.y - gap - cardHeight;
    if (!overlaps(above)) candidates.push(above);
    // Candidate immediately below this slot
    const below = slot.y + slot.height + gap;
    if (!overlaps(below)) candidates.push(below);
  }

  let bestY = desiredY;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const d = Math.abs(c - desiredY);
    // Tiny tie-breaker prefers placing below rather than jumping way above
    if (d < bestDist || (Math.abs(d - bestDist) < 0.01 && c > bestY)) {
      bestDist = d;
      bestY = c;
    }
  }
  return bestY;
}

export interface ElasticArrowGeometry {
  pathD: string;
  start: Point2D;
  end: Point2D;
  arrowHeadPoints: [Point2D, Point2D, Point2D];
}

export interface StickySideOptions {
  shapeKind?: "underline" | "circle" | "highlight" | "point";
  leftLoad?: number;
  rightLoad?: number;
}

/**
 * Fast O(1) heuristic to decide whether a newly linked Sticky Note belongs in the left
 * or right margin based on mark horizontal position, underline span coverage, shape,
 * and nearby margin crowding (avoids crossing across the whole line of text).
 */
export function chooseOptimalStickySide(
  anchorRect: Rect,
  pageWidth: number,
  options: StickySideOptions = {},
): "left" | "right" {
  const safePageW = Math.max(1, pageWidth);
  const leftClear = Math.max(0, anchorRect.x);
  const rightClear = Math.max(0, safePageW - (anchorRect.x + anchorRect.width));
  const spanRatio = anchorRect.width / safePageW;
  const leftLoad = options.leftLoad ?? 0;
  const rightLoad = options.rightLoad ?? 0;
  const loadBiasPx = (rightLoad - leftLoad) * 56;

  // Wide/full-line underlines span both margins -> pick the less-crowded margin (right on tie)
  if (spanRatio >= 0.58 && options.shapeKind !== "circle") {
    return leftLoad < rightLoad ? "left" : "right";
  }

  // Compact marks, circles, and partial underlines hug whichever page edge is closer
  const effectiveLeftDist = leftClear - loadBiasPx;
  const effectiveRightDist = rightClear;
  if (effectiveLeftDist + 24 < effectiveRightDist) {
    return "left";
  }
  return "right";
}

/**
 * Finds the exact point on a graphic/circled stroke's outer boundary closest to `targetPoint`
 * in O(N) (subsampled to <= 180 checks, < 0.01ms) and nudges outward by `outwardPad` px so
 * connector arrowheads kiss the circle's rim instead of stabbing its center text.
 */
export function computeClosestGraphicAnchorPoint(
  points: ReadonlyArray<{ x: number; y: number }>,
  targetPoint: Point2D,
  offsetX = 0,
  offsetY = 0,
  outwardPad = 4,
): Point2D | null {
  if (points.length === 0) return null;
  const step = Math.max(1, Math.floor(points.length / 180));
  let bestX = points[0]!.x + offsetX;
  let bestY = points[0]!.y + offsetY;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < points.length; i += step) {
    const p = points[i]!;
    const wx = p.x + offsetX;
    const wy = p.y + offsetY;
    const dx = targetPoint.x - wx;
    const dy = targetPoint.y - wy;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestX = wx;
      bestY = wy;
    }
  }
  // Always include final point for open strokes
  const last = points[points.length - 1]!;
  const lwx = last.x + offsetX;
  const lwy = last.y + offsetY;
  const lSq = (targetPoint.x - lwx) ** 2 + (targetPoint.y - lwy) ** 2;
  if (lSq < bestDistSq) {
    bestDistSq = lSq;
    bestX = lwx;
    bestY = lwy;
  }

  const d = Math.sqrt(bestDistSq);
  if (d > 1e-3 && outwardPad > 0) {
    const push = Math.min(outwardPad, d * 0.35);
    return {
      x: bestX + ((targetPoint.x - bestX) / d) * push,
      y: bestY + ((targetPoint.y - bestY) / d) * push,
    };
  }
  return { x: bestX, y: bestY };
}

/**
 * Generates a smooth cubic Bézier connector from a margin sticky card to an underline, highlight,
 * or exact closest rim point of a circled graphic (`exactEdgePoint`).
 */
export function computeElasticArrowPath(
  anchorRect: Rect,
  cardRect: Rect,
  exactEdgePoint?: Point2D | null,
): ElasticArrowGeometry {
  const anchorCenterX = exactEdgePoint ? exactEdgePoint.x : anchorRect.x + anchorRect.width / 2;
  const anchorCenterY = exactEdgePoint ? exactEdgePoint.y : anchorRect.y + anchorRect.height / 2;
  const cardCenterX = cardRect.x + cardRect.width / 2;
  const cardCenterY = cardRect.y + cardRect.height / 2;

  const cardIsRight = cardCenterX >= anchorCenterX;
  const start: Point2D = {
    x: cardIsRight ? cardRect.x : cardRect.x + cardRect.width,
    y: cardCenterY,
  };
  const end: Point2D = exactEdgePoint
    ? exactEdgePoint
    : {
        x: cardIsRight ? anchorRect.x + anchorRect.width + 4 : anchorRect.x - 4,
        y: anchorCenterY,
      };

  const dx = Math.abs(end.x - start.x);
  const bend = Math.max(36, Math.min(140, dx * 0.45));
  const dir = cardIsRight ? -1 : 1;

  const cx1 = start.x + dir * bend;
  const cy1 = start.y;
  const cx2 = end.x - dir * bend;
  const cy2 = end.y;

  const pathD = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${cx2.toFixed(1)} ${cy2.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;

  // Tangent at t=1 is (end - c2)
  const angle = Math.atan2(end.y - cy2, end.x - cx2);
  const headLen = 9;
  const spread = Math.PI / 6.5;
  const tip: Point2D = end;
  const leftWing: Point2D = {
    x: end.x - headLen * Math.cos(angle - spread),
    y: end.y - headLen * Math.sin(angle - spread),
  };
  const rightWing: Point2D = {
    x: end.x - headLen * Math.cos(angle + spread),
    y: end.y - headLen * Math.sin(angle + spread),
  };

  return {
    pathD,
    start,
    end,
    arrowHeadPoints: [tip, leftWing, rightWing],
  };
}

/**
 * Hit-tests a world coordinate against an ink stroke (either raw points or snapped shape).
 */
export function hitTestStroke(
  wx: number,
  wy: number,
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
  radius: number,
): boolean {
  let tx = wx;
  let ty = wy;

  if (stroke.space === "page" && stroke.pageId) {
    const frame = framesById.get(stroke.pageId);
    if (!frame) return false;
    tx -= frame.x;
    ty -= frame.y;
  }

  const threshold = radius + stroke.size * 0.6;
  const p = { x: tx, y: ty };

  if (stroke.snappedShape) {
    const { x1, y1, x2, y2 } = stroke.snappedShape;
    return pointToSegmentDistance(p, { x: x1, y: y1 }, { x: x2, y: y2 }) <= threshold;
  }

  const pts = stroke.points;
  if (pts.length === 1) {
    return dist(p, pts[0]!) <= threshold;
  }
  for (let i = 1; i < pts.length; i++) {
    if (pointToSegmentDistance(p, pts[i - 1]!, pts[i]!) <= threshold) {
      return true;
    }
  }
  return false;
}

/**
 * Computes a zoom-clarity-aware stroke width for sticky note handwriting so zooming in closely
 * yields crisper finer lines while still tracking the global stroke width slider (minimum 1.4px).
 */
export function computeZoomAdjustedStrokeSize(baseSize: number, zoomScale = 1): number {
  const safeBase = Math.max(1.4, baseSize);
  const safeZoom = Math.max(1, zoomScale);
  const adjusted = safeBase / Math.pow(safeZoom, 0.5);
  return Math.max(1.4, Math.round(adjusted * 100) / 100);
}

function lerpPoint(a: InkPoint, b: InkPoint, t: number): InkPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: a.pressure + (b.pressure - a.pressure) * t,
    tiltX: a.tiltX + (b.tiltX - a.tiltX) * t,
    tiltY: a.tiltY + (b.tiltY - a.tiltY) * t,
    t: a.t + (b.t - a.t) * t,
  };
}

/**
 * Computes the sub-intervals of t in [0, 1] along segment A->B that lie OUTSIDE the circle (C, r).
 * Used for smooth, exact vector partial-stroke erasing with zero pixel artifacts.
 */
function segmentIntervalsOutsideCircle(
  a: Point2D,
  b: Point2D,
  cx: number,
  cy: number,
  r: number,
): Array<[number, number]> {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - cx;
  const fy = a.y - cy;
  const qa = dx * dx + dy * dy;
  const rSq = r * r;

  if (qa < 1e-8) {
    return fx * fx + fy * fy > rSq ? [[0, 1]] : [];
  }

  const qb = 2 * (fx * dx + fy * dy);
  const qc = fx * fx + fy * fy - rSq;
  const disc = qb * qb - 4 * qa * qc;

  if (disc <= 0) {
    // Segment line never enters circle
    return [[0, 1]];
  }

  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-qb - sqrtDisc) / (2 * qa);
  const t2 = (-qb + sqrtDisc) / (2 * qa);

  // Inside interval is [t1, t2]
  if (t2 <= 0 || t1 >= 1) {
    return [[0, 1]];
  }
  if (t1 <= 0 && t2 >= 1) {
    return [];
  }

  const out: Array<[number, number]> = [];
  if (t1 > 0.001) out.push([0, Math.min(1, t1)]);
  if (t2 < 0.999) out.push([Math.max(0, t2), 1]);
  return out;
}

function densifySnappedShape(stroke: InkStroke, stepPx = 3): InkPoint[] {
  const s = stroke.snappedShape;
  if (!s) return stroke.points;
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  const steps = Math.max(2, Math.ceil(len / stepPx));
  const out: InkPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    out.push({
      x: s.x1 + (s.x2 - s.x1) * t,
      y: s.y1 + (s.y2 - s.y1) * t,
      pressure: 0.55,
      tiltX: 0,
      tiltY: 0,
      t: i * 4,
    });
  }
  return out;
}

export interface PartialEraseResult {
  hit: boolean;
  replacementStrokes: InkStroke[];
}

/**
 * Vector-exact Partial Eraser: slices ONLY the portions of `stroke` touched by the eraser
 * circle `(cx, cy, radius)` and returns 0, 1, or multiple continuous remaining sub-strokes.
 * Pass `framesById` when erasing in world coordinates; omit it when erasing inside a local
 * Sticky Note canvas.
 */
export function eraseStrokePartial(
  stroke: InkStroke,
  cx: number,
  cy: number,
  radius: number,
  framesById?: Map<string, PageFrame>,
): PartialEraseResult {
  let lx = cx;
  let ly = cy;
  if (framesById && stroke.space === "page" && stroke.pageId) {
    const frame = framesById.get(stroke.pageId);
    if (!frame) return { hit: false, replacementStrokes: [stroke] };
    lx -= frame.x;
    ly -= frame.y;
  }

  const r = Math.max(2, radius + stroke.size * 0.45);
  const pCenter = { x: lx, y: ly };

  // Quick hit check first — untouched strokes return the exact same object reference (keeps WeakMap Path2D cache!)
  let anyHit = false;
  if (stroke.snappedShape) {
    const s = stroke.snappedShape;
    anyHit = pointToSegmentDistance(pCenter, { x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }) <= r;
  } else {
    const pts = stroke.points;
    if (pts.length === 1) {
      anyHit = dist(pCenter, pts[0]!) <= r;
    } else {
      for (let i = 1; i < pts.length; i++) {
        if (pointToSegmentDistance(pCenter, pts[i - 1]!, pts[i]!) <= r) {
          anyHit = true;
          break;
        }
      }
    }
  }

  if (!anyHit) {
    return { hit: false, replacementStrokes: [stroke] };
  }

  const sourcePts = stroke.snappedShape ? densifySnappedShape(stroke) : stroke.points;
  if (sourcePts.length < 2) {
    return { hit: true, replacementStrokes: [] };
  }

  const chains: InkPoint[][] = [];
  let current: InkPoint[] = [];

  const flushChain = () => {
    if (current.length >= 2) {
      let arc = 0;
      for (let k = 1; k < current.length; k++) {
        arc += dist(current[k - 1]!, current[k]!);
      }
      if (arc >= 2.0) {
        chains.push(current);
      }
    }
    current = [];
  };

  for (let i = 1; i < sourcePts.length; i++) {
    const a = sourcePts[i - 1]!;
    const b = sourcePts[i]!;
    const outside = segmentIntervalsOutsideCircle(a, b, lx, ly, r);

    if (outside.length === 0) {
      flushChain();
      continue;
    }

    for (let j = 0; j < outside.length; j++) {
      const [tStart, tEnd] = outside[j]!;
      const pStart = tStart <= 0.001 ? a : lerpPoint(a, b, tStart);
      const pEnd = tEnd >= 0.999 ? b : lerpPoint(a, b, tEnd);

      // If this outside interval doesn't connect continuously to the start of segment (tStart > 0), break chain
      if (tStart > 0.001) {
        flushChain();
      }
      if (current.length === 0) {
        current.push(pStart);
      }
      const last = current[current.length - 1]!;
      if (dist(last, pEnd) >= 0.25) {
        current.push(pEnd);
      }
      if (tEnd < 0.999) {
        flushChain();
      }
    }
  }
  flushChain();

  const nonce = Math.random().toString(36).slice(2, 6);
  const replacementStrokes: InkStroke[] = chains.map((pts, idx) => ({
    ...stroke,
    id: `${stroke.id.split("-pe-")[0]}-pe-${idx}-${nonce}`,
    snappedShape: undefined,
    points: pts,
  }));

  return { hit: true, replacementStrokes };
}
