import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GripHorizontal, MessageSquarePlus } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  clampZoom,
  findPageAtWorldPoint,
  hitTestStroke,
  pageLocalToWorld,
  recognizeQuickShape,
  screenToWorld,
  worldToPageLocal,
  zoomCameraAtScreenPoint,
  type CameraState,
  type InkPoint,
  type InkStroke,
  type InkToolKind,
  type MarginCallout,
  type PageFrame,
  type StickyNote,
  type TextHighlight,
} from "@marginalia/shared";
import { MarginCalloutLayer } from "../annotations/MarginCalloutLayer";
import { StickyNoteLayer } from "../annotations/StickyNoteLayer";
import { DemoPageContent } from "../documents/DemoBookPages";
import { PdfPageView } from "../documents/PdfPageView";
import { WebSnapshotView } from "../documents/WebSnapshotView";
import {
  drawInkStroke,
  drawTextHighlight,
  renderCommittedAnnotations,
} from "../ink/strokeRenderer";
import {
  extractDomWordSpans,
  hitTestHighlight,
  matchLineAwareHighlight,
  matchPenUnderlineText,
  type TextWordSpan,
} from "../ink/UnderlineTextMatcher";
import type { ActiveTool, BoardMode, PencilMode, ThemeMode } from "../state/studioState";

interface ReadingCanvasProps {
  docSource: "demo" | "pdf" | "web";
  pdfDoc: PDFDocumentProxy | null;
  pdfPageBaseScales: Record<string, number>;
  snapshotHtml?: string;
  onResizeFrameHeight?: (frameId: string, height: number) => void;
  frames: PageFrame[];
  onMoveFrame: (frameId: string, x: number, y: number) => void;
  strokes: InkStroke[];
  highlights: TextHighlight[];
  callouts: MarginCallout[];
  stickies: StickyNote[];
  pulsingHighlightId: string | null;
  onCommitInkAndHighlight: (stroke: InkStroke | null, highlight: TextHighlight | null) => void;
  onEraseItems: (erasedStrokeIds: Set<string>, erasedHighlightIds: Set<string>) => void;
  onCreateCalloutAtHighlight: (highlight: TextHighlight) => void;
  onCreateCalloutAtPoint: (pageId: string, localX: number, localY: number) => void;
  onUpdateCallout: (id: string, patch: Partial<MarginCallout>) => void;
  onDeleteCallout: (id: string) => void;
  onCreateStickyAtWorld: (worldX: number, worldY: number) => void;
  onUpdateSticky: (id: string, patch: Partial<StickyNote>) => void;
  onDeleteSticky: (id: string) => void;
  camera: CameraState;
  onCameraChange: (next: CameraState) => void;
  activeTool: ActiveTool;
  pencilMode: PencilMode;
  strokeColor: string;
  noteInkColor: string;
  strokeSize: number;
  freehandHighlighter: boolean;
  freehandPen: boolean;
  barrelAction: "erase" | "pan";
  theme: ThemeMode;
  boardMode: BoardMode;
  onPenDetected: () => void;
  onStatusHint: (msg: string | null) => void;
}

const PALM_REJECTION_WINDOW_MS = 380;
const QUICKSHAPE_DWELL_MS = 320;
const QUICKSHAPE_STILL_PX = 5.5;
/** Shift matched text underlines slightly below descenders so letters remain crisp */
const UNDERLINE_CLEARANCE_PX = 3.5;
/** Increased translucency on text underlines so descenders stay readable */
const UNDERLINE_OPACITY = 0.56;

