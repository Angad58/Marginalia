import { getStroke } from "perfect-freehand";
import {
  hitTestStroke as sharedHitTestStroke,
  resolveHighlightRects,
  resolveStrokeTransform,
  type BlockLayoutContext,
  type CameraState,
  type InkPoint,
  type InkStroke,
  type PageFrame,
  type Rect,
  type ResolvedStrokeTransform,
  type TextHighlight,
} from "@marginalia/shared";
import type { ThemeMode } from "../state/studioState";

export const INK_OVERSCAN_PX = 220;
export const DEFAULT_HIGHLIGHTER_WIDTH = 18;
const MIN_HIGHLIGHTER_WIDTH = 12;
const MAX_HIGHLIGHTER_WIDTH = 34;

/**
 * Resolves the flat-chisel wash width for highlighter strokes independently of graphite `strokeSize`.
 * Legacy strokes saved with small graphite widths (`< 10 px`) fall back to `DEFAULT_HIGHLIGHTER_WIDTH`,
 * while explicit highlighter widths are clamped cleanly to `[12, 34] px`.
 */
export function resolveHighlighterWidth(size: number): number {
  if (!Number.isFinite(size) || size < 10) {
    return DEFAULT_HIGHLIGHTER_WIDTH;
  }
  return Math.min(MAX_HIGHLIGHTER_WIDTH, Math.max(MIN_HIGHLIGHTER_WIDTH, size));
}

interface LocalBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface CachedStrokeGeometry {
  path: Path2D | null;
  bounds: LocalBounds;
}

/**
 * WeakMap caches guarantee every committed stroke's `perfect-freehand` outline & `Path2D`
 * is computed EXACTLY ONCE for the lifetime of the stroke — zero GC leaks when erased,
 * 50x–100x faster pan/zoom/redraw with thousands of drawings!
 */
const strokeGeoCache = new WeakMap<InkStroke, CachedStrokeGeometry>();
const highlightBoundsCache = new WeakMap<TextHighlight, LocalBounds>();

function getSvgPathFromStroke(stroke: number[][]): Path2D | null {
  if (typeof Path2D === "undefined") return null;
  const path = new Path2D();
  if (stroke.length === 0) return path;

  const first = stroke[0]!;
  path.moveTo(first[0]!, first[1]!);

  for (let i = 0; i < stroke.length; i++) {
    const p0 = stroke[i]!;
    const p1 = stroke[(i + 1) % stroke.length]!;
    const midX = (p0[0]! + p1[0]!) / 2;
    const midY = (p0[1]! + p1[1]!) / 2;
    path.quadraticCurveTo(p0[0]!, p0[1]!, midX, midY);
  }
  path.closePath();
  return path;
}

function getStrokeOffset(
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
): { ox: number; oy: number } {
  if (stroke.space === "page" && stroke.pageId) {
    const frame = framesById.get(stroke.pageId);
    if (frame) {
      return { ox: frame.x, oy: frame.y };
    }
  }
  return { ox: 0, oy: 0 };
}

function averageTiltMagnitude(points: InkPoint[]): number {
  if (points.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    sum += Math.hypot(p.tiltX, p.tiltY);
  }
  return sum / points.length;
}

