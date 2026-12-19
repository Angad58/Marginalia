import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GripHorizontal } from "lucide-react";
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
  type PageFrame,
} from "@marginalia/shared";
import { DemoPageContent } from "../documents/DemoBookPages";
import { drawInkStroke, renderStrokeList } from "../ink/strokeRenderer";
import type { ActiveTool, BoardMode, ThemeMode } from "../state/studioState";

interface ReadingCanvasProps {
  frames: PageFrame[];
  onMoveFrame: (frameId: string, x: number, y: number) => void;
  strokes: InkStroke[];
  onCommitStroke: (stroke: InkStroke) => void;
  onEraseStrokes: (erasedIds: Set<string>) => void;
  camera: CameraState;
  onCameraChange: (next: CameraState) => void;
  activeTool: ActiveTool;
  strokeColor: string;
  strokeSize: number;
  quickShapeEnabled: boolean;
  barrelAction: "erase" | "pan";
  theme: ThemeMode;
  boardMode: BoardMode;
  onPenDetected: () => void;
  onStatusHint: (msg: string | null) => void;
}

const PALM_REJECTION_WINDOW_MS = 380;
const QUICKSHAPE_DWELL_MS = 320;
const QUICKSHAPE_STILL_PX = 5.5;

function makeId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const ReadingCanvas: React.FC<ReadingCanvasProps> = ({
  frames,
  onMoveFrame,
  strokes,
  onCommitStroke,
  onEraseStrokes,
  camera,
  onCameraChange,
  activeTool,
  strokeColor,
  strokeSize,
  quickShapeEnabled,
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

  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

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

  // Active wet ink stroke state (kept in refs for zero-React-render 120Hz responsiveness)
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
  } | null>(null);

  // Active eraser sweep state
  const eraserRef = useRef<{
    pointerId: number;
    erasedIds: Set<string>;
  } | null>(null);

  // Freeform page drag state
  const frameDragRef = useRef<{
    frameId: string;
    pointerId: number;
    startWorldX: number;
    startWorldY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const framesById = useMemo(() => new Map(frames.map((f) => [f.id, f])), [frames]);

  // Initialize low-latency desynchronized 2D context for active wet ink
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
    drawInkStroke(ctx, active.stroke, fMap, theme);

    if (active.snapHaloWorld) {
      ctx.save();
      ctx.strokeStyle = theme === "light" ? "rgba(214, 146, 44, 0.92)" : "rgba(242, 184, 75, 0.95)";
      ctx.lineWidth = 2.2 / cam.scale;
      ctx.beginPath();
      ctx.arc(active.snapHaloWorld.x, active.snapHaloWorld.y, 11 / cam.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, [theme]);

  // Re-render committed layer whenever strokes, frames, camera, or theme changes
  useEffect(() => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    const visibleStrokes = eraserRef.current
      ? strokes.filter((s) => !eraserRef.current!.erasedIds.has(s.id))
      : strokes;
    renderStrokeList(canvas, visibleStrokes, frames, camera, theme);
  }, [strokes, frames, camera, theme]);

  // Re-render on window resize for crisp HiDPI scaling
  useEffect(() => {
    const onResize = () => {
      if (committedCanvasRef.current) {
        renderStrokeList(committedCanvasRef.current, strokesRef.current, framesRef.current, cameraRef.current, theme);
      }
      renderWetLayer();
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [renderWetLayer, theme]);

  // Spacebar temporary pan mode for PC mouse users
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // Native non-passive wheel listener for smooth Ctrl+scroll zoom & scroll panning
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
    if (!active || active.snapped || (!quickShapeEnabled && !active.isArrowMode)) return;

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

      let haloWorld = { x: shape.x2, y: shape.y2 };
      if (current.stroke.space === "page" && current.stroke.pageId) {
        const frame = framesRef.current.find((f) => f.id === current.stroke.pageId);
        if (frame) {
          haloWorld = pageLocalToWorld(shape.x2, shape.y2, frame);
        }
      }
      current.snapHaloWorld = haloWorld;
      onStatusHint(shape.kind === "arrow" ? "QuickShape: Arrow snapped — drag to aim" : "QuickShape: Straight underline snapped");
      renderWetLayer();
    }, QUICKSHAPE_DWELL_MS);
  }, [onStatusHint, quickShapeEnabled, renderWetLayer]);

  const sweepEraseAt = useCallback(
    (wx: number, wy: number) => {
      const eraser = eraserRef.current;
      if (!eraser) return;
      const radius = 14 / cameraRef.current.scale;
      let changed = false;
      for (const stroke of strokesRef.current) {
        if (eraser.erasedIds.has(stroke.id)) continue;
        if (hitTestStroke(wx, wy, stroke, framesById, radius)) {
          eraser.erasedIds.add(stroke.id);
          changed = true;
        }
      }
      if (changed && committedCanvasRef.current) {
        const remaining = strokesRef.current.filter((s) => !eraser.erasedIds.has(s.id));
        renderStrokeList(committedCanvasRef.current, remaining, framesRef.current, cameraRef.current, theme);
      }
    },
    [framesById, theme],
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

    // Real HP MPP stylus pressure, or gentle calligraphic pressure simulation for mouse
    const pressure =
      e.pointerType === "pen"
        ? Math.max(0.08, Math.min(1, e.pressure > 0 ? e.pressure : 0.5))
        : 0.52;

    return {
      x,
      y,
      pressure,
      tiltX: e.pointerType === "pen" ? e.tiltX || 0 : 0,
      tiltY: e.pointerType === "pen" ? e.tiltY || 0 : 0,
      t: Math.max(0, performance.now() - startTime),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el) return;

    // Ignore events originating from freeform page drag bars
    if ((e.target as HTMLElement).closest(".paper-drag-bar")) return;

    const now = performance.now();
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // 1. TOUCH POINTERS -> Strictly Pan & Pinch-Zoom (with Palm Rejection!)
    if (e.pointerType === "touch") {
      if (activePenDownRef.current || now - lastPenTimeRef.current < PALM_REJECTION_WINDOW_MS) {
        return; // Palm rejected!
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

    // 2. PEN POINTERS -> Always first-class ink (or barrel/tail eraser!)
    if (e.pointerType === "pen") {
      onPenDetected();
      lastPenTimeRef.current = now;
      activePenDownRef.current = true;
      // Cancel any stray palm touches immediately
      activeTouchesRef.current.clear();
      pinchStartRef.current = null;
      panDragRef.current = null;

      const tailEraser = (e.buttons & 32) !== 0;
      const barrelPressed = (e.buttons & 2) !== 0;

      if (tailEraser || (barrelPressed && barrelAction === "erase") || activeTool === "eraser") {
        el.setPointerCapture(e.pointerId);
        eraserRef.current = { pointerId: e.pointerId, erasedIds: new Set() };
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

    // 3. MOUSE PANNING (Middle click, Space+drag, or Hand tool)
    if (e.pointerType === "mouse") {
      if (e.button === 1 || spacePressed || activeTool === "hand") {
        el.setPointerCapture(e.pointerId);
        panDragRef.current = { pointerId: e.pointerId, lastX: sx, lastY: sy };
        setIsPanning(true);
        return;
      }
      if (e.button !== 0) return;
      if (activeTool === "eraser") {
        el.setPointerCapture(e.pointerId);
        eraserRef.current = { pointerId: e.pointerId, erasedIds: new Set() };
        const world = screenToWorld(sx, sy, cameraRef.current);
        sweepEraseAt(world.x, world.y);
        return;
      }
    }

    // 4. START INK / ARROW STROKE (Pen or Mouse)
    el.setPointerCapture(e.pointerId);
    const world = screenToWorld(sx, sy, cameraRef.current);
    const hitPage = findPageAtWorldPoint(world.x, world.y, framesRef.current, 16);

    const isArrowMode = activeTool === "arrow";
    const inkTool: InkToolKind =
      activeTool === "highlighter"
        ? "highlighter"
        : activeTool === "pencil"
          ? "pencil"
          : "pen";

    const newStroke: InkStroke = {
      id: makeId(),
      space: hitPage ? "page" : "world",
      pageId: hitPage?.id,
      tool: inkTool,
      color: strokeColor,
      size: strokeSize,
      opacity: inkTool === "highlighter" ? 0.42 : inkTool === "pencil" ? 0.82 : 0.96,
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

    activeStrokeRef.current = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      stroke: newStroke,
      startTime: now,
      dwellTimer: null,
      lastDwellPoint: { x: sx, y: sy },
      snapped: isArrowMode,
      snapHaloWorld: null,
      isArrowMode,
    };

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

    // Touch pinch-zoom
    if (e.pointerType === "touch" && activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, { x: sx, y: sy });

      if (activeTouchesRef.current.size === 2 && pinchStartRef.current) {
        const pts = Array.from(activeTouchesRef.current.values());
        const p1 = pts[0]!;
        const p2 = pts[1]!;
        const currentDist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;

        const { distance: startDist, midX: startMidX, midY: startMidY, camera: startCam } = pinchStartRef.current;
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

    // Active pan drag
    if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
      const dx = sx - panDragRef.current.lastX;
      const dy = sy - panDragRef.current.lastY;
      panDragRef.current.lastX = sx;
      panDragRef.current.lastY = sy;
      const cam = cameraRef.current;
      onCameraChange({ ...cam, x: cam.x + dx, y: cam.y + dy });
      return;
    }

    // Active eraser sweep
    if (eraserRef.current && eraserRef.current.pointerId === e.pointerId) {
      const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
      for (const ce of coalesced) {
        const w = screenToWorld(ce.clientX - rect.left, ce.clientY - rect.top, cameraRef.current);
        sweepEraseAt(w.x, w.y);
      }
      return;
    }

    // Active wet ink stroke (uses full-rate getCoalescedEvents for 120–240Hz HP MPP pen!)
    const active = activeStrokeRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ce of coalesced) {
      const pt = toLocalInkPoint(ce, rect, active.stroke, active.startTime);

      if (active.snapped && active.stroke.snappedShape) {
        // Live endpoint adjustment once snapped (or in Arrow mode)
        let x2 = pt.x;
        let y2 = pt.y;
        const { x1, y1 } = active.stroke.snappedShape;
        const angleDeg = Math.abs((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI);
        if (!active.isArrowMode && (angleDeg <= 5.5 || Math.abs(180 - angleDeg) <= 5.5)) {
          y2 = y1;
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

    if (!active.snapped) {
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
      const erased = eraserRef.current.erasedIds;
      eraserRef.current = null;
      onStatusHint(null);
      if (erased.size > 0) {
        onEraseStrokes(erased);
      }
    }

    const active = activeStrokeRef.current;
    if (active && active.pointerId === e.pointerId) {
      clearDwellTimer();
      activeStrokeRef.current = null;
      onStatusHint(null);

      // Ignore tiny zero-length arrow clicks
      const shape = active.stroke.snappedShape;
      const validArrow = !shape || Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) >= 12;
      if (validArrow && active.stroke.points.length > 0) {
        onCommitStroke(active.stroke);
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

  // Subtle scalable desk dot-grid gives effortless spatial awareness in blank margins
  const gridStep = Math.max(14, 28 * camera.scale);
  const deskGridStyle: React.CSSProperties = {
    backgroundImage: `radial-gradient(circle, var(--desk-dot) 1.15px, transparent 1.15px)`,
    backgroundSize: `${gridStep}px ${gridStep}px`,
    backgroundPosition: `${camera.x % gridStep}px ${camera.y % gridStep}px`,
  };

  const cursorMode = isPanning
    ? "grabbing"
    : spacePressed || activeTool === "hand"
      ? "grab"
      : activeTool === "eraser"
        ? "eraser"
        : "draw";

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
      {/* Document Layer (positioned PageFrames on the 2D canvas) */}
      <div
        className="canvas-world"
        style={{
          transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale})`,
        }}
      >
        {frames.map((frame) => (
          <div
            key={frame.id}
            className={`paper-frame ${boardMode === "freeform" ? "paper-frame--freeform" : ""}`}
            style={{
              left: frame.x,
              top: frame.y,
              width: frame.width,
              height: frame.height,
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
            <DemoPageContent pageIndex={frame.index} />
          </div>
        ))}
      </div>

      {/* Committed High-DPI Ink Canvas */}
      <canvas ref={committedCanvasRef} className="ink-layer ink-layer--committed" />

      {/* Low-Latency Active Wet Ink Canvas (desynchronized: true) */}
      <canvas ref={wetCanvasRef} className="ink-layer ink-layer--wet" />
    </div>
  );
};
