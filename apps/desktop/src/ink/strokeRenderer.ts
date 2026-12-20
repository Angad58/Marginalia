import { getStroke } from "perfect-freehand";
import type {
  CameraState,
  InkPoint,
  InkStroke,
  PageFrame,
  TextHighlight,
} from "@marginalia/shared";
import type { ThemeMode } from "../state/studioState";

function getSvgPathFromStroke(stroke: number[][]): Path2D {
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
  for (const p of points) {
    sum += Math.hypot(p.tiltX, p.tiltY);
  }
  return sum / points.length;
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
): void {
  const frame = framesById.get(highlight.pageId);
  if (!frame) return;

  ctx.save();
  ctx.globalCompositeOperation = theme === "light" ? "multiply" : "screen";
  ctx.globalAlpha = theme === "light" ? 0.36 : 0.28;
  ctx.fillStyle = highlight.color;

  for (const rect of highlight.rects) {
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
    for (const rect of highlight.rects) {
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
): void {
  const { ox, oy } = getStrokeOffset(stroke, framesById);

  ctx.save();
  if (stroke.tool === "highlighter") {
    ctx.globalCompositeOperation = theme === "light" ? "multiply" : "screen";
    ctx.globalAlpha = theme === "light" ? stroke.opacity : Math.min(stroke.opacity, 0.3);
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = stroke.opacity;
  }

  // Snapped QuickShape (clean translucent underline or sleek notched-dart arrow)
  if (stroke.snappedShape) {
    const { kind, x1, y1, x2, y2 } = stroke.snappedShape;
    const sx1 = x1 + ox;
    const sy1 = y1 + oy;
    const sx2 = x2 + ox;
    const sy2 = y2 + oy;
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
          ? stroke.size * 2.4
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

  const pts = stroke.points;
  if (pts.length === 0) {
    ctx.restore();
    return;
  }

  const isHighlighter = stroke.tool === "highlighter";
  const isPencil = stroke.tool === "pencil";
  const isThinPencil = stroke.tool === "fine-pen";

  const avgTilt = averageTiltMagnitude(pts);
  const tiltBoost = isPencil || isHighlighter ? 1 + Math.min(0.45, avgTilt / 90) : 1;

  const mappedPoints = pts.map((p) => {
    const calibratedPressure = isThinPencil
      ? 0.36 + p.pressure * 0.64
      : isHighlighter
        ? 0.6
        : 0.44 + p.pressure * 0.56;
    return [p.x + ox, p.y + oy, calibratedPressure] as [number, number, number];
  });

  const baseSize = isHighlighter
    ? stroke.size * 2.35
    : isThinPencil
      ? Math.max(1.45, stroke.size * 0.62)
      : stroke.size * 1.02;

  const outline = getStroke(mappedPoints, {
    size: baseSize * tiltBoost,
    thinning: isHighlighter ? 0.04 : isThinPencil ? 0.36 : 0.34,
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

  const path = getSvgPathFromStroke(outline);
  ctx.fillStyle = stroke.color;
  ctx.fill(path);
  ctx.restore();
}

export function renderCommittedAnnotations(
  canvas: HTMLCanvasElement,
  strokes: InkStroke[],
  highlights: TextHighlight[],
  frames: PageFrame[],
  camera: CameraState,
  theme: ThemeMode,
  pulsingHighlightId?: string | null,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);

  ctx.setTransform(
    camera.scale * dpr,
    0,
    0,
    camera.scale * dpr,
    camera.x * dpr,
    camera.y * dpr,
  );

  const framesById = new Map(frames.map((f) => [f.id, f]));

  for (const hl of highlights) {
    if (hl.source === "mouse-highlight" || hl.linkedStrokeIds.length === 0) {
      drawTextHighlight(ctx, hl, framesById, theme, hl.id === pulsingHighlightId);
    } else if (hl.id === pulsingHighlightId) {
      drawTextHighlight(ctx, hl, framesById, theme, true);
    }
  }

  for (const stroke of strokes) {
    drawInkStroke(ctx, stroke, framesById, theme);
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
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const baseDpr = window.devicePixelRatio || 1;
  const effectiveDpr = Math.min(5, Math.max(baseDpr, baseDpr * Math.max(1, zoomScale)));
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
  for (const stroke of strokes) {
    drawInkStroke(ctx, stroke, emptyFrames, theme);
  }
}
