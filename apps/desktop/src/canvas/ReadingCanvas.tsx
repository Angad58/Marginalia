import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GripHorizontal, StickyNote as StickyIcon, Trash2 } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  clampZoom,
  eraseStrokePartial,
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
  type PageFrame,
  type Rect,
  type StickyNote,
  type TextBoxNote,
  type TextHighlight,
} from "@marginalia/shared";
import { StickyNoteLayer } from "../annotations/StickyNoteLayer";
import { TextBoxLayer } from "../annotations/TextBoxLayer";
import { DemoPageContent } from "../documents/DemoBookPages";
import { PdfPageView } from "../documents/PdfPageView";
import { WebSnapshotView } from "../documents/WebSnapshotView";
import {
  INK_OVERSCAN_PX,
  appendCommittedAnnotation,
  computeInkLayerGpuTransform,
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
import { computeVelocityTilt, ScrollSettleGate } from "../motion/motionEngine";
import type { ActiveTool, BoardMode, EraserMode, PencilMode, ThemeMode } from "../state/studioState";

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
  stickies: StickyNote[];
  textBoxes: TextBoxNote[];
  focusedTextBoxId: string | null;
  onFocusTextBox: (id: string | null) => void;
  linkingStickyId: string | null;
  pulsingHighlightId: string | null;
  onCommitInkAndHighlight: (stroke: InkStroke | null, highlight: TextHighlight | null) => void;
  onEraseItems: (erasedStrokeIds: Set<string>, erasedHighlightIds: Set<string>) => void;
  onReplaceAnnotations: (strokes: InkStroke[], highlights: TextHighlight[]) => void;
  onCreateStickyForHighlight: (highlight: TextHighlight) => void;
  onCreateStickyForPoint: (pageId: string, anchorRect: Rect) => void;
  onCreateStickyAtWorld: (worldX: number, worldY: number) => void;
  onCreateTextBoxAtWorld: (worldX: number, worldY: number) => void;
  onUpdateTextBox: (id: string, patch: Partial<TextBoxNote>) => void;
  onDeleteTextBox: (id: string) => void;
  onToggleLinkMode: (stickyId: string) => void;
  onLinkLineToSticky: (
    stickyId: string,
    pageId: string,
    localX: number,
    localY: number,
    highlightId?: string,
    autoHighlight?: TextHighlight,
  ) => void;
  onUpdateSticky: (id: string, patch: Partial<StickyNote>) => void;
  onDeleteSticky: (id: string) => void;
  camera: CameraState;
  onCameraChange: (next: CameraState) => void;
  activeTool: ActiveTool;
  pencilMode: PencilMode;
  eraserMode: EraserMode;
  eraserSize: number;
  strokeColor: string;
  noteInkColor: string;
  strokeSize: number;
  freehandHighlighter: boolean;
  freehandPen: boolean;
  barrelAction: "erase" | "pan";
  pencilOnly: boolean;
  dismissNoteSignal: number;
  theme: ThemeMode;
  boardMode: BoardMode;
  onPenDetected: () => void;
  onStatusHint: (msg: string | null) => void;
  wordSpansMapRef?: React.MutableRefObject<Map<string, TextWordSpan[]>>;
  iframeRefsMapRef?: React.MutableRefObject<Map<string, HTMLIFrameElement>>;
  onUpdateFrameText?: (frameId: string, patch: { textTitle?: string; textBody?: string }) => void;
}

const PALM_REJECTION_WINDOW_MS = 380;
const QUICKSHAPE_DWELL_MS = 320;
const QUICKSHAPE_STILL_PX = 5.5;
/** Subtle clearance right below word box so underline doesn't cut letters OR float far away */
const UNDERLINE_CLEARANCE_PX = 0.5;
/** Increased translucency on text underlines so descenders stay readable */
const UNDERLINE_OPACITY = 0.56;

function makeId(prefix = "s"): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function getStrokeWorldBounds(
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
): Rect | null {
  const frame = stroke.space === "page" && stroke.pageId ? framesById.get(stroke.pageId) : null;
  const ox = frame?.x ?? 0;
  const oy = frame?.y ?? 0;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (stroke.snappedShape) {
    const s = stroke.snappedShape;
    minX = Math.min(s.x1, s.x2) + ox;
    maxX = Math.max(s.x1, s.x2) + ox;
    minY = Math.min(s.y1, s.y2) + oy;
    maxY = Math.max(s.y1, s.y2) + oy;
  } else if (stroke.points.length > 0) {
    for (const pt of stroke.points) {
      const wx = pt.x + ox;
      const wy = pt.y + oy;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }
  } else {
    return null;
  }

  const pad = Math.max(6, stroke.size * 1.6);
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(16, maxX - minX + pad * 2),
    height: Math.max(14, maxY - minY + pad * 2),
  };
}