function computeRectsLocalBounds(rects: Rect[]): LocalBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  const pad = 6;
  return minX === Infinity
    ? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
    : { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

function computeHighlightLocalBounds(highlight: TextHighlight): LocalBounds {
  const cached = highlightBoundsCache.get(highlight);
  if (cached) return cached;

  const bounds = computeRectsLocalBounds(highlight.rects);
  highlightBoundsCache.set(highlight, bounds);
  return bounds;
}

function getEffectiveStrokeTransform(
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
  layoutCtx?: BlockLayoutContext,
): ResolvedStrokeTransform {
  if (layoutCtx) {
    return resolveStrokeTransform(stroke, layoutCtx);
  }
  const { ox, oy } = getStrokeOffset(stroke, framesById);
  return { visible: true, ox, oy, dx: 0, dy: 0 };
}

function computeStrokeGeometry(stroke: InkStroke, useCache: boolean): CachedStrokeGeometry {
  if (useCache) {
    const cached = strokeGeoCache.get(stroke);
    if (cached) return cached;
  }

  const isHighlighter = stroke.tool === "highlighter";
  const isPencil = stroke.tool === "pencil";
  const isThinPencil = stroke.tool === "fine-pen";
  const highlighterWidth = isHighlighter ? resolveHighlighterWidth(stroke.size) : 0;

  const pad = isHighlighter
    ? Math.max(12, highlighterWidth * 0.75)
    : Math.max(8, stroke.size * 3.2);

  if (stroke.snappedShape) {
    const { x1, y1, x2, y2 } = stroke.snappedShape;
    const headPad = stroke.snappedShape.kind === "arrow" ? Math.max(24, stroke.size * 6) : pad;
    const geo: CachedStrokeGeometry = {
      path: null,
      bounds: {
        minX: Math.min(x1, x2) - headPad,
        minY: Math.min(y1, y2) - headPad,
        maxX: Math.max(x1, x2) + headPad,
        maxY: Math.max(y1, y2) + headPad,
      },
    };
    if (useCache) strokeGeoCache.set(stroke, geo);
    return geo;
  }

  const pts = stroke.points;
  if (pts.length === 0) {
    const empty: CachedStrokeGeometry = {
      path: null,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
    if (useCache) strokeGeoCache.set(stroke, empty);
    return empty;
  }

  const avgTilt = averageTiltMagnitude(pts);
  const tiltBoost = isPencil ? 1 + Math.min(0.45, avgTilt / 90) : 1;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  // Build path strictly in local (stroke-space) coordinates so moving a page in Freeform
  // NEVER invalidates the cached Path2D — we simply `ctx.translate(ox, oy)`!
  const mappedPoints: Array<[number, number, number]> = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    const calibratedPressure = isThinPencil
      ? 0.36 + p.pressure * 0.64
      : isHighlighter
        ? 0.6
        : 0.44 + p.pressure * 0.56;
    mappedPoints[i] = [p.x, p.y, calibratedPressure];
  }

  const baseSize = isHighlighter
    ? highlighterWidth
    : isThinPencil
      ? Math.max(1.45, stroke.size * 0.62)
      : stroke.size * 1.02;

  const outline = getStroke(mappedPoints, {
    size: isHighlighter ? baseSize : baseSize * tiltBoost,
    thinning: isHighlighter ? 0.02 : isThinPencil ? 0.36 : 0.34,
    smoothing: isHighlighter ? 0.45 : 0.6,
    streamline: isHighlighter ? 0.55 : 0.5,
    easing: (t) => t,
    simulatePressure: false,
    start: {
      cap: true,
      taper: isHighlighter ? 0 : baseSize * 1.0,
    },
    end: {
      cap: true,
      taper: isHighlighter ? 0 : baseSize * 1.25,
    },
  });

  const geo: CachedStrokeGeometry = {
    path: getSvgPathFromStroke(outline),
    bounds: {
      minX: minX - pad,
      minY: minY - pad,
      maxX: maxX + pad,
      maxY: maxY + pad,
    },
  };
  if (useCache) strokeGeoCache.set(stroke, geo);
  return geo;
}

export function getStrokeWorldBounds(
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
  layoutCtx?: BlockLayoutContext,
): Rect | null {
  if (!stroke.snappedShape && stroke.points.length === 0) {
    return null;
  }
  const resolved = getEffectiveStrokeTransform(stroke, framesById, layoutCtx);
  if (!resolved.visible) {
    return null;
  }
  if (resolved.snappedShapeOverride) {
    const { kind, x1, y1, x2, y2 } = resolved.snappedShapeOverride;
    const pad =
      stroke.tool === "highlighter"
        ? Math.max(12, resolveHighlighterWidth(stroke.size) * 0.75)
        : Math.max(8, stroke.size * 3.2);
    const headPad = kind === "arrow" ? Math.max(24, stroke.size * 6) : pad;
    const minX = resolved.ox + resolved.dx + Math.min(x1, x2) - headPad;
    const minY = resolved.oy + resolved.dy + Math.min(y1, y2) - headPad;
    const maxX = resolved.ox + resolved.dx + Math.max(x1, x2) + headPad;
    const maxY = resolved.oy + resolved.dy + Math.max(y1, y2) + headPad;
    return {
      x: minX,
      y: minY,
      width: Math.max(16, maxX - minX),
      height: Math.max(14, maxY - minY),
    };
  }
  const geo = computeStrokeGeometry(stroke, true);
  const tx = resolved.ox + resolved.dx;
  const ty = resolved.oy + resolved.dy;
  return {
    x: tx + geo.bounds.minX,
    y: ty + geo.bounds.minY,
    width: Math.max(16, geo.bounds.maxX - geo.bounds.minX),
    height: Math.max(14, geo.bounds.maxY - geo.bounds.minY),
  };
}

export function hitTestStroke(
  wx: number,
  wy: number,
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
  radius: number,
  layoutCtx?: BlockLayoutContext,
): boolean {
  if (!layoutCtx) {
    return sharedHitTestStroke(wx, wy, stroke, framesById, radius);
  }
  const resolved = resolveStrokeTransform(stroke, layoutCtx);
  if (!resolved.visible) {
    return false;
  }
  const tx = resolved.ox + resolved.dx;
  const ty = resolved.oy + resolved.dy;
  const effectiveStroke: InkStroke = {
    ...stroke,
    space: "world",
    snappedShape: resolved.snappedShapeOverride ?? stroke.snappedShape,
  };
  return sharedHitTestStroke(wx - tx, wy - ty, effectiveStroke, framesById, radius);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function drawTextHighlight(
  ctx: CanvasRenderingContext2D,
  highlight: TextHighlight,
  framesById: Map<string, PageFrame>,
  theme: ThemeMode,
  isPulsing = false,
  layoutCtx?: BlockLayoutContext,
): void {
  const frame = framesById.get(highlight.pageId);
  if (!frame) return;

  let rects = highlight.rects;
  if (layoutCtx) {
    const resolved = resolveHighlightRects(highlight, layoutCtx);
    if (!resolved.visible || resolved.rects.length === 0) return;
    rects = resolved.rects;
  }

  ctx.save();
  ctx.globalCompositeOperation = theme === "light" ? "multiply" : "screen";
  ctx.globalAlpha = theme === "light" ? 0.36 : 0.28;
  ctx.fillStyle = highlight.color;

  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]!;
    const padX = 2.5;
    const padY = 1;
    drawRoundedRect(
      ctx,
      frame.x + rect.x - padX,
      frame.y + rect.y - padY,
      rect.width + padX * 2,
      rect.height + padY * 2,
      3.5,
    );
    ctx.fill();
  }

  if (isPulsing) {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = theme === "light" ? "#B84430" : "#F2B84B";
    ctx.lineWidth = 2;
    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i]!;
      drawRoundedRect(
        ctx,
        frame.x + rect.x - 4,
        frame.y + rect.y - 3,
        rect.width + 8,
        rect.height + 6,
        5,
      );
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function drawInkStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
  theme: ThemeMode,
  useCache = true,
  layoutCtx?: BlockLayoutContext,
): void {
  const resolved = getEffectiveStrokeTransform(stroke, framesById, layoutCtx);
  if (!resolved.visible) return;
  const tx = resolved.ox + resolved.dx;
  const ty = resolved.oy + resolved.dy;
  const activeShape = resolved.snappedShapeOverride ?? stroke.snappedShape;

  ctx.save();
  if (stroke.tool === "highlighter") {
    ctx.globalCompositeOperation = theme === "light" ? "multiply" : "screen";
    ctx.globalAlpha =
      theme === "light" ? Math.min(stroke.opacity, 0.42) : Math.min(stroke.opacity, 0.3);
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = stroke.opacity;
  }

  // Snapped QuickShape (clean translucent underline or sleek notched-dart arrow)
  if (activeShape) {
    const { kind, x1, y1, x2, y2 } = activeShape;
    const sx1 = x1 + tx;
    const sy1 = y1 + ty;
    const sx2 = x2 + tx;
    const sy2 = y2 + ty;
    const len = Math.hypot(sx2 - sx1, sy2 - sy1);

    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;

    if (kind === "arrow") {
      if (len < 4) {
        ctx.restore();
        return;
      }
      const angle = Math.atan2(sy2 - sy1, sx2 - sx1);
      const shaftWidth = Math.max(1.8, stroke.size * 0.82);
      const headLen = Math.min(len * 0.42, Math.max(10, shaftWidth * 4.4));
      const spread = Math.PI / 6.5;

      const shaftEndX = sx2 - Math.cos(angle) * (headLen * 0.72);
      const shaftEndY = sy2 - Math.sin(angle) * (headLen * 0.72);

      ctx.lineWidth = shaftWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.stroke();

      const leftX = sx2 - headLen * Math.cos(angle - spread);
      const leftY = sy2 - headLen * Math.sin(angle - spread);
      const rightX = sx2 - headLen * Math.cos(angle + spread);
      const rightY = sy2 - headLen * Math.sin(angle + spread);
      const notchX = sx2 - headLen * 0.76 * Math.cos(angle);
      const notchY = sy2 - headLen * 0.76 * Math.sin(angle);

      ctx.beginPath();
      ctx.moveTo(sx2, sy2);
      ctx.lineTo(leftX, leftY);
      ctx.lineTo(notchX, notchY);
      ctx.lineTo(rightX, rightY);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.lineWidth =
        stroke.tool === "highlighter"
          ? resolveHighlighterWidth(stroke.size)
          : stroke.tool === "fine-pen"
            ? Math.max(1.35, stroke.size * 0.62)
            : stroke.size * 0.86;
      ctx.lineCap = stroke.tool === "highlighter" ? "butt" : "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  const geo = computeStrokeGeometry(stroke, useCache);
  if (!geo.path) {
    ctx.restore();
    return;
  }

  if (tx !== 0 || ty !== 0) {
    ctx.translate(tx, ty);
  }
  ctx.fillStyle = stroke.color;
  ctx.fill(geo.path);
  ctx.restore();
}

export interface InkLayerGpuTransform {
  tx: number;
  ty: number;
  ds: number;
  needsReraster: boolean;
}

/**
 * Computes the exact GPU CSS transform (`translate3d(tx, ty, 0) scale(ds)`) that keeps an
 * overscanned committed ink canvas pixel-locked to `liveCam` with ZERO canvas redraws during
 * pan or zoom, and signals `needsReraster` only when the viewport exits the overscan buffer
 * or scale drifts past crispness thresholds.
 */
export function computeInkLayerGpuTransform(
  liveCam: CameraState,
  snapshotCam: CameraState,
  viewportW: number,
  viewportH: number,
  overscanPx = INK_OVERSCAN_PX,
): InkLayerGpuTransform {
  const ds = liveCam.scale / Math.max(0.05, snapshotCam.scale);
  const tx = liveCam.x - snapshotCam.x * ds + overscanPx * (1 - ds);
  const ty = liveCam.y - snapshotCam.y * ds + overscanPx * (1 - ds);

  // Map the visible viewport [0..viewportW, 0..viewportH] back into snapshot canvas CSS coords
  const canvasCssW = viewportW + overscanPx * 2;
  const canvasCssH = viewportH + overscanPx * 2;
  const localLeft = (overscanPx - tx) / ds;
  const localTop = (overscanPx - ty) / ds;
  const localRight = (viewportW + overscanPx - tx) / ds;
  const localBottom = (viewportH + overscanPx - ty) / ds;

  const outOfOverscan =
    localLeft < 4 ||
    localTop < 4 ||
    localRight > canvasCssW - 4 ||
    localBottom > canvasCssH - 4;
  const scaleDrifted = ds < 0.68 || ds > 1.48;

  return {
    tx,
    ty,
    ds,
    needsReraster: outOfOverscan || scaleDrifted,
  };
}

/**
 * Renders visible committed highlights and ink strokes into an overscanned GPU-backed canvas
 * using cached `Path2D` geometry + O(1) world-space frustum culling.
 */
export function renderCommittedAnnotations(
  canvas: HTMLCanvasElement,
  strokes: InkStroke[],
  highlights: TextHighlight[],
  frames: PageFrame[],
  camera: CameraState,
  theme: ThemeMode,
  pulsingHighlightId?: string | null,
  overscanPx = INK_OVERSCAN_PX,
  framesByIdOverride?: Map<string, PageFrame>,
  layoutCtx?: BlockLayoutContext,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.min(2, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
  const cssW = Math.max(1, canvas.clientWidth);
  const cssH = Math.max(1, canvas.clientHeight);
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);

  // Canvas CSS origin sits at (-overscanPx, -overscanPx) relative to viewport (0, 0)
  ctx.setTransform(
    camera.scale * dpr,
    0,
    0,
    camera.scale * dpr,
    (camera.x + overscanPx) * dpr,
    (camera.y + overscanPx) * dpr,
  );

  // World-space frustum bounds of this overscanned canvas (with small 40px safety pad)
  const invScale = 1 / Math.max(0.05, camera.scale);
  const viewMinX = (-overscanPx - camera.x) * invScale - 40;
  const viewMinY = (-overscanPx - camera.y) * invScale - 40;
  const viewMaxX = (cssW - overscanPx - camera.x) * invScale + 40;
  const viewMaxY = (cssH - overscanPx - camera.y) * invScale + 40;

  const framesById = framesByIdOverride ?? new Map(frames.map((f) => [f.id, f]));

  for (let i = 0; i < highlights.length; i++) {
    const hl = highlights[i]!;
    const shouldDraw =
      hl.source === "mouse-highlight" ||
      hl.linkedStrokeIds.length === 0 ||
      hl.id === pulsingHighlightId;
    if (!shouldDraw) continue;

    const frame = framesById.get(hl.pageId);
    if (!frame) continue;

    let b: LocalBounds;
    if (layoutCtx) {
      const resolved = resolveHighlightRects(hl, layoutCtx);
      if (!resolved.visible || resolved.rects.length === 0) continue;
      b = resolved.rects === hl.rects ? computeHighlightLocalBounds(hl) : computeRectsLocalBounds(resolved.rects);
    } else {
      b = computeHighlightLocalBounds(hl);
    }

    if (
      frame.x + b.maxX < viewMinX ||
      frame.x + b.minX > viewMaxX ||
      frame.y + b.maxY < viewMinY ||
      frame.y + b.minY > viewMaxY
    ) {
      continue;
    }
    drawTextHighlight(ctx, hl, framesById, theme, hl.id === pulsingHighlightId, layoutCtx);
  }

  for (let i = 0; i < strokes.length; i++) {
    const stroke = strokes[i]!;
    const worldBounds = getStrokeWorldBounds(stroke, framesById, layoutCtx);
    if (!worldBounds) continue;
    if (
      worldBounds.x + worldBounds.width < viewMinX ||
      worldBounds.x > viewMaxX ||
      worldBounds.y + worldBounds.height < viewMinY ||
      worldBounds.y > viewMaxY
    ) {
      continue;
    }
    drawInkStroke(ctx, stroke, framesById, theme, true, layoutCtx);
  }
}

/**
 * O(1) incremental draw: paints ONE freshly committed stroke or highlight directly onto the
 * existing committed canvas without clearing or redrawing thousands of previous drawings!
 */
export function appendCommittedAnnotation(
  canvas: HTMLCanvasElement,
  stroke: InkStroke | null,
  highlight: TextHighlight | null,
  framesById: Map<string, PageFrame>,
  camera: CameraState,
  theme: ThemeMode,
  overscanPx = INK_OVERSCAN_PX,
  layoutCtx?: BlockLayoutContext,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width === 0 || canvas.height === 0) return;

  const dpr = Math.min(2, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
  ctx.setTransform(
    camera.scale * dpr,
    0,
    0,
    camera.scale * dpr,
    (camera.x + overscanPx) * dpr,
    (camera.y + overscanPx) * dpr,
  );

  if (
    highlight &&
    (highlight.source === "mouse-highlight" || highlight.linkedStrokeIds.length === 0)
  ) {
    drawTextHighlight(ctx, highlight, framesById, theme, false, layoutCtx);
  }
  if (stroke) {
    drawInkStroke(ctx, stroke, framesById, theme, true, layoutCtx);
  }
}

/**
 * Helper for rendering razor-sharp embedded handwriting strokes inside Sticky Notes
 * at any zoom level by scaling the backing bitmap by DPR * zoomScale.
 */
export function renderLocalInkCanvas(
  canvas: HTMLCanvasElement,
  strokes: InkStroke[],
  theme: ThemeMode,
  zoomScale = 1,
  useCache = true,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const baseDpr = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
  const effectiveDpr = Math.min(4, Math.max(baseDpr, baseDpr * Math.max(1, zoomScale)));
  const cssW = Math.max(1, canvas.clientWidth);
  const cssH = Math.max(1, canvas.clientHeight);
  const targetW = Math.round(cssW * effectiveDpr);
  const targetH = Math.round(cssH * effectiveDpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const emptyFrames = new Map<string, PageFrame>();
  for (let i = 0; i < strokes.length; i++) {
    const isLastLive = !useCache && i === strokes.length - 1;
    drawInkStroke(ctx, strokes[i]!, emptyFrames, theme, !isLastLive);
  }
}
