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

/**
 * Generates a smooth cubic Bézier connector from a highlight/anchor rect to a margin note card.
 * The arrow points from the margin note toward the highlighted line (or vice versa via start/end).
 */
export function computeElasticArrowPath(
  anchorRect: Rect,
  cardRect: Rect,
): ElasticArrowGeometry {
  const anchorCenterX = anchorRect.x + anchorRect.width / 2;
  const anchorCenterY = anchorRect.y + anchorRect.height / 2;
  const cardCenterX = cardRect.x + cardRect.width / 2;
  const cardCenterY = cardRect.y + cardRect.height / 2;

  const cardIsRight = cardCenterX >= anchorCenterX;
  const start: Point2D = {
    x: cardIsRight ? cardRect.x : cardRect.x + cardRect.width,
    y: cardCenterY,
  };
  const end: Point2D = {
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