function makeId(prefix = "s"): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const ReadingCanvas: React.FC<ReadingCanvasProps> = ({
  docSource,
  pdfDoc,
  pdfPageBaseScales,
  snapshotHtml,
  onResizeFrameHeight,
  frames,
  onMoveFrame,
  strokes,
  highlights,
  callouts,
  stickies,
  pulsingHighlightId,
  onCommitInkAndHighlight,
  onEraseItems,
  onCreateCalloutAtHighlight,
  onCreateCalloutAtPoint,
  onUpdateCallout,
  onDeleteCallout,
  onCreateStickyAtWorld,
  onUpdateSticky,
  onDeleteSticky,
  camera,
  onCameraChange,
  activeTool,
  pencilMode,
  strokeColor,
  noteInkColor,
  strokeSize,
  freehandHighlighter,
  freehandPen,
  barrelAction,
  theme,
  boardMode,
  onPenDetected,
  onStatusHint,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wetCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const pageElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const wordSpansByPageRef = useRef<Map<string, TextWordSpan[]>>(new Map());

  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;

  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [viewportSize, setViewportSize] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));

  // Quick micro-action pill to attach a Margin Callout Note right after highlighting/underlining
  const [recentHighlight, setRecentHighlight] = useState<TextHighlight | null>(null);
  const recentHighlightTimerRef = useRef<number | null>(null);

  const flashRecentHighlight = useCallback((hl: TextHighlight) => {
    setRecentHighlight(hl);
    if (recentHighlightTimerRef.current) window.clearTimeout(recentHighlightTimerRef.current);
    recentHighlightTimerRef.current = window.setTimeout(() => {
      setRecentHighlight(null);
    }, 4800);
  }, []);

  // Quantized debounced zoom for crisp PDF canvas re-rasterization
  const [pdfRenderZoom, setPdfRenderZoom] = useState(() => Math.round(camera.scale * 4) / 4);
  useEffect(() => {
    const quantized = Math.max(0.5, Math.round(camera.scale * 4) / 4);
    const id = window.setTimeout(() => setPdfRenderZoom(quantized), 140);
    return () => window.clearTimeout(id);
  }, [camera.scale]);

  useEffect(() => {
    wordSpansByPageRef.current.clear();
  }, [docSource, pdfDoc, snapshotHtml]);

  const handlePdfWordsExtracted = useCallback((pageId: string, spans: TextWordSpan[]) => {
    wordSpansByPageRef.current.set(pageId, spans);
  }, []);

  const getWordSpansForPage = useCallback(
    (pageId: string): TextWordSpan[] => {
      const cached = wordSpansByPageRef.current.get(pageId);
      if (cached && cached.length > 0) return cached;

      if (docSource === "demo") {
        const el = pageElRefs.current.get(pageId);
        if (el) {
          const extracted = extractDomWordSpans(el, cameraRef.current.scale);
          if (extracted.length > 0) {
            wordSpansByPageRef.current.set(pageId, extracted);
            return extracted;
          }
        }
      }
      return [];
    },
    [docSource],
  );

  // Palm rejection & active pointer tracking
  const lastPenTimeRef = useRef<number>(0);
  const activePenDownRef = useRef<boolean>(false);
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    distance: number;
    midX: number;
    midY: number;
    camera: CameraState;
  } | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);

  const activeStrokeRef = useRef<{
    pointerId: number;
    pointerType: string;
    stroke: InkStroke;
    startTime: number;
    dwellTimer: number | null;
    lastDwellPoint: { x: number; y: number };
    snapped: boolean;
    snapHaloWorld: { x: number; y: number } | null;
    isArrowMode: boolean;
    isLineAwareHighlight: boolean;
    previewHighlight: TextHighlight | null;
  } | null>(null);

  const eraserRef = useRef<{
    pointerId: number;
    erasedStrokeIds: Set<string>;
    erasedHighlightIds: Set<string>;
  } | null>(null);

  const frameDragRef = useRef<{
    frameId: string;
    pointerId: number;
    startWorldX: number;
    startWorldY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const framesById = useMemo(() => new Map(frames.map((f) => [f.id, f])), [frames]);

  useEffect(() => {
    const canvas = wetCanvasRef.current;
    if (!canvas) return;
    wetCtxRef.current =
      canvas.getContext("2d", { desynchronized: true, alpha: true }) ?? canvas.getContext("2d");
  }, []);

  const renderWetLayer = useCallback(() => {
    const canvas = wetCanvasRef.current;
    if (!canvas) return;
    const active = activeStrokeRef.current;
    if (!active) {
      const ctx = wetCtxRef.current ?? canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const targetH = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = wetCtxRef.current ?? canvas.getContext("2d");
    if (!ctx) return;

    const cam = cameraRef.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.setTransform(cam.scale * dpr, 0, 0, cam.scale * dpr, cam.x * dpr, cam.y * dpr);

    const fMap = new Map(framesRef.current.map((f) => [f.id, f]));

    if (active.isLineAwareHighlight && active.previewHighlight) {
      drawTextHighlight(ctx, active.previewHighlight, fMap, theme, false);
    } else {
      drawInkStroke(ctx, active.stroke, fMap, theme);
    }

    if (active.snapHaloWorld) {
      ctx.save();
      ctx.strokeStyle =
        theme === "light" ? "rgba(214, 146, 44, 0.92)" : "rgba(242, 184, 75, 0.95)";
      ctx.lineWidth = 2.2 / cam.scale;
      ctx.beginPath();
      ctx.arc(active.snapHaloWorld.x, active.snapHaloWorld.y, 11 / cam.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, [theme]);

  useEffect(() => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    const visibleStrokes = eraserRef.current
      ? strokes.filter((s) => !eraserRef.current!.erasedStrokeIds.has(s.id))
      : strokes;
    const visibleHighlights = eraserRef.current
      ? highlights.filter((h) => !eraserRef.current!.erasedHighlightIds.has(h.id))
      : highlights;

    renderCommittedAnnotations(
      canvas,
      visibleStrokes,
      visibleHighlights,
      frames,
      camera,
      theme,
      pulsingHighlightId,
    );
  }, [strokes, highlights, frames, camera, theme, pulsingHighlightId]);

  useEffect(() => {
    const onResize = () => {
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });
      if (committedCanvasRef.current) {
        renderCommittedAnnotations(
          committedCanvasRef.current,
          strokesRef.current,
          highlightsRef.current,
          framesRef.current,
          cameraRef.current,
          theme,
          pulsingHighlightId,
        );
      }
      renderWetLayer();
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [pulsingHighlightId, renderWetLayer, theme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === "Space" &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cam = cameraRef.current;

      if (e.ctrlKey || e.metaKey) {
        const zoomFactor = Math.exp(-e.deltaY * 0.0022);
        const next = zoomCameraAtScreenPoint(
          cam,
          cam.scale * zoomFactor,
          e.clientX - rect.left,
          e.clientY - rect.top,
        );
        onCameraChange(next);
      } else {
        const dx = e.shiftKey ? -e.deltaY : -e.deltaX;
        const dy = e.shiftKey ? 0 : -e.deltaY;
        onCameraChange({ ...cam, x: cam.x + dx, y: cam.y + dy });
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [onCameraChange]);

  const clearDwellTimer = () => {
    const active = activeStrokeRef.current;
    if (active?.dwellTimer !== null && active?.dwellTimer !== undefined) {
      window.clearTimeout(active.dwellTimer);
      active.dwellTimer = null;
    }
  };

  const scheduleQuickShapeCheck = useCallback(() => {
    const active = activeStrokeRef.current;
    if (!active || active.snapped || active.isLineAwareHighlight) return;
    if (freehandPen && !active.isArrowMode) return;

    clearDwellTimer();
    active.dwellTimer = window.setTimeout(() => {
      const current = activeStrokeRef.current;
      if (!current || current.snapped) return;

      const shape = recognizeQuickShape(current.stroke.points, {
        forceArrow: current.isArrowMode,
      });
      if (!shape) return;

      current.snapped = true;
      current.stroke.snappedShape = shape;

      // Gently nudge snapped text underlines below descenders & increase transparency
      if (!current.isArrowMode && current.stroke.space === "page" && current.stroke.pageId) {
        const words = getWordSpansForPage(current.stroke.pageId);
        const match = matchPenUnderlineText(current.stroke, words);
        if (match && match.rects.length > 0) {
          const lineBottom = Math.max(...match.rects.map((r) => r.y + r.height));
          const targetY = lineBottom + UNDERLINE_CLEARANCE_PX;
          const avgY = (shape.y1 + shape.y2) / 2;
          if (avgY < targetY) {
            const deltaY = Math.min(8, targetY - avgY);
            current.stroke.snappedShape = {
              ...shape,
              y1: shape.y1 + deltaY,
              y2: shape.y2 + deltaY,
            };
          }
          current.stroke.opacity = UNDERLINE_OPACITY;
        }
      }

      const finalShape = current.stroke.snappedShape!;
      let haloWorld = { x: finalShape.x2, y: finalShape.y2 };
      if (current.stroke.space === "page" && current.stroke.pageId) {
        const frame = framesRef.current.find((f) => f.id === current.stroke.pageId);
        if (frame) {
          haloWorld = pageLocalToWorld(finalShape.x2, finalShape.y2, frame);
        }
      }
      current.snapHaloWorld = haloWorld;
      onStatusHint(
        finalShape.kind === "arrow"
          ? "QuickShape: Arrow snapped — drag to aim"
          : "QuickShape: Straight underline snapped",
      );
      renderWetLayer();
    }, QUICKSHAPE_DWELL_MS);
  }, [freehandPen, getWordSpansForPage, onStatusHint, renderWetLayer]);

  const sweepEraseAt = useCallback(
    (wx: number, wy: number) => {
      const eraser = eraserRef.current;
      if (!eraser) return;
      const radius = 14 / cameraRef.current.scale;
      let changed = false;

      for (const stroke of strokesRef.current) {
        if (eraser.erasedStrokeIds.has(stroke.id)) continue;
        if (hitTestStroke(wx, wy, stroke, framesById, radius)) {
          eraser.erasedStrokeIds.add(stroke.id);
          changed = true;
          for (const hl of highlightsRef.current) {
            if (hl.linkedStrokeIds.includes(stroke.id)) {
              eraser.erasedHighlightIds.add(hl.id);
            }
          }
        }
      }

      for (const hl of highlightsRef.current) {
        if (eraser.erasedHighlightIds.has(hl.id)) continue;
        if (hl.source !== "mouse-highlight" && hl.linkedStrokeIds.length > 0) continue;
        const frame = framesById.get(hl.pageId);
        if (!frame) continue;
        if (hitTestHighlight(wx, wy, hl, frame.x, frame.y, radius * 0.7)) {
          eraser.erasedHighlightIds.add(hl.id);
          changed = true;
        }
      }

      if (changed && committedCanvasRef.current) {
        const remainingStrokes = strokesRef.current.filter(
          (s) => !eraser.erasedStrokeIds.has(s.id),
        );
        const remainingHighlights = highlightsRef.current.filter(
          (h) => !eraser.erasedHighlightIds.has(h.id),
        );
        renderCommittedAnnotations(
          committedCanvasRef.current,
          remainingStrokes,
          remainingHighlights,
          framesRef.current,
          cameraRef.current,
          theme,
          pulsingHighlightId,
        );
      }
    },
    [framesById, pulsingHighlightId, theme],
  );

  const toLocalInkPoint = (
    e: PointerEvent,
    rect: DOMRect,
    stroke: InkStroke,
    startTime: number,
  ): InkPoint => {
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy, cameraRef.current);

    let x = world.x;
    let y = world.y;
    if (stroke.space === "page" && stroke.pageId) {
      const frame = framesRef.current.find((f) => f.id === stroke.pageId);
      if (frame) {
        const local = worldToPageLocal(world.x, world.y, frame);
        x = local.x;
        y = local.y;
      }
    }

    const pressure =
      e.pointerType === "pen"
        ? Math.max(0.08, Math.min(1, e.pressure > 0 ? e.pressure : 0.5))
        : 0.55;

    return {
      x,
      y,
      pressure,
      tiltX: e.pointerType === "pen" ? e.tiltX || 0 : 0,
      tiltY: e.pointerType === "pen" ? e.tiltY || 0 : 0,
      t: Math.max(0, performance.now() - startTime),
    };
  };

  const updateLineAwareHighlightPreview = (
    active: NonNullable<typeof activeStrokeRef.current>,
  ) => {
    if (!active.isLineAwareHighlight || !active.stroke.pageId) return;
    const words = getWordSpansForPage(active.stroke.pageId);
    const match = matchLineAwareHighlight(active.stroke.points, words);
    if (!match) {
      active.previewHighlight = null;
      return;
    }
    active.previewHighlight = {
      id: makeId("hl"),
      pageId: active.stroke.pageId,
      rects: match.rects,
      exactText: match.exactText,
      contextBefore: match.contextBefore,
      contextAfter: match.contextAfter,
      source: "mouse-highlight",
      linkedStrokeIds: [],
      color: active.stroke.color,
      createdAt: new Date().toISOString(),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el) return;
    if (
      (e.target as HTMLElement).closest(
        ".paper-drag-bar, .margin-callout-card, .sticky-note-card, .sticky-folded-tab, .quick-callout-pill",
      )
    ) {
      return;
    }

    const now = performance.now();
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // 1. TOUCH POINTERS -> Strictly Pan & Pinch-Zoom (with Palm Rejection)
    if (e.pointerType === "touch") {
      if (activePenDownRef.current || now - lastPenTimeRef.current < PALM_REJECTION_WINDOW_MS) {
        return;
      }
      el.setPointerCapture(e.pointerId);
      activeTouchesRef.current.set(e.pointerId, { x: sx, y: sy });

      if (activeTouchesRef.current.size === 1) {
        panDragRef.current = { pointerId: e.pointerId, lastX: sx, lastY: sy };
        setIsPanning(true);
      } else if (activeTouchesRef.current.size === 2) {
        panDragRef.current = null;
        const pts = Array.from(activeTouchesRef.current.values());
        const p1 = pts[0]!;
        const p2 = pts[1]!;
        pinchStartRef.current = {
          distance: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
          midX: (p1.x + p2.x) / 2,
          midY: (p1.y + p2.y) / 2,
          camera: { ...cameraRef.current },
        };
      }
      return;
    }

    // 2. PEN POINTERS -> First-class ink or barrel/tail eraser
    if (e.pointerType === "pen") {
      onPenDetected();
      lastPenTimeRef.current = now;
      activePenDownRef.current = true;
      activeTouchesRef.current.clear();
      pinchStartRef.current = null;
      panDragRef.current = null;

      const tailEraser = (e.buttons & 32) !== 0;
      const barrelPressed = (e.buttons & 2) !== 0;

      if (tailEraser || (barrelPressed && barrelAction === "erase") || activeTool === "eraser") {
        el.setPointerCapture(e.pointerId);
        eraserRef.current = {
          pointerId: e.pointerId,
          erasedStrokeIds: new Set(),
          erasedHighlightIds: new Set(),
        };
        const world = screenToWorld(sx, sy, cameraRef.current);
        sweepEraseAt(world.x, world.y);
        onStatusHint(tailEraser || barrelPressed ? "HP Pen Eraser active" : "Eraser active");
        return;
      }

      if (barrelPressed && barrelAction === "pan") {
        el.setPointerCapture(e.pointerId);
        panDragRef.current = { pointerId: e.pointerId, lastX: sx, lastY: sy };
        setIsPanning(true);
        return;
      }
    }

    // 3. MOUSE PAN / ERASER / NATIVE TEXT SELECTION
    if (e.pointerType === "mouse") {
      if (e.button === 1 || spacePressed || activeTool === "hand") {
        el.setPointerCapture(e.pointerId);
        panDragRef.current = { pointerId: e.pointerId, lastX: sx, lastY: sy };
        setIsPanning(true);
        return;
      }
      if (e.button !== 0) return;
      if (activeTool === "select") {
        // Let mouse select and copy text natively inside Demo pages, PDFs, and Clipped Webpages
        return;
      }
      if (activeTool === "eraser") {
        el.setPointerCapture(e.pointerId);
        eraserRef.current = {
          pointerId: e.pointerId,
          erasedStrokeIds: new Set(),
          erasedHighlightIds: new Set(),
        };
        const world = screenToWorld(sx, sy, cameraRef.current);
        sweepEraseAt(world.x, world.y);
        return;
      }
    }

    const world = screenToWorld(sx, sy, cameraRef.current);

    // 4. STICKY NOTE TOOL -> Drop a tactile foldable sticky anywhere on text or margins
    if (activeTool === "sticky") {
      onCreateStickyAtWorld(world.x, world.y);
      return;
    }

    // 5. MARGIN CALLOUT TOOL -> Anchor to highlight under click, or exact line on page
    if (activeTool === "callout") {
      const hitPage = findPageAtWorldPoint(world.x, world.y, framesRef.current, 16);
      if (!hitPage) {
        onStatusHint("Click any line or highlight on a page to attach a Margin Note");
        window.setTimeout(() => onStatusHint(null), 2200);
        return;
      }
      const existingHl = highlightsRef.current.find(
        (h) =>
          h.pageId === hitPage.id &&
          hitTestHighlight(world.x, world.y, h, hitPage.x, hitPage.y, 12),
      );
      if (existingHl) {
        onCreateCalloutAtHighlight(existingHl);
      } else {
        const local = worldToPageLocal(world.x, world.y, hitPage);
        onCreateCalloutAtPoint(hitPage.id, local.x, local.y);
      }
      return;
    }

    // 6. START INK / HIGHLIGHT / ARROW STROKE
    el.setPointerCapture(e.pointerId);
    const hitPage = findPageAtWorldPoint(world.x, world.y, framesRef.current, 16);

    const isArrowMode = activeTool === "arrow";
    const inkTool: InkToolKind =
      activeTool === "highlighter"
        ? "highlighter"
        : pencilMode === "thin"
          ? "fine-pen"
          : "pencil";

    const isLineAwareHighlight =
      inkTool === "highlighter" && !freehandHighlighter && Boolean(hitPage);

    const newStroke: InkStroke = {
      id: makeId("s"),
      space: hitPage ? "page" : "world",
      pageId: hitPage?.id,
      tool: inkTool,
      color: strokeColor,
      size: strokeSize,
      opacity:
        inkTool === "highlighter"
          ? 0.36
          : isArrowMode
            ? 0.92
            : inkTool === "pencil"
              ? 0.72
              : 0.76,
      points: [],
      createdAt: new Date().toISOString(),
    };

    const firstPoint = toLocalInkPoint(e.nativeEvent, rect, newStroke, now);
    newStroke.points.push(firstPoint);

    if (isArrowMode) {
      newStroke.snappedShape = {
        kind: "arrow",
        x1: firstPoint.x,
        y1: firstPoint.y,
        x2: firstPoint.x,
        y2: firstPoint.y,
      };
    }

    const active = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      stroke: newStroke,
      startTime: now,
      dwellTimer: null,
      lastDwellPoint: { x: sx, y: sy },
      snapped: isArrowMode,
      snapHaloWorld: null,
      isArrowMode,
      isLineAwareHighlight,
      previewHighlight: null as TextHighlight | null,
    };

    activeStrokeRef.current = active;
    if (isLineAwareHighlight) {
      updateLineAwareHighlightPreview(active);
    }
    renderWetLayer();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el) return;

    if (e.pointerType === "pen") {
      lastPenTimeRef.current = performance.now();
    }

    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (e.pointerType === "touch" && activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, { x: sx, y: sy });

      if (activeTouchesRef.current.size === 2 && pinchStartRef.current) {
        const pts = Array.from(activeTouchesRef.current.values());
        const p1 = pts[0]!;
        const p2 = pts[1]!;
        const currentDist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;

        const { distance: startDist, midX: startMidX, midY: startMidY, camera: startCam } =
          pinchStartRef.current;
        const nextScale = clampZoom(startCam.scale * (currentDist / startDist));
        const worldFocus = screenToWorld(startMidX, startMidY, startCam);
        onCameraChange({
          x: midX - worldFocus.x * nextScale,
          y: midY - worldFocus.y * nextScale,
          scale: nextScale,
        });
        return;
      }
    }

    if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
      const dx = sx - panDragRef.current.lastX;
      const dy = sy - panDragRef.current.lastY;
      panDragRef.current.lastX = sx;
      panDragRef.current.lastY = sy;
      const cam = cameraRef.current;
      onCameraChange({ ...cam, x: cam.x + dx, y: cam.y + dy });
      return;
    }

    if (eraserRef.current && eraserRef.current.pointerId === e.pointerId) {
      const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
      for (const ce of coalesced) {
        const w = screenToWorld(ce.clientX - rect.left, ce.clientY - rect.top, cameraRef.current);
        sweepEraseAt(w.x, w.y);
      }
      return;
    }

    const active = activeStrokeRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ce of coalesced) {
      const pt = toLocalInkPoint(ce, rect, active.stroke, active.startTime);

      if (active.snapped && active.stroke.snappedShape) {
        let x2 = pt.x;
        let y2 = pt.y;
        const { x1, y1 } = active.stroke.snappedShape;
        const angleDeg = Math.abs((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI);
        const snapDeg = active.isArrowMode ? 3.5 : 5.5;
        if (angleDeg <= snapDeg || Math.abs(180 - angleDeg) <= snapDeg) {
          y2 = y1;
        } else if (Math.abs(90 - angleDeg) <= snapDeg) {
          x2 = x1;
        }

        active.stroke.snappedShape = {
          ...active.stroke.snappedShape,
          x2,
          y2,
        };
        if (active.snapHaloWorld) {
          let haloWorld = { x: x2, y: y2 };
          if (active.stroke.space === "page" && active.stroke.pageId) {
            const frame = framesRef.current.find((f) => f.id === active.stroke.pageId);
            if (frame) haloWorld = pageLocalToWorld(x2, y2, frame);
          }
          active.snapHaloWorld = haloWorld;
        }
      } else {
        const prev = active.stroke.points[active.stroke.points.length - 1];
        if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.75) {
          active.stroke.points.push(pt);
        }
      }
    }

    if (active.isLineAwareHighlight) {
      updateLineAwareHighlightPreview(active);
    } else if (!active.snapped) {
      const movedScreen = Math.hypot(sx - active.lastDwellPoint.x, sy - active.lastDwellPoint.y);
      if (movedScreen > QUICKSHAPE_STILL_PX) {
        active.lastDwellPoint = { x: sx, y: sy };
        scheduleQuickShapeCheck();
      }
    }

    renderWetLayer();
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (el && el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }

    if (e.pointerType === "pen") {
      activePenDownRef.current = false;
      lastPenTimeRef.current = performance.now();
    }

    if (e.pointerType === "touch") {
      activeTouchesRef.current.delete(e.pointerId);
      if (activeTouchesRef.current.size < 2) {
        pinchStartRef.current = null;
      }
    }

    if (panDragRef.current?.pointerId === e.pointerId) {
      panDragRef.current = null;
      setIsPanning(false);
    }

    if (eraserRef.current?.pointerId === e.pointerId) {
      const { erasedStrokeIds, erasedHighlightIds } = eraserRef.current;
      eraserRef.current = null;
      onStatusHint(null);
      if (erasedStrokeIds.size > 0 || erasedHighlightIds.size > 0) {
        onEraseItems(erasedStrokeIds, erasedHighlightIds);
      }
    }

    const active = activeStrokeRef.current;
    if (active && active.pointerId === e.pointerId) {
      clearDwellTimer();
      activeStrokeRef.current = null;
      onStatusHint(null);

      if (active.isLineAwareHighlight) {
        if (active.previewHighlight) {
          onCommitInkAndHighlight(null, active.previewHighlight);
          flashRecentHighlight(active.previewHighlight);
        } else if (active.stroke.points.length > 3) {
          onCommitInkAndHighlight(active.stroke, null);
        }
        renderWetLayer();
        return;
      }

      const shape = active.stroke.snappedShape;
      const validArrow = !shape || Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) >= 12;
      const isTinyTapDot =
        active.stroke.tool === "highlighter" && !shape && active.stroke.points.length < 3;

      if (validArrow && !isTinyTapDot && active.stroke.points.length > 0) {
        let capturedHighlight: TextHighlight | null = null;
        let finalStroke = active.stroke;

        // Match underlines against page text, increase transparency & shift slightly beneath descenders
        if (
          !active.isArrowMode &&
          finalStroke.space === "page" &&
          finalStroke.pageId &&
          finalStroke.tool !== "highlighter"
        ) {
          const matchedPageId = finalStroke.pageId;
          const words = getWordSpansForPage(matchedPageId);
          const match = matchPenUnderlineText(finalStroke, words);
          if (match) {
            const lineBottom = Math.max(...match.rects.map((r) => r.y + r.height));
            const targetY = lineBottom + UNDERLINE_CLEARANCE_PX;

            let avgY = 0;
            if (finalStroke.snappedShape) {
              avgY = (finalStroke.snappedShape.y1 + finalStroke.snappedShape.y2) / 2;
            } else {
              avgY =
                finalStroke.points.reduce((acc, p) => acc + p.y, 0) /
                Math.max(1, finalStroke.points.length);
            }

            const deltaY = avgY < targetY ? Math.min(8, targetY - avgY) : 0;
            finalStroke = {
              ...finalStroke,
              opacity: UNDERLINE_OPACITY,
              points:
                deltaY > 0
                  ? finalStroke.points.map((p) => ({ ...p, y: p.y + deltaY }))
                  : finalStroke.points,
              snappedShape:
                finalStroke.snappedShape && deltaY > 0
                  ? {
                      ...finalStroke.snappedShape,
                      y1: finalStroke.snappedShape.y1 + deltaY,
                      y2: finalStroke.snappedShape.y2 + deltaY,
                    }
                  : finalStroke.snappedShape,
            };

            capturedHighlight = {
              id: makeId("hl"),
              pageId: matchedPageId,
              rects: match.rects,
              exactText: match.exactText,
              contextBefore: match.contextBefore,
              contextAfter: match.contextAfter,
              source: "pen-underline",
              linkedStrokeIds: [finalStroke.id],
              color: finalStroke.color,
              createdAt: new Date().toISOString(),
            };
          }
        }

        onCommitInkAndHighlight(finalStroke, capturedHighlight);
        if (capturedHighlight) {
          flashRecentHighlight(capturedHighlight);
        }
      }
      renderWetLayer();
    }
  };

  // Freeform Board Page Dragging
  const handlePageDragStart = (frame: PageFrame, e: React.PointerEvent<HTMLDivElement>) => {
    if (boardMode !== "freeform") return;
    e.stopPropagation();
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cameraRef.current);
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    frameDragRef.current = {
      frameId: frame.id,
      pointerId: e.pointerId,
      startWorldX: world.x,
      startWorldY: world.y,
      origX: frame.x,
      origY: frame.y,
    };
  };

  const handlePageDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = frameDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cameraRef.current);
    onMoveFrame(
      drag.frameId,
      drag.origX + (world.x - drag.startWorldX),
      drag.origY + (world.y - drag.startWorldY),
    );
  };

  const handlePageDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (frameDragRef.current?.pointerId === e.pointerId) {
      e.stopPropagation();
      frameDragRef.current = null;
    }
  };

  const gridStep = Math.max(14, 28 * camera.scale);
  const deskGridStyle: React.CSSProperties = {
    backgroundImage: `radial-gradient(circle, var(--desk-dot) 1.15px, transparent 1.15px)`,
    backgroundSize: `${gridStep}px ${gridStep}px`,
    backgroundPosition: `${camera.x % gridStep}px ${camera.y % gridStep}px`,
  };

  const isSelectMode = activeTool === "select" && !spacePressed;

  const cursorMode = isPanning
    ? "grabbing"
    : spacePressed || activeTool === "hand"
      ? "grab"
      : activeTool === "select"
        ? "select"
        : activeTool === "eraser"
          ? "eraser"
          : activeTool === "callout" || activeTool === "sticky"
            ? "place"
            : "draw";

  const isFrameVisible = (frame: PageFrame): boolean => {
    const top = frame.y * camera.scale + camera.y;
    const bottom = (frame.y + frame.height) * camera.scale + camera.y;
    const left = frame.x * camera.scale + camera.x;
    const right = (frame.x + frame.width) * camera.scale + camera.x;
    const padY = viewportSize.h * 1.1;
    const padX = viewportSize.w * 0.5;
    return (
      bottom >= -padY &&
      top <= viewportSize.h + padY &&
      right >= -padX &&
      left <= viewportSize.w + padX
    );
  };

  // Position of the subtle "+ Margin Note" quick-attach pill beside a freshly marked line
  const quickPillPos = useMemo(() => {
    if (!recentHighlight || recentHighlight.rects.length === 0) return null;
    const frame = framesById.get(recentHighlight.pageId);
    if (!frame) return null;
    const first = recentHighlight.rects[0]!;
    const last = recentHighlight.rects[recentHighlight.rects.length - 1]!;
    const worldX = frame.x + last.x + last.width + 10;
    const worldY = frame.y + first.y - 6;
    return {
      left: worldX * camera.scale + camera.x,
      top: worldY * camera.scale + camera.y,
    };
  }, [camera.scale, camera.x, camera.y, framesById, recentHighlight]);

  return (
    <div
      ref={viewportRef}
      className="canvas-viewport"
      data-cursor={cursorMode}
      style={deskGridStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Screen-space positioned PageFrames — crisp native text & PDF rendering at 250%–500% zoom */}
      <div className="canvas-world">
        {frames.map((frame) => {
          const screenLeft = frame.x * camera.scale + camera.x;
          const screenTop = frame.y * camera.scale + camera.y;
          const screenWidth = frame.width * camera.scale;
          const screenHeight = frame.height * camera.scale;
          const visible = isFrameVisible(frame);

          return (
            <div
              key={frame.id}
              ref={(node) => {
                if (node) pageElRefs.current.set(frame.id, node);
                else pageElRefs.current.delete(frame.id);
              }}
              className={`paper-frame ${boardMode === "freeform" ? "paper-frame--freeform" : ""} ${isSelectMode ? "paper-frame--selectable" : ""}`}
              style={{
                left: screenLeft,
                top: screenTop,
                width: screenWidth,
                height: screenHeight,
              }}
            >
              {boardMode === "freeform" && (
                <div
                  className="paper-drag-bar"
                  title="Drag to reposition page on your 2D desk"
                  onPointerDown={(e) => handlePageDragStart(frame, e)}
                  onPointerMove={handlePageDragMove}
                  onPointerUp={handlePageDragEnd}
                  onPointerCancel={handlePageDragEnd}
                >
                  <GripHorizontal size={14} />
                  <span>Page {frame.index + 1} · Drag to arrange</span>
                </div>
              )}

              {docSource === "pdf" && pdfDoc ? (
                <PdfPageView
                  pdf={pdfDoc}
                  pageNumber={frame.index + 1}
                  pageId={frame.id}
                  baseScale={pdfPageBaseScales[frame.id] ?? 1.25}
                  frameWidth={frame.width}
                  frameHeight={frame.height}
                  zoomScale={camera.scale}
                  renderZoom={pdfRenderZoom}
                  isVisible={visible}
                  selectable={isSelectMode}
                  onWordSpansExtracted={handlePdfWordsExtracted}
                />
              ) : docSource === "web" && snapshotHtml ? (
                <WebSnapshotView
                  pageId={frame.id}
                  html={snapshotHtml}
                  frozenWidth={frame.width}
                  frameHeight={frame.height}
                  zoomScale={camera.scale}
                  selectable={isSelectMode}
                  onMeasuredHeight={(pid, h) => onResizeFrameHeight?.(pid, h)}
                  onWordSpansExtracted={handlePdfWordsExtracted}
                />
              ) : (
                <div
                  style={{
                    width: frame.width,
                    height: frame.height,
                    zoom: camera.scale,
                    userSelect: isSelectMode ? "text" : "none",
                  }}
                >
                  <DemoPageContent pageIndex={frame.index} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Committed High-DPI Ink & Word-Height Highlight Canvas */}
      <canvas ref={committedCanvasRef} className="ink-layer ink-layer--committed" />

      {/* Low-Latency Active Wet Ink Canvas (desynchronized: true) */}
      <canvas ref={wetCanvasRef} className="ink-layer ink-layer--wet" />

      {/* Pass 3: Collision-Free Margin Callout Notes + Live Elastic Bézier Arrows */}
      <MarginCalloutLayer
        callouts={callouts}
        highlights={highlights}
        frames={frames}
        camera={camera}
        theme={theme}
        inkColor={noteInkColor}
        onUpdateCallout={onUpdateCallout}
        onDeleteCallout={onDeleteCallout}
      />

      {/* Pass 3: Tactile Foldable Sticky Notes */}
      <StickyNoteLayer
        stickies={stickies}
        frames={frames}
        camera={camera}
        theme={theme}
        inkColor={noteInkColor}
        onUpdateSticky={onUpdateSticky}
        onDeleteSticky={onDeleteSticky}
      />

      {/* Quick one-tap "+ Margin Note" pill right beside a freshly highlighted/underlined line */}
      {recentHighlight && quickPillPos && (
        <button
          type="button"
          className="quick-callout-pill"
          style={{ left: quickPillPos.left, top: quickPillPos.top }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            onCreateCalloutAtHighlight(recentHighlight);
            setRecentHighlight(null);
          }}
        >
          <MessageSquarePlus size={13} />
          <span>Add Margin Note</span>
        </button>
      )}
    </div>
  );
};