export const ReadingCanvas: React.FC<ReadingCanvasProps> = React.memo(({
  docSource,
  pdfDoc,
  pdfPageBaseScales,
  snapshotHtml,
  onResizeFrameHeight,
  frames,
  onMoveFrame,
  strokes,
  highlights,
  stickies,
  textBoxes,
  focusedTextBoxId,
  onFocusTextBox,
  linkingStickyId,
  pulsingHighlightId,
  onCommitInkAndHighlight,
  onEraseItems,
  onReplaceAnnotations,
  onCreateStickyForHighlight,
  onCreateStickyForPoint,
  onCreateStickyAtWorld,
  onCreateTextBoxAtWorld,
  onUpdateTextBox,
  onDeleteTextBox,
  onToggleLinkMode,
  onLinkLineToSticky,
  onUpdateSticky,
  onDeleteSticky,
  camera,
  onCameraChange,
  activeTool,
  pencilMode,
  eraserMode,
  eraserSize,
  strokeColor,
  noteInkColor,
  strokeSize,
  freehandHighlighter,
  freehandPen,
  barrelAction,
  pencilOnly,
  dismissNoteSignal,
  theme,
  boardMode,
  onPenDetected,
  onStatusHint,
  wordSpansMapRef,
  iframeRefsMapRef,
  onUpdateFrameText,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const worldLayerRef = useRef<HTMLDivElement | null>(null);
  const stickyWorldLayerRef = useRef<HTMLDivElement | null>(null);
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wetCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const pageElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const wordSpansByPageRef = useRef<Map<string, TextWordSpan[]>>(new Map());

  const cameraRef = useRef(camera);
  const committedSnapshotCamRef = useRef<CameraState | null>(null);
  const committedMetaRef = useRef<{
    strokeCount: number;
    highlightCount: number;
    frames: PageFrame[];
    theme: ThemeMode;
    pulsingHighlightId: string | null;
  } | null>(null);
  const lastAppendedRef = useRef<{ strokeId?: string; highlightId?: string } | null>(null);
  const inkRerasterTimerRef = useRef<number | null>(null);
  const cameraCommitTimerRef = useRef<number | null>(null);
  const lastCameraCommitAtRef = useRef<number>(0);
  const lastPushedCameraRef = useRef<CameraState | null>(null);
  const wetRafRef = useRef<number | null>(null);

  const framesRef = useRef(frames);
  framesRef.current = frames;
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const pulsingHighlightIdRef = useRef(pulsingHighlightId);
  pulsingHighlightIdRef.current = pulsingHighlightId;
  const onResizeFrameHeightRef = useRef(onResizeFrameHeight);
  onResizeFrameHeightRef.current = onResizeFrameHeight;
  const onCameraChangeRef = useRef(onCameraChange);
  onCameraChangeRef.current = onCameraChange;

  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isScrollingFast, setIsScrollingFast] = useState(false);
  const [draggingFrameTilt, setDraggingFrameTilt] = useState<{ frameId: string; deg: number } | null>(null);
  const lastCamPosRef = useRef<{ x: number; y: number; t: number }>({
    x: camera.x,
    y: camera.y,
    t: performance.now(),
  });
  const scrollGateRef = useRef<ScrollSettleGate | null>(null);
  if (!scrollGateRef.current) scrollGateRef.current = new ScrollSettleGate();
  const [viewportSize, setViewportSize] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));

  // Cleanup timers and animation frames on unmount
  useEffect(() => {
    return () => {
      scrollGateRef.current?.dispose();
      if (inkRerasterTimerRef.current !== null) window.clearTimeout(inkRerasterTimerRef.current);
      if (cameraCommitTimerRef.current !== null) window.clearTimeout(cameraCommitTimerRef.current);
      if (wetRafRef.current !== null) window.cancelAnimationFrame(wetRafRef.current);
    };
  }, []);

  // Reliable "Add a note" pill target — works for text-matched highlights, underlines, AND freehand marks!
  const [recentNoteTarget, setRecentNoteTarget] = useState<{
    pageId: string;
    anchorRect: Rect;
    highlight?: TextHighlight;
  } | null>(null);
  const recentTargetTimerRef = useRef<number | null>(null);

  const flashNoteTarget = useCallback(
    (target: { pageId: string; anchorRect: Rect; highlight?: TextHighlight }) => {
      setRecentNoteTarget(target);
      if (recentTargetTimerRef.current) window.clearTimeout(recentTargetTimerRef.current);
      recentTargetTimerRef.current = window.setTimeout(() => {
        setRecentNoteTarget(null);
      }, 8500);
    },
    [],
  );

  // Immediately hide "Add a note" pill on Undo, Redo, Clear, or Document Switch
  useEffect(() => {
    setRecentNoteTarget(null);
    if (recentTargetTimerRef.current) {
      window.clearTimeout(recentTargetTimerRef.current);
      recentTargetTimerRef.current = null;
    }
  }, [dismissNoteSignal]);

  // Also hide "Add a note" pill automatically if its backing highlight was undone or deleted
  useEffect(() => {
    if (!recentNoteTarget?.highlight) return;
    const exists = highlights.some((h) => h.id === recentNoteTarget.highlight!.id);
    if (!exists) {
      setRecentNoteTarget(null);
    }
  }, [highlights, recentNoteTarget]);

  // Live hover target highlight during Sticky Note Link Mode
  const [hoverLinkTarget, setHoverLinkTarget] = useState<{
    pageId: string;
    rects: Rect[];
    highlightId?: string;
    exactText?: string;
    contextBefore?: string;
    contextAfter?: string;
  } | null>(null);

  // Canvas annotation selection (Select tool V -> click marks/strokes/arrows -> Delete or Add a note)
  const [selectedStrokeIds, setSelectedStrokeIds] = useState<string[]>([]);
  const [selectedHighlightIds, setSelectedHighlightIds] = useState<string[]>([]);

  useEffect(() => {
    if (!linkingStickyId) {
      setHoverLinkTarget(null);
    }
  }, [linkingStickyId]);

  useEffect(() => {
    if (activeTool !== "select" || linkingStickyId) {
      setSelectedStrokeIds([]);
      setSelectedHighlightIds([]);
    }
  }, [activeTool, linkingStickyId]);

  // Keep selection pruned if strokes/highlights are deleted or undone externally
  useEffect(() => {
    setSelectedStrokeIds((prev) => {
      if (prev.length === 0) return prev;
      const valid = new Set(strokes.map((s) => s.id));
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [strokes]);

  useEffect(() => {
    setSelectedHighlightIds((prev) => {
      if (prev.length === 0) return prev;
      const valid = new Set(highlights.map((h) => h.id));
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [highlights]);

  const deleteSelectedAnnotations = useCallback(() => {
    if (selectedStrokeIds.length === 0 && selectedHighlightIds.length === 0) return;
    const strokeSet = new Set(selectedStrokeIds);
    const hlSet = new Set(selectedHighlightIds);
    // Also remove strokes linked to any selected highlight (and vice-versa)
    for (const h of highlightsRef.current) {
      if (hlSet.has(h.id)) {
        for (const sid of h.linkedStrokeIds) strokeSet.add(sid);
      } else if (h.linkedStrokeIds.some((sid) => strokeSet.has(sid))) {
        hlSet.add(h.id);
      }
    }
    onEraseItems(strokeSet, hlSet);
    setSelectedStrokeIds([]);
    setSelectedHighlightIds([]);
    setRecentNoteTarget(null);
  }, [onEraseItems, selectedHighlightIds, selectedStrokeIds]);

  // Delete / Backspace shortcut to delete selected annotations on canvas
  useEffect(() => {
    if (selectedStrokeIds.length === 0 && selectedHighlightIds.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelectedAnnotations();
      } else if (e.key === "Escape") {
        setSelectedStrokeIds([]);
        setSelectedHighlightIds([]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteSelectedAnnotations, selectedHighlightIds.length, selectedStrokeIds.length]);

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

  const handlePdfWordsExtracted = useCallback(
    (pageId: string, spans: TextWordSpan[]) => {
      wordSpansByPageRef.current.set(pageId, spans);
      wordSpansMapRef?.current.set(pageId, spans);
    },
    [wordSpansMapRef],
  );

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
            wordSpansMapRef?.current.set(pageId, extracted);
            return extracted;
          }
        }
      }
      return [];
    },
    [docSource, wordSpansMapRef],
  );

  // Keep shared wordSpansMapRef populated for Demo pages too so PDF Export has exact coordinates
  useEffect(() => {
    if (!wordSpansMapRef) return;
    wordSpansMapRef.current.clear();
    if (docSource !== "demo") return;
    const id = window.setTimeout(() => {
      for (const frame of framesRef.current) {
        const el = pageElRefs.current.get(frame.id);
        if (!el) continue;
        const extracted = extractDomWordSpans(el, cameraRef.current.scale);
        if (extracted.length > 0) {
          wordSpansByPageRef.current.set(frame.id, extracted);
          wordSpansMapRef.current.set(frame.id, extracted);
        }
      }
    }, 180);
    return () => window.clearTimeout(id);
  }, [docSource, frames, wordSpansMapRef]);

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
    mode: EraserMode;
    erasedStrokeIds: Set<string>;
    erasedHighlightIds: Set<string>;
    workingStrokes: InkStroke[];
    workingHighlights: TextHighlight[];
    changed: boolean;
    cursorWorld: { x: number; y: number } | null;
  } | null>(null);

  const frameDragRef = useRef<{
    frameId: string;
    pointerId: number;
    startWorldX: number;
    startWorldY: number;
    origX: number;
    origY: number;
    lastClientX: number;
  } | null>(null);

  const framesById = useMemo(() => new Map(frames.map((f) => [f.id, f])), [frames]);
  const framesByIdRef = useRef(framesById);
  framesByIdRef.current = framesById;

  const handleMeasuredHeightStable = useCallback((pid: string, h: number) => {
    onResizeFrameHeightRef.current?.(pid, h);
  }, []);

  const handleIframeRefStable = useCallback(
    (pid: string, node: HTMLIFrameElement | null) => {
      if (!iframeRefsMapRef) return;
      if (node) iframeRefsMapRef.current.set(pid, node);
      else iframeRefsMapRef.current.delete(pid);
    },
    [iframeRefsMapRef],
  );

  useEffect(() => {
    const canvas = wetCanvasRef.current;
    if (!canvas) return;
    wetCtxRef.current =
      canvas.getContext("2d", { desynchronized: true, alpha: true }) ?? canvas.getContext("2d");
  }, []);

  const renderWetLayerNow = useCallback(() => {
    const canvas = wetCanvasRef.current;
    if (!canvas) return;
    const active = activeStrokeRef.current;
    const eraser = eraserRef.current;
    if (!active && !(eraser && eraser.cursorWorld)) {
      const ctx = wetCtxRef.current ?? canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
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

    // Subtle circular tip indicator while actively erasing (especially helpful in Partial Eraser mode!)
    if (eraser && eraser.cursorWorld) {
      const rWorld = eraserSize / Math.max(0.1, cam.scale);
      ctx.save();
      ctx.beginPath();
      ctx.arc(eraser.cursorWorld.x, eraser.cursorWorld.y, rWorld, 0, Math.PI * 2);
      ctx.fillStyle =
        eraser.mode === "partial" ? "rgba(214, 108, 72, 0.14)" : "rgba(180, 180, 180, 0.14)";
      ctx.fill();
      ctx.strokeStyle =
        eraser.mode === "partial"
          ? "rgba(214, 108, 72, 0.85)"
          : themeRef.current === "light"
            ? "rgba(30, 35, 42, 0.55)"
            : "rgba(240, 240, 240, 0.65)";
      ctx.lineWidth = 1.5 / cam.scale;
      if (eraser.mode === "stroke") {
        ctx.setLineDash([4 / cam.scale, 3 / cam.scale]);
      }
      ctx.stroke();
      ctx.restore();
      if (!active) return;
    }

    if (!active) return;
    const fMap = framesByIdRef.current;

    if (active.isLineAwareHighlight && active.previewHighlight) {
      drawTextHighlight(ctx, active.previewHighlight, fMap, themeRef.current, false);
    } else {
      // Live wet stroke is mutated in place -> useCache = false
      drawInkStroke(ctx, active.stroke, fMap, themeRef.current, false);
    }

    if (active.snapHaloWorld) {
      ctx.save();
      ctx.strokeStyle =
        themeRef.current === "light" ? "rgba(214, 146, 44, 0.92)" : "rgba(242, 184, 75, 0.95)";
      ctx.lineWidth = 2.2 / cam.scale;
      ctx.beginPath();
      ctx.arc(active.snapHaloWorld.x, active.snapHaloWorld.y, 11 / cam.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, [eraserSize]);

  /** Coalesces 240Hz HP Pen events to at most 1 wet-canvas draw per display frame */
  const renderWetLayer = useCallback(
    (immediate = false) => {
      if (immediate) {
        if (wetRafRef.current !== null) {
          window.cancelAnimationFrame(wetRafRef.current);
          wetRafRef.current = null;
        }
        renderWetLayerNow();
        return;
      }
      if (wetRafRef.current === null) {
        wetRafRef.current = window.requestAnimationFrame(() => {
          wetRafRef.current = null;
          renderWetLayerNow();
        });
      }
    },
    [renderWetLayerNow],
  );

  /** Full overscanned committed ink redraw (fast: Path2D WeakMap cache + frustum culling) */
  const rerasterCommittedInk = useCallback((cam: CameraState) => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    if (inkRerasterTimerRef.current !== null) {
      window.clearTimeout(inkRerasterTimerRef.current);
      inkRerasterTimerRef.current = null;
    }
    const visibleStrokes = eraserRef.current
      ? eraserRef.current.mode === "partial"
        ? eraserRef.current.workingStrokes
        : strokesRef.current.filter((s) => !eraserRef.current!.erasedStrokeIds.has(s.id))
      : strokesRef.current;
    const visibleHighlights = eraserRef.current
      ? eraserRef.current.mode === "partial"
        ? eraserRef.current.workingHighlights
        : highlightsRef.current.filter((h) => !eraserRef.current!.erasedHighlightIds.has(h.id))
      : highlightsRef.current;

    renderCommittedAnnotations(
      canvas,
      visibleStrokes,
      visibleHighlights,
      framesRef.current,
      cam,
      themeRef.current,
      pulsingHighlightIdRef.current,
      INK_OVERSCAN_PX,
      framesByIdRef.current,
    );
    canvas.style.transform = "translate3d(0px, 0px, 0px) scale(1)";
    committedSnapshotCamRef.current = { ...cam };
    committedMetaRef.current = {
      strokeCount: visibleStrokes.length,
      highlightCount: visibleHighlights.length,
      frames: framesRef.current,
      theme: themeRef.current,
      pulsingHighlightId: pulsingHighlightIdRef.current,
    };
  }, []);

  /**
   * 120fps Hardware-Accelerated Camera Pump:
   * Moves & scales the base reading layer (.canvas-world), committed ink layer (.ink-layer--committed),
   * and sticky notes layer (.sticky-world-layer) together via pure GPU `translate3d + scale` transforms
   * with ZERO layout reflow, ZERO canvas redraws within the 220px overscan buffer, and throttled React sync!
   */
  const applyLiveCamera = useCallback(
    (nextCam: CameraState, source: "gesture" | "external") => {
      cameraRef.current = nextCam;

      const worldTransform = `translate3d(${nextCam.x}px, ${nextCam.y}px, 0px) scale(${nextCam.scale})`;
      if (worldLayerRef.current) {
        worldLayerRef.current.style.transform = worldTransform;
      }
      if (stickyWorldLayerRef.current) {
        stickyWorldLayerRef.current.style.transform = worldTransform;
      }

      const canvas = committedCanvasRef.current;
      const snapCam = committedSnapshotCamRef.current;
      if (canvas && snapCam) {
        const vw = viewportRef.current?.clientWidth || window.innerWidth;
        const vh = viewportRef.current?.clientHeight || window.innerHeight;
        const gpu = computeInkLayerGpuTransform(nextCam, snapCam, vw, vh, INK_OVERSCAN_PX);
        if (gpu.needsReraster) {
          rerasterCommittedInk(nextCam);
        } else {
          canvas.style.transform = `translate3d(${gpu.tx}px, ${gpu.ty}px, 0px) scale(${gpu.ds})`;
          // After zoom stops, re-rasterize crisp retina ink once after 85ms settle
          if (Math.abs(gpu.ds - 1) > 0.015) {
            if (inkRerasterTimerRef.current !== null) {
              window.clearTimeout(inkRerasterTimerRef.current);
            }
            inkRerasterTimerRef.current = window.setTimeout(() => {
              inkRerasterTimerRef.current = null;
              rerasterCommittedInk(cameraRef.current);
            }, 85);
          }
        }
      } else if (canvas) {
        rerasterCommittedInk(nextCam);
      }

      if (source === "gesture") {
        const now = performance.now();
        const prev = lastCamPosRef.current;
        const dt = Math.max(8, now - prev.t);
        const speed = Math.hypot(nextCam.x - prev.x, nextCam.y - prev.y) / dt;
        lastCamPosRef.current = { x: nextCam.x, y: nextCam.y, t: now };
        scrollGateRef.current?.notifyMotion(
          speed,
          () => setIsScrollingFast(true),
          () => setIsScrollingFast(false),
        );

        // Throttled React state sync (~9Hz during active pan/zoom + exact final commit on settle)
        if (now - lastCameraCommitAtRef.current >= 110) {
          lastCameraCommitAtRef.current = now;
          const pushed = { ...nextCam };
          lastPushedCameraRef.current = pushed;
          onCameraChangeRef.current(pushed);
        }
        if (cameraCommitTimerRef.current !== null) {
          window.clearTimeout(cameraCommitTimerRef.current);
        }
        cameraCommitTimerRef.current = window.setTimeout(() => {
          cameraCommitTimerRef.current = null;
          lastCameraCommitAtRef.current = performance.now();
          const settled = { ...cameraRef.current };
          lastPushedCameraRef.current = settled;
          onCameraChangeRef.current(settled);
        }, 95);
      }
    },
    [rerasterCommittedInk],
  );

  // Sync external React `camera` updates (Fit Width, Zoom Slider, Jump to Highlight, Open Doc)
  // while ignoring our own throttled gesture echoes so 120fps scrolling NEVER jumps backward!
  useEffect(() => {
    if (lastPushedCameraRef.current === camera) {
      return;
    }
    applyLiveCamera(camera, "external");
  }, [applyLiveCamera, camera]);

  // Re-render committed ink when strokes, highlights, frames, theme, or pulse change
  // (with O(1) incremental skip when a single stroke was just appended directly to the canvas!)
  useEffect(() => {
    const prevMeta = committedMetaRef.current;
    const appended = lastAppendedRef.current;
    lastAppendedRef.current = null;

    if (
      prevMeta &&
      appended &&
      !eraserRef.current &&
      prevMeta.frames === frames &&
      prevMeta.theme === theme &&
      prevMeta.pulsingHighlightId === pulsingHighlightId &&
      pulsingHighlightId === null
    ) {
      const addedOneStroke =
        appended.strokeId !== undefined &&
        strokes.length === prevMeta.strokeCount + 1 &&
        strokes[strokes.length - 1]?.id === appended.strokeId;
      const sameStrokes =
        appended.strokeId === undefined && strokes.length === prevMeta.strokeCount;
      const addedOneHighlight =
        appended.highlightId !== undefined &&
        highlights.length === prevMeta.highlightCount + 1 &&
        highlights[highlights.length - 1]?.id === appended.highlightId;
      const sameHighlights =
        appended.highlightId === undefined && highlights.length === prevMeta.highlightCount;

      if ((addedOneStroke || sameStrokes) && (addedOneHighlight || sameHighlights)) {
        committedMetaRef.current = {
          strokeCount: strokes.length,
          highlightCount: highlights.length,
          frames,
          theme,
          pulsingHighlightId,
        };
        return;
      }
    }

    rerasterCommittedInk(cameraRef.current);
  }, [strokes, highlights, frames, theme, pulsingHighlightId, rerasterCommittedInk]);

  useEffect(() => {
    const onResize = () => {
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });
      rerasterCommittedInk(cameraRef.current);
      renderWetLayer(true);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [renderWetLayer, rerasterCommittedInk]);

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
        applyLiveCamera(next, "gesture");
      } else {
        const dx = e.shiftKey ? -e.deltaY : -e.deltaX;
        const dy = e.shiftKey ? 0 : -e.deltaY;
        applyLiveCamera({ ...cam, x: cam.x + dx, y: cam.y + dy }, "gesture");
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [applyLiveCamera]);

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
            const deltaY = Math.min(5, targetY - avgY);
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
      eraser.cursorWorld = { x: wx, y: wy };
      const radius = eraserSize / Math.max(0.1, cameraRef.current.scale);
      let changed = false;

      if (eraser.mode === "partial") {
        const nextStrokes: InkStroke[] = [];
        const completelyRemovedIds = new Set<string>();
        for (const stroke of eraser.workingStrokes) {
          const res = eraseStrokePartial(stroke, wx, wy, radius, framesById);
          if (res.hit) {
            changed = true;
            if (res.replacementStrokes.length === 0) {
              completelyRemovedIds.add(stroke.id);
            }
          }
          nextStrokes.push(...res.replacementStrokes);
        }

        const nextHighlights: TextHighlight[] = [];
        for (const hl of eraser.workingHighlights) {
          if (
            completelyRemovedIds.size > 0 &&
            hl.linkedStrokeIds.length > 0 &&
            hl.linkedStrokeIds.every((sid) => completelyRemovedIds.has(sid))
          ) {
            changed = true;
            continue;
          }
          if (hl.source === "mouse-highlight" || hl.linkedStrokeIds.length === 0) {
            const frame = framesById.get(hl.pageId);
            if (frame && hitTestHighlight(wx, wy, hl, frame.x, frame.y, radius * 0.7)) {
              changed = true;
              continue;
            }
          }
          nextHighlights.push(hl);
        }

        if (changed) {
          eraser.workingStrokes = nextStrokes;
          eraser.workingHighlights = nextHighlights;
          eraser.changed = true;
          rerasterCommittedInk(cameraRef.current);
        }
        renderWetLayer();
        return;
      }

      // Whole-stroke eraser (default): erases the entire continuous stroke + linked highlight
      for (const stroke of strokesRef.current) {
        if (eraser.erasedStrokeIds.has(stroke.id)) continue;
        if (hitTestStroke(wx, wy, stroke, framesById, radius)) {
          eraser.erasedStrokeIds.add(stroke.id);
          eraser.changed = true;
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
          eraser.changed = true;
          changed = true;
        }
      }

      if (changed) {
        rerasterCommittedInk(cameraRef.current);
      }
      renderWetLayer();
    },
    [eraserSize, framesById, renderWetLayer, rerasterCommittedInk],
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
        ".paper-drag-bar, .margin-callout-card, .sticky-note-card, .sticky-folded-tab, .canvas-textbox-card, .quick-callout-pill, .selection-action-bar",
      )
    ) {
      return;
    }

    const now = performance.now();
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // 1. TOUCH POINTERS -> Completely disregarded in Pencil-Only mode; otherwise Pan & Pinch-Zoom
    if (e.pointerType === "touch") {
      if (pencilOnly) {
        return;
      }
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

    // 2. PEN POINTERS -> Hand/Pan tool, Tail/Eraser button, Side/Barrel Pan button, or Ink
    if (e.pointerType === "pen") {
      onPenDetected();
      lastPenTimeRef.current = now;
      activePenDownRef.current = true;
      activeTouchesRef.current.clear();
      pinchStartRef.current = null;
      panDragRef.current = null;

      const tailEraser = (e.buttons & 32) !== 0;
      const barrelPressed = (e.buttons & 2) !== 0;
      const middlePenPressed = (e.buttons & 4) !== 0 || e.button === 1;

      if (activeTool === "hand" || spacePressed || middlePenPressed || (barrelPressed && barrelAction === "pan")) {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        panDragRef.current = { pointerId: e.pointerId, lastX: sx, lastY: sy };
        setIsPanning(true);
        if (barrelPressed || middlePenPressed) {
          onStatusHint("HP Pen Pan active");
        }
        return;
      }

      if (tailEraser || (barrelPressed && barrelAction === "erase") || activeTool === "eraser") {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        const world = screenToWorld(sx, sy, cameraRef.current);
        eraserRef.current = {
          pointerId: e.pointerId,
          mode: eraserMode,
          erasedStrokeIds: new Set(),
          erasedHighlightIds: new Set(),
          workingStrokes: strokesRef.current,
          workingHighlights: highlightsRef.current,
          changed: false,
          cursorWorld: world,
        };
        sweepEraseAt(world.x, world.y);
        onStatusHint(
          eraserMode === "partial"
            ? "Partial Eraser active"
            : tailEraser || barrelPressed
              ? "HP Pen Eraser active"
              : "Stroke Eraser active",
        );
        return;
      }

      // Global Keyboard / Pen-to-Text tool: tap anywhere with HP Pen to place a text box for handwriting-to-text!
      if (activeTool === "textbox") {
        const world = screenToWorld(sx, sy, cameraRef.current);
        onCreateTextBoxAtWorld(world.x, world.y);
        return;
      }
    }

    // 3. MOUSE PAN / ERASER / NATIVE TEXT SELECTION (middle-button ALWAYS pans even in Select mode!)
    if (e.pointerType === "mouse") {
      if (e.button === 1 || spacePressed || activeTool === "hand") {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        panDragRef.current = { pointerId: e.pointerId, lastX: sx, lastY: sy };
        setIsPanning(true);
        return;
      }
      if (e.button !== 0) return;
      if (activeTool === "select" && !linkingStickyId) {
        const w = screenToWorld(sx, sy, cameraRef.current);
        const hitPage = findPageAtWorldPoint(w.x, w.y, framesRef.current, 8);
        const fMap = new Map(framesRef.current.map((f) => [f.id, f]));

        // 1. Hit-test existing highlights/underlines first
        const hitHl = hitPage
          ? highlightsRef.current.find(
              (h) =>
                h.pageId === hitPage.id &&
                hitTestHighlight(w.x, w.y, h, hitPage.x, hitPage.y, 10),
            )
          : undefined;

        if (hitHl) {
          e.preventDefault();
          if (e.shiftKey) {
            setSelectedHighlightIds((prev) =>
              prev.includes(hitHl.id) ? prev.filter((id) => id !== hitHl.id) : [...prev, hitHl.id],
            );
          } else {
            setSelectedHighlightIds([hitHl.id]);
            setSelectedStrokeIds([]);
          }
          setRecentNoteTarget(null);
          return;
        }

        // 2. Hit-test existing ink strokes & pointer arrows
        const hitRadius = Math.max(10, 12 / cameraRef.current.scale);
        let hitStroke: InkStroke | undefined;
        for (let i = strokesRef.current.length - 1; i >= 0; i--) {
          const s = strokesRef.current[i]!;
          if (hitTestStroke(w.x, w.y, s, fMap, hitRadius)) {
            hitStroke = s;
            break;
          }
        }

        if (hitStroke) {
          e.preventDefault();
          if (e.shiftKey) {
            setSelectedStrokeIds((prev) =>
              prev.includes(hitStroke!.id)
                ? prev.filter((id) => id !== hitStroke!.id)
                : [...prev, hitStroke!.id],
            );
          } else {
            setSelectedStrokeIds([hitStroke.id]);
            setSelectedHighlightIds([]);
          }
          setRecentNoteTarget(null);
          return;
        }

        // 3. Clicked plain text or empty desk -> clear annotation selection so native text selection works cleanly
        if (selectedStrokeIds.length > 0 || selectedHighlightIds.length > 0) {
          setSelectedStrokeIds([]);
          setSelectedHighlightIds([]);
        }
        return;
      }
      if (activeTool === "eraser") {
        el.setPointerCapture(e.pointerId);
        const world = screenToWorld(sx, sy, cameraRef.current);
        eraserRef.current = {
          pointerId: e.pointerId,
          mode: eraserMode,
          erasedStrokeIds: new Set(),
          erasedHighlightIds: new Set(),
          workingStrokes: strokesRef.current,
          workingHighlights: highlightsRef.current,
          changed: false,
          cursorWorld: world,
        };
        sweepEraseAt(world.x, world.y);
        return;
      }
    }

    const world = screenToWorld(sx, sy, cameraRef.current);

    // 4. LINKING MODE -> Connect hovered highlight or automatically highlight & connect the hovered text line!
    if (linkingStickyId) {
      const hitPage = findPageAtWorldPoint(world.x, world.y, framesRef.current, 16);
      if (!hitPage) {
        onStatusHint("Click any underline, highlight, or text line on a page to connect it");
        return;
      }
      const existingHl = highlightsRef.current.find(
        (h) =>
          h.pageId === hitPage.id &&
          hitTestHighlight(world.x, world.y, h, hitPage.x, hitPage.y, 14),
      );
      const local = worldToPageLocal(world.x, world.y, hitPage);

      if (existingHl && existingHl.rects[0]) {
        const r = existingHl.rects[0];
        onLinkLineToSticky(
          linkingStickyId,
          hitPage.id,
          r.x + r.width / 2,
          r.y + r.height / 2,
          existingHl.id,
        );
      } else if (hoverLinkTarget && hoverLinkTarget.pageId === hitPage.id && hoverLinkTarget.rects[0]) {
        const r = hoverLinkTarget.rects[0];
        const autoHl: TextHighlight = {
          id: makeId("hl"),
          pageId: hitPage.id,
          rects: hoverLinkTarget.rects,
          exactText: hoverLinkTarget.exactText || "Linked line",
          contextBefore: hoverLinkTarget.contextBefore || "",
          contextAfter: hoverLinkTarget.contextAfter || "",
          source: "mouse-highlight",
          linkedStrokeIds: [],
          color: "#F6D55C",
          createdAt: new Date().toISOString(),
        };
        onLinkLineToSticky(
          linkingStickyId,
          hitPage.id,
          r.x + r.width / 2,
          r.y + r.height / 2,
          autoHl.id,
          autoHl,
        );
      } else {
        onLinkLineToSticky(linkingStickyId, hitPage.id, local.x, local.y);
      }
      setHoverLinkTarget(null);
      return;
    }

    // 5. STICKY NOTE TOOL -> Drop a tactile foldable sticky anywhere on text or margins
    if (activeTool === "sticky") {
      onCreateStickyAtWorld(world.x, world.y);
      return;
    }

    // 5b. GLOBAL TEXT BOX / PEN-TO-TEXT TOOL -> Drop a clean floating text box wherever you point!
    if (activeTool === "textbox") {
      onCreateTextBoxAtWorld(world.x, world.y);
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

    if (e.pointerType === "touch" && !pencilOnly && activeTouchesRef.current.has(e.pointerId)) {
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
        applyLiveCamera(
          {
            x: midX - worldFocus.x * nextScale,
            y: midY - worldFocus.y * nextScale,
            scale: nextScale,
          },
          "gesture",
        );
        return;
      }
    }

    if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
      const dx = sx - panDragRef.current.lastX;
      const dy = sy - panDragRef.current.lastY;
      panDragRef.current.lastX = sx;
      panDragRef.current.lastY = sy;
      const cam = cameraRef.current;
      applyLiveCamera({ ...cam, x: cam.x + dx, y: cam.y + dy }, "gesture");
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

    // Live target-line highlight preview while in Link Mode
    if (linkingStickyId && !panDragRef.current && !activeStrokeRef.current) {
      const world = screenToWorld(sx, sy, cameraRef.current);
      const hitPage = findPageAtWorldPoint(world.x, world.y, framesRef.current, 8);
      if (!hitPage) {
        setHoverLinkTarget(null);
      } else {
        const existingHl = highlightsRef.current.find(
          (h) =>
            h.pageId === hitPage.id &&
            hitTestHighlight(world.x, world.y, h, hitPage.x, hitPage.y, 12),
        );
        if (existingHl) {
          setHoverLinkTarget({
            pageId: hitPage.id,
            rects: existingHl.rects,
            highlightId: existingHl.id,
            exactText: existingHl.exactText,
          });
        } else {
          const local = worldToPageLocal(world.x, world.y, hitPage);
          const words = getWordSpansForPage(hitPage.id);
          const hitWord = words.find(
            (w) =>
              local.y >= w.rect.y - 6 &&
              local.y <= w.rect.y + w.rect.height + 6 &&
              local.x >= w.rect.x - 16 &&
              local.x <= w.rect.x + w.rect.width + 16,
          );
          if (hitWord) {
            const midY = hitWord.rect.y + hitWord.rect.height / 2;
            const lineWords = words
              .filter(
                (w) => Math.abs(w.rect.y + w.rect.height / 2 - midY) <= hitWord.rect.height * 0.6,
              )
              .sort((a, b) => a.rect.x - b.rect.x);
            if (lineWords.length > 0) {
              const firstW = lineWords[0]!;
              const lastW = lineWords[lineWords.length - 1]!;
              const minY = Math.min(...lineWords.map((w) => w.rect.y));
              const maxY = Math.max(...lineWords.map((w) => w.rect.y + w.rect.height));
              setHoverLinkTarget({
                pageId: hitPage.id,
                rects: [
                  {
                    x: firstW.rect.x,
                    y: minY,
                    width: lastW.rect.x + lastW.rect.width - firstW.rect.x,
                    height: maxY - minY,
                  },
                ],
                exactText: lineWords.map((w) => w.text).join(" "),
              });
            }
          } else {
            setHoverLinkTarget(null);
          }
        }
      }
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
      onStatusHint(null);
    }

    if (eraserRef.current?.pointerId === e.pointerId) {
      const finishedEraser = eraserRef.current;
      eraserRef.current = null;
      onStatusHint(null);
      renderWetLayer(true);
      if (finishedEraser.mode === "partial") {
        if (finishedEraser.changed) {
          onReplaceAnnotations(finishedEraser.workingStrokes, finishedEraser.workingHighlights);
        }
      } else if (
        finishedEraser.erasedStrokeIds.size > 0 ||
        finishedEraser.erasedHighlightIds.size > 0
      ) {
        onEraseItems(finishedEraser.erasedStrokeIds, finishedEraser.erasedHighlightIds);
      }
    }

    const active = activeStrokeRef.current;
    if (active && active.pointerId === e.pointerId) {
      clearDwellTimer();
      activeStrokeRef.current = null;
      onStatusHint(null);

      const tryAppendFast = (stroke: InkStroke | null, hl: TextHighlight | null) => {
        const canvas = committedCanvasRef.current;
        const snapCam = committedSnapshotCamRef.current;
        const curCam = cameraRef.current;
        if (
          canvas &&
          snapCam &&
          Math.abs(snapCam.x - curCam.x) < 0.5 &&
          Math.abs(snapCam.y - curCam.y) < 0.5 &&
          Math.abs(snapCam.scale - curCam.scale) < 0.001
        ) {
          appendCommittedAnnotation(
            canvas,
            stroke,
            hl,
            framesByIdRef.current,
            curCam,
            themeRef.current,
            INK_OVERSCAN_PX,
          );
          lastAppendedRef.current = {
            strokeId: stroke?.id,
            highlightId: hl?.id,
          };
        }
      };

      if (active.isLineAwareHighlight) {
        if (active.previewHighlight) {
          tryAppendFast(null, active.previewHighlight);
          onCommitInkAndHighlight(null, active.previewHighlight);
          const lastR = active.previewHighlight.rects[active.previewHighlight.rects.length - 1]!;
          flashNoteTarget({
            pageId: active.previewHighlight.pageId,
            anchorRect: lastR,
            highlight: active.previewHighlight,
          });
        } else if (active.stroke.points.length > 3) {
          tryAppendFast(active.stroke, null);
          onCommitInkAndHighlight(active.stroke, null);
          if (active.stroke.space === "page" && active.stroke.pageId) {
            const xs = active.stroke.points.map((p) => p.x);
            const ys = active.stroke.points.map((p) => p.y);
            flashNoteTarget({
              pageId: active.stroke.pageId,
              anchorRect: {
                x: Math.min(...xs),
                y: Math.min(...ys),
                width: Math.max(24, Math.max(...xs) - Math.min(...xs)),
                height: Math.max(16, Math.max(...ys) - Math.min(...ys)),
              },
            });
          }
        }
        renderWetLayer(true);
        return;
      }

      const shape = active.stroke.snappedShape;
      const validArrow = !shape || Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) >= 12;
      const isTinyTapDot =
        active.stroke.tool === "highlighter" && !shape && active.stroke.points.length < 3;

      if (validArrow && !isTinyTapDot && active.stroke.points.length > 0) {
        let capturedHighlight: TextHighlight | null = null;
        let finalStroke = active.stroke;

        // Guarantee strokes that cross or touch a page stay permanently anchored to that page
        // even if they started slightly in the margin (prevents drift on scroll/rearrange!)
        if (finalStroke.space === "world" && !active.isArrowMode) {
          const xs = finalStroke.snappedShape
            ? [finalStroke.snappedShape.x1, finalStroke.snappedShape.x2]
            : finalStroke.points.map((p) => p.x);
          const ys = finalStroke.snappedShape
            ? [finalStroke.snappedShape.y1, finalStroke.snappedShape.y2]
            : finalStroke.points.map((p) => p.y);
          const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
          const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
          const owner = findPageAtWorldPoint(cx, cy, framesRef.current, 12);
          if (owner) {
            finalStroke = {
              ...finalStroke,
              space: "page",
              pageId: owner.id,
              points: finalStroke.points.map((p) => ({
                ...p,
                x: p.x - owner.x,
                y: p.y - owner.y,
              })),
              snappedShape: finalStroke.snappedShape
                ? {
                    ...finalStroke.snappedShape,
                    x1: finalStroke.snappedShape.x1 - owner.x,
                    y1: finalStroke.snappedShape.y1 - owner.y,
                    x2: finalStroke.snappedShape.x2 - owner.x,
                    y2: finalStroke.snappedShape.y2 - owner.y,
                  }
                : undefined,
            };
          }
        }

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

            const deltaY = avgY < targetY ? Math.min(5, targetY - avgY) : 0;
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

        tryAppendFast(finalStroke, capturedHighlight);
        onCommitInkAndHighlight(finalStroke, capturedHighlight);
        if (capturedHighlight && capturedHighlight.rects.length > 0) {
          const lastR = capturedHighlight.rects[capturedHighlight.rects.length - 1]!;
          flashNoteTarget({
            pageId: capturedHighlight.pageId,
            anchorRect: lastR,
            highlight: capturedHighlight,
          });
        } else if (!active.isArrowMode && finalStroke.space === "page" && finalStroke.pageId) {
          // Even freehand underlines/marks that didn't snap to a text word get "Add a note"!
          const xs = finalStroke.snappedShape
            ? [finalStroke.snappedShape.x1, finalStroke.snappedShape.x2]
            : finalStroke.points.map((p) => p.x);
          const ys = finalStroke.snappedShape
            ? [finalStroke.snappedShape.y1, finalStroke.snappedShape.y2]
            : finalStroke.points.map((p) => p.y);
          const spanW = Math.max(...xs) - Math.min(...xs);
          if (spanW >= 24) {
            flashNoteTarget({
              pageId: finalStroke.pageId,
              anchorRect: {
                x: Math.min(...xs),
                y: Math.min(...ys) - 8,
                width: spanW,
                height: Math.max(14, Math.max(...ys) - Math.min(...ys) + 8),
              },
            });
          }
        }
      }
      renderWetLayer(true);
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
      lastClientX: e.clientX,
    };
  };

  const handlePageDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = frameDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vx = e.clientX - drag.lastClientX;
    drag.lastClientX = e.clientX;
    const tiltDeg = computeVelocityTilt(vx, 2.6);
    setDraggingFrameTilt({ frameId: drag.frameId, deg: tiltDeg });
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
      setDraggingFrameTilt(null);
    }
  };

  const isSelectMode = activeTool === "select" && !spacePressed && !linkingStickyId;

  const cursorMode = isPanning
    ? "grabbing"
    : linkingStickyId
      ? "place"
      : spacePressed || activeTool === "hand"
        ? "grab"
        : activeTool === "select"
          ? "select"
          : activeTool === "eraser"
            ? "eraser"
            : activeTool === "sticky" || activeTool === "textbox"
              ? "place"
              : "draw";

  const isFrameVisible = (frame: PageFrame): boolean => {
    const top = frame.y * camera.scale + camera.y;
    const bottom = (frame.y + frame.height) * camera.scale + camera.y;
    const left = frame.x * camera.scale + camera.x;
    const right = (frame.x + frame.width) * camera.scale + camera.x;
    const padY = viewportSize.h * 0.9;
    const padX = viewportSize.w * 0.45;
    return (
      bottom >= -padY &&
      top <= viewportSize.h + padY &&
      right >= -padX &&
      left <= viewportSize.w + padX
    );
  };

  // Identify the single page currently in focus so Skeleton Handoff animates ONLY on the active page
  const focusedFrameId = useMemo(() => {
    if (frames.length === 0) return null;
    const viewMidY = viewportSize.h * 0.48;
    let bestId = frames[0]!.id;
    let bestDist = Infinity;
    for (const f of frames) {
      const top = f.y * camera.scale + camera.y;
      const bottom = (f.y + f.height) * camera.scale + camera.y;
      const clampedY = Math.max(top, Math.min(bottom, viewMidY));
      const d = Math.abs(clampedY - viewMidY);
      if (d < bestDist) {
        bestDist = d;
        bestId = f.id;
      }
    }
    return bestId;
  }, [camera.scale, camera.y, frames, viewportSize.h]);

  // Selection boxes & floating Delete / Add-a-note bar in Select Mode (V)
  const selectionOverlay = useMemo(() => {
    if (selectedStrokeIds.length === 0 && selectedHighlightIds.length === 0) return null;
    const boxes: Rect[] = [];
    const selectedHighlights: TextHighlight[] = [];

    for (const hid of selectedHighlightIds) {
      const hl = highlights.find((h) => h.id === hid);
      if (!hl) continue;
      selectedHighlights.push(hl);
      const frame = framesById.get(hl.pageId);
      if (!frame) continue;
      for (const r of hl.rects) {
        boxes.push({
          x: frame.x + r.x - 3,
          y: frame.y + r.y - 3,
          width: r.width + 6,
          height: r.height + 6,
        });
      }
    }

    for (const sid of selectedStrokeIds) {
      const st = strokes.find((s) => s.id === sid);
      if (!st) continue;
      const b = getStrokeWorldBounds(st, framesById);
      if (b) boxes.push(b);
    }

    if (boxes.length === 0) return null;
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width));
    const centerX = ((minX + maxX) / 2) * camera.scale + camera.x;
    const topY = minY * camera.scale + camera.y - 44;

    return {
      boxes,
      count: selectedStrokeIds.length + selectedHighlightIds.length,
      singleHighlight:
        selectedHighlights.length === 1 && selectedStrokeIds.length === 0
          ? selectedHighlights[0]
          : null,
      barLeft: Math.min(window.innerWidth - 220, Math.max(20, centerX - 88)),
      barTop: Math.min(window.innerHeight - 108, Math.max(66, topY)),
    };
  }, [
    camera.scale,
    camera.x,
    camera.y,
    framesById,
    highlights,
    selectedHighlightIds,
    selectedStrokeIds,
    strokes,
  ]);

  // Position of the reliable "Add a note" pill beside any freshly created underline or highlight
  const quickPillPos = useMemo(() => {
    if (!recentNoteTarget) return null;
    const frame = framesById.get(recentNoteTarget.pageId);
    if (!frame) return null;
    const r = recentNoteTarget.anchorRect;
    const rawLeft = (frame.x + r.x + r.width + 10) * camera.scale + camera.x;
    const rawTop = (frame.y + r.y - 6) * camera.scale + camera.y;
    return {
      left: Math.min(window.innerWidth - 132, Math.max(16, rawLeft)),
      top: Math.min(window.innerHeight - 96, Math.max(66, rawTop)),
    };
  }, [camera.scale, camera.x, camera.y, framesById, recentNoteTarget]);

  // Forward wheel & middle-button pan cleanly even when hovering/selecting inside a WebSnapshot iframe
  const handleIframeWheel = useCallback(
    (
      clientX: number,
      clientY: number,
      deltaX: number,
      deltaY: number,
      ctrlKey: boolean,
      shiftKey: boolean,
    ) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cam = cameraRef.current;
      if (ctrlKey) {
        const zoomFactor = Math.exp(-deltaY * 0.0022);
        applyLiveCamera(
          zoomCameraAtScreenPoint(cam, cam.scale * zoomFactor, clientX - rect.left, clientY - rect.top),
          "gesture",
        );
      } else {
        const dx = shiftKey ? -deltaY : -deltaX;
        const dy = shiftKey ? 0 : -deltaY;
        applyLiveCamera({ ...cam, x: cam.x + dx, y: cam.y + dy }, "gesture");
      }
    },
    [applyLiveCamera],
  );

  const handleIframeMiddlePanStart = useCallback(
    (clientX: number, clientY: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      let lastX = clientX - rect.left;
      let lastY = clientY - rect.top;
      panDragRef.current = { pointerId: -999, lastX, lastY };
      setIsPanning(true);

      const onWinMove = (ev: MouseEvent) => {
        const r = el.getBoundingClientRect();
        const sx = ev.clientX - r.left;
        const sy = ev.clientY - r.top;
        const dx = sx - lastX;
        const dy = sy - lastY;
        lastX = sx;
        lastY = sy;
        const cam = cameraRef.current;
        applyLiveCamera({ ...cam, x: cam.x + dx, y: cam.y + dy }, "gesture");
      };

      const onWinUp = () => {
        panDragRef.current = null;
        setIsPanning(false);
        window.removeEventListener("mousemove", onWinMove);
        window.removeEventListener("mouseup", onWinUp);
      };

      window.addEventListener("mousemove", onWinMove);
      window.addEventListener("mouseup", onWinUp);
    },
    [applyLiveCamera],
  );

  const initialWorldTransform = `translate3d(${cameraRef.current.x}px, ${cameraRef.current.y}px, 0px) scale(${cameraRef.current.scale})`;

  return (
    <div
      ref={viewportRef}
      className="canvas-viewport"
      data-cursor={cursorMode}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Unified GPU-Composited Base Reading Layer: zero layout reflow or iframe zoom churn on pan/zoom! */}
      <div
        ref={worldLayerRef}
        className="canvas-world"
        style={{ transform: initialWorldTransform }}
      >
        {frames.map((frame) => {
          const visible = isFrameVisible(frame);
          const isFocused = frame.id === focusedFrameId;
          const isTilting = draggingFrameTilt?.frameId === frame.id;
          const tiltDeg = isTilting ? draggingFrameTilt.deg : 0;

          return (
            <div
              key={frame.id}
              ref={(node) => {
                if (node) pageElRefs.current.set(frame.id, node);
                else pageElRefs.current.delete(frame.id);
              }}
              className={`paper-frame ${boardMode === "freeform" ? "paper-frame--freeform" : ""} ${isTilting ? "paper-frame--tilting" : ""} ${isSelectMode ? "paper-frame--selectable" : ""}`}
              style={{
                left: frame.x,
                top: frame.y,
                width: frame.width,
                height: frame.height,
                transform: tiltDeg !== 0 ? `rotate(${tiltDeg.toFixed(2)}deg)` : undefined,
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
                  <span>
                    Page {frame.index + 1} of {frames.length}
                    {frame.label ? ` · ${frame.label}` : ""} · Drag to arrange
                  </span>
                </div>
              )}

              {frame.contentKind === "image" && frame.imageDataUrl ? (
                <div className="appended-image-page">
                  <img
                    src={frame.imageDataUrl}
                    alt={frame.label || `Page ${frame.index + 1}`}
                    draggable={false}
                  />
                </div>
              ) : frame.contentKind === "text" ? (
                <div
                  className="appended-text-page"
                  style={{
                    width: frame.width,
                    height: frame.height,
                  }}
                  onPointerDown={(e) => {
                    if (isSelectMode) e.stopPropagation();
                  }}
                >
                  <input
                    type="text"
                    className="appended-text-title"
                    value={frame.textTitle ?? ""}
                    placeholder={`Page ${frame.index + 1} title`}
                    readOnly={!isSelectMode}
                    onChange={(e) => onUpdateFrameText?.(frame.id, { textTitle: e.target.value })}
                  />
                  <textarea
                    className="appended-text-body"
                    value={frame.textBody ?? ""}
                    placeholder="Type notes here, or write directly with your pencil…"
                    readOnly={!isSelectMode}
                    onChange={(e) => onUpdateFrameText?.(frame.id, { textBody: e.target.value })}
                  />
                </div>
              ) : frame.extraSnapshotHtml ? (
                <WebSnapshotView
                  pageId={frame.id}
                  html={frame.extraSnapshotHtml}
                  frozenWidth={frame.extraFrozenWidth ?? frame.width}
                  frameHeight={frame.height}
                  selectable={isSelectMode}
                  sliceOffsetY={frame.sliceOffsetY ?? 0}
                  isPaginatedSlice={frame.contentKind === "web-slice"}
                  isVisible={visible}
                  isFocused={isFocused}
                  isScrollingFast={isScrollingFast}
                  onMeasuredHeight={handleMeasuredHeightStable}
                  onWordSpansExtracted={handlePdfWordsExtracted}
                  onIframeRef={handleIframeRefStable}
                  onIframeWheel={handleIframeWheel}
                  onIframeMiddlePanStart={handleIframeMiddlePanStart}
                />
              ) : docSource === "pdf" && pdfDoc ? (
                <PdfPageView
                  pdf={pdfDoc}
                  pageNumber={frame.index + 1}
                  pageId={frame.id}
                  baseScale={pdfPageBaseScales[frame.id] ?? 1.25}
                  frameWidth={frame.width}
                  frameHeight={frame.height}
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
                  selectable={isSelectMode}
                  sliceOffsetY={frame.sliceOffsetY ?? 0}
                  isPaginatedSlice={frame.contentKind === "web-slice"}
                  isVisible={visible}
                  isFocused={isFocused}
                  isScrollingFast={isScrollingFast}
                  onMeasuredHeight={handleMeasuredHeightStable}
                  onWordSpansExtracted={handlePdfWordsExtracted}
                  onIframeRef={handleIframeRefStable}
                  onIframeWheel={handleIframeWheel}
                  onIframeMiddlePanStart={handleIframeMiddlePanStart}
                />
              ) : (
                <div
                  style={{
                    width: frame.width,
                    height: frame.height,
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

      {/* Overscanned GPU-Transformed Committed Ink & Highlight Canvas (zero redraws during smooth pan/zoom!) */}
      <canvas ref={committedCanvasRef} className="ink-layer ink-layer--committed" />

      {/* Low-Latency Active Wet Ink Canvas (rAF-batched, desynchronized: true) */}
      <canvas ref={wetCanvasRef} className="ink-layer ink-layer--wet" />

      {/* Live target-line highlight glow while hovering during Link Mode */}
      {linkingStickyId && hoverLinkTarget && (() => {
        const frame = framesById.get(hoverLinkTarget.pageId);
        if (!frame) return null;
        return (
          <div className="link-hover-layer" aria-hidden="true">
            {hoverLinkTarget.rects.map((r, i) => (
              <div
                key={i}
                className="link-hover-target-box"
                style={{
                  left: (frame.x + r.x - 4) * camera.scale + camera.x,
                  top: (frame.y + r.y - 3) * camera.scale + camera.y,
                  width: (r.width + 8) * camera.scale,
                  height: (r.height + 6) * camera.scale,
                }}
              />
            ))}
          </div>
        );
      })()}

      {/* Unified GPU-Transformed Sticky Notes, Elastic Arrows & Frameless Text Boxes Layer */}
      <div
        ref={stickyWorldLayerRef}
        className="sticky-world-layer"
        style={{ transform: initialWorldTransform }}
      >
        <StickyNoteLayer
          stickies={stickies}
          highlights={highlights}
          frames={frames}
          cameraRef={cameraRef}
          renderZoom={pdfRenderZoom}
          theme={theme}
          activeTool={activeTool}
          pencilMode={pencilMode}
          inkColor={activeTool === "highlighter" ? strokeColor : noteInkColor}
          strokeSize={strokeSize}
          eraserMode={eraserMode}
          eraserSize={eraserSize}
          barrelAction={barrelAction}
          linkingStickyId={linkingStickyId}
          onToggleLinkMode={onToggleLinkMode}
          onUpdateSticky={onUpdateSticky}
          onDeleteSticky={onDeleteSticky}
        />
        <TextBoxLayer
          textBoxes={textBoxes}
          frames={frames}
          cameraRef={cameraRef}
          activeTool={activeTool}
          focusedTextBoxId={focusedTextBoxId}
          onFocusTextBox={onFocusTextBox}
          onUpdateTextBox={onUpdateTextBox}
          onDeleteTextBox={onDeleteTextBox}
        />
      </div>

      {/* Canvas Select & Delete overlay boxes + floating Delete / Add-a-note bar */}
      {selectionOverlay && !linkingStickyId && (
        <>
          <div className="selection-overlay-layer" aria-hidden="true">
            {selectionOverlay.boxes.map((b, i) => (
              <div
                key={i}
                className="selection-outline-box"
                style={{
                  left: b.x * camera.scale + camera.x,
                  top: b.y * camera.scale + camera.y,
                  width: b.width * camera.scale,
                  height: b.height * camera.scale,
                }}
              />
            ))}
          </div>

          <div
            className="selection-action-bar"
            role="toolbar"
            aria-label="Selected annotation actions"
            style={{ left: selectionOverlay.barLeft, top: selectionOverlay.barTop }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="selection-count-label">
              {selectionOverlay.count} selected
            </span>
            {selectionOverlay.singleHighlight && (
              <button
                type="button"
                className="selection-action-btn"
                onClick={() => {
                  onCreateStickyForHighlight(selectionOverlay.singleHighlight!);
                  setSelectedHighlightIds([]);
                }}
              >
                <StickyIcon size={13} />
                <span>Add a note</span>
              </button>
            )}
            <button
              type="button"
              className="selection-action-btn selection-action-btn--danger"
              title="Delete selected annotation (Delete / Backspace)"
              onClick={deleteSelectedAnnotations}
            >
              <Trash2 size={13} />
              <span>Delete</span>
            </button>
          </div>
        </>
      )}

      {/* Reliable one-tap "Add a note" pill beside any underline or highlight */}
      {recentNoteTarget && quickPillPos && !linkingStickyId && (
        <button
          type="button"
          className="quick-callout-pill"
          style={{ left: quickPillPos.left, top: quickPillPos.top }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            if (recentNoteTarget.highlight) {
              onCreateStickyForHighlight(recentNoteTarget.highlight);
            } else {
              onCreateStickyForPoint(recentNoteTarget.pageId, recentNoteTarget.anchorRect);
            }
            setRecentNoteTarget(null);
          }}
        >
          <StickyIcon size={13} />
          <span>Add a note</span>
        </button>
      )}

      {/* Wide Pen-Draggable Vertical Scrollbar (always shown in Pencil-Only mode) */}
      {pencilOnly && frames.length > 0 && (() => {
        const minWorldY = Math.min(...frames.map((f) => f.y)) - 80;
        const maxWorldY = Math.max(...frames.map((f) => f.y + f.height)) + 160;
        const totalWorldH = Math.max(viewportSize.h / Math.max(0.2, camera.scale), maxWorldY - minWorldY);
        const visibleWorldH = viewportSize.h / Math.max(0.2, camera.scale);
        const currentWorldTop = -camera.y / Math.max(0.2, camera.scale);
        const scrollable = Math.max(1, totalWorldH - visibleWorldH);
        const progress = Math.max(0, Math.min(1, (currentWorldTop - minWorldY) / scrollable));
        const trackPaddingTop = 64;
        const trackPaddingBottom = 92;
        const trackH = Math.max(120, viewportSize.h - trackPaddingTop - trackPaddingBottom);
        const thumbH = Math.max(44, Math.min(trackH * 0.72, (visibleWorldH / totalWorldH) * trackH));
        const thumbTop = progress * (trackH - thumbH);

        const scrollToTrackClientY = (clientY: number, trackEl: HTMLElement) => {
          const box = trackEl.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (clientY - box.top - thumbH / 2) / Math.max(1, box.height - thumbH)));
          const nextWorldTop = minWorldY + ratio * scrollable;
          applyLiveCamera(
            { ...cameraRef.current, y: -nextWorldTop * cameraRef.current.scale },
            "gesture",
          );
        };

        return (
          <div
            className="pen-scrollbar-track"
            role="scrollbar"
            aria-orientation="vertical"
            aria-label="Pen vertical scrollbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            style={{ top: trackPaddingTop, height: trackH }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const trackEl = e.currentTarget;
              trackEl.setPointerCapture(e.pointerId);
              scrollToTrackClientY(e.clientY, trackEl);
              const onMove = (ev: PointerEvent) => {
                if (ev.pointerId !== e.pointerId) return;
                scrollToTrackClientY(ev.clientY, trackEl);
              };
              const onUp = (ev: PointerEvent) => {
                if (ev.pointerId !== e.pointerId) return;
                trackEl.releasePointerCapture(ev.pointerId);
                trackEl.removeEventListener("pointermove", onMove);
                trackEl.removeEventListener("pointerup", onUp);
                trackEl.removeEventListener("pointercancel", onUp);
              };
              trackEl.addEventListener("pointermove", onMove);
              trackEl.addEventListener("pointerup", onUp);
              trackEl.addEventListener("pointercancel", onUp);
            }}
          >
            <div className="pen-scrollbar-thumb" style={{ top: thumbTop, height: thumbH }} />
          </div>
        );
      })()}
    </div>
  );
});
