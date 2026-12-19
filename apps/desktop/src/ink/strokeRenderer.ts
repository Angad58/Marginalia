import { getStroke } from "perfect-freehand";
import type { CameraState, InkPoint, InkStroke, PageFrame } from "@marginalia/shared";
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

function getStrokeOffset(stroke: InkStroke, framesById: Map<string, PageFrame>): { ox: number; oy: number } {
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
    ctx.globalAlpha = theme === "light" ? stroke.opacity : Math.min(stroke.opacity, 0.34);
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = stroke.opacity;
  }

  // Snapped QuickShape (ruler-straight underline or crisp arrow)
  if (stroke.snappedShape) {
    const { kind, x1, y1, x2, y2 } = stroke.snappedShape;
    const sx1 = x1 + ox;
    const sy1 = y1 + oy;
    const sx2 = x2 + ox;
    const sy2 = y2 + oy;

    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.tool === "highlighter" ? stroke.size * 3.4 : stroke.size;
    ctx.lineCap = stroke.tool === "highlighter" ? "butt" : "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    ctx.moveTo(sx1, sy1);
    ctx.lineTo(sx2, sy2);
    ctx.stroke();

    if (kind === "arrow") {
      const angle = Math.atan2(sy2 - sy1, sx2 - sx1);
      const headLen = Math.max(10, stroke.size * 4.2);
      const spread = Math.PI / 6.2;
      ctx.beginPath();
      ctx.moveTo(sx2, sy2);
      ctx.lineTo(sx2 - headLen * Math.cos(angle - spread), sy2 - headLen * Math.sin(angle - spread));
      ctx.lineTo(sx2 - headLen * Math.cos(angle + spread), sy2 - headLen * Math.sin(angle + spread));
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
    return;
  }

  const pts = stroke.points;
  if (pts.length === 0) {
    ctx.restore();
    return;
  }

  // Subtle tilt widening for pencil & highlighter on HP MPP tilt pens
  const avgTilt = averageTiltMagnitude(pts);
  const tiltBoost =
    stroke.tool === "pencil" || stroke.tool === "highlighter"
      ? 1 + Math.min(0.65, avgTilt / 80)
      : 1;

  const isHighlighter = stroke.tool === "highlighter";
  const isPencil = stroke.tool === "pencil";

  const outline = getStroke(
    pts.map((p) => [p.x + ox, p.y + oy, p.pressure]),
    {
      size: (isHighlighter ? stroke.size * 3.6 : stroke.size) * tiltBoost,
      thinning: isHighlighter ? 0.08 : isPencil ? 0.42 : 0.56,
      smoothing: isHighlighter ? 0.45 : 0.62,
      streamline: isHighlighter ? 0.55 : 0.48,
      easing: (t) => t,
      simulatePressure: false,
      start: {
        cap: true,
        taper: isHighlighter ? 0 : stroke.size * 1.4,
      },
      end: {
        cap: true,
        taper: isHighlighter ? 0 : stroke.size * 1.8,
      },
    },
  );

  const path = getSvgPathFromStroke(outline);
  ctx.fillStyle = stroke.color;
  ctx.fill(path);
  ctx.restore();
}

export function renderStrokeList(
  canvas: HTMLCanvasElement,
  strokes: InkStroke[],
  frames: PageFrame[],
  camera: CameraState,
  theme: ThemeMode,
  snapHaloWorld?: { x: number; y: number } | null,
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
  for (const stroke of strokes) {
    drawInkStroke(ctx, stroke, framesById, theme);
  }

  // Subtle tactile golden snap halo when QuickShape triggers
  if (snapHaloWorld) {
    ctx.save();
    ctx.strokeStyle = theme === "light" ? "rgba(214, 146, 44, 0.9)" : "rgba(242, 184, 75, 0.92)";
    ctx.lineWidth = 2 / camera.scale;
    ctx.beginPath();
    ctx.arc(snapHaloWorld.x, snapHaloWorld.y, 11 / camera.scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}
