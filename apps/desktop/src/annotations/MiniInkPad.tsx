import React, { useEffect, useRef, useState } from "react";
import {
  computeZoomAdjustedStrokeSize,
  eraseStrokePartial,
  type CameraState,
  type InkStroke,
  type InkToolKind,
} from "@marginalia/shared";
import { renderLocalInkCanvas } from "../ink/strokeRenderer";
import type { ActiveTool, EraserMode, PencilMode, ThemeMode } from "../state/studioState";

interface MiniInkPadProps {
  strokes: InkStroke[];
  onChangeStrokes: (next: InkStroke[]) => void;
  activeTool: ActiveTool;
  pencilMode: PencilMode;
  inkColor: string;
  strokeSize: number;
  eraserMode: EraserMode;
  eraserSize: number;
  barrelAction: "erase" | "pan";
  theme: ThemeMode;
  cameraRef: React.MutableRefObject<CameraState>;
  /** Debounced zoom scale for crisp HiDPI bitmap allocation without mid-zoom lag */
  zoomScale?: number;
  typedText: string;
  onChangeTypedText: (text: string) => void;
}

function makeStrokeId(): string {
  return `nink-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function hitTestLocalStroke(x: number, y: number, stroke: InkStroke, radius = 10): boolean {
  const pts = stroke.points;
  const threshold = radius + stroke.size * 0.55;
  if (pts.length === 1) {
    return Math.hypot(pts[0]!.x - x, pts[0]!.y - y) <= threshold;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lenSq));
    if (Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)) <= threshold) {
      return true;
    }
  }
  return false;
}

/**
 * Tactile dual-input surface for Sticky Notes:
 * - NO per-sticky pen toggle!
 * - By default, the `<textarea>` is `readOnly` & `pointer-events: none` so touching a sticky note
 *   with an HP Pen NEVER triggers Windows 11 Handwriting-to-Text (`Write anywhere`) — pen always
 *   draws cleanly using the global pencil mode, color, and zoom-aware stroke width (min 1.4px).
 * - Clicking with a mouse focuses the `<textarea>` for keyboard typing (and blurs automatically
 *   on blur or when the pen approaches).
 * - When the global Keyboard / Text Box (`T`) tool is active, the `<textarea>` IS editable on pen
 *   contact so Windows Pen-to-Text works intentionally inside the sticky note too.
 * - Global Eraser (`E`) AND HP Pen tail/barrel eraser work directly on sticky note ink in BOTH
 *   Whole-Stroke (default) and Partial Eraser modes!
 */
export const MiniInkPad: React.FC<MiniInkPadProps> = React.memo(({
  strokes,
  onChangeStrokes,
  activeTool,
  pencilMode,
  inkColor,
  strokeSize,
  eraserMode,
  eraserSize,
  barrelAction,
  theme,
  cameraRef,
  zoomScale = 1,
  typedText,
  onChangeTypedText,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const zoomScaleRef = useRef(zoomScale);
  zoomScaleRef.current = zoomScale;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const drawRafRef = useRef<number | null>(null);

  const [mouseTyping, setMouseTyping] = useState(false);

  const activeRef = useRef<{
    pointerId: number;
    mode: "draw" | "erase-stroke" | "erase-partial";
    stroke: InkStroke | null;
    erasedIds: Set<string>;
    workingStrokes: InkStroke[];
    changed: boolean;
    startTime: number;
  } | null>(null);

  const isGlobalTextBox = activeTool === "textbox";
  const isGlobalEraser = activeTool === "eraser";
  // Keep textarea completely non-editable unless mouse-typing OR global Keyboard/Pen-to-Text tool is active!
  const typingEnabled = (mouseTyping && !isGlobalEraser) || isGlobalTextBox;

  // Exit mouse typing automatically if user switches to Eraser
  useEffect(() => {
    if (isGlobalEraser && mouseTyping) {
      setMouseTyping(false);
      textareaRef.current?.blur();
    }
  }, [isGlobalEraser, mouseTyping]);

  const redraw = (list: InkStroke[], useCache = true) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderLocalInkCanvas(canvas, list, themeRef.current, zoomScaleRef.current, useCache);
  };

  useEffect(() => {
    redraw(strokes, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, theme, zoomScale]);

  // Mount ResizeObserver ONCE — never re-subscribe on zoom changes!
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => {
      redraw(strokesRef.current, true);
    });
    obs.observe(canvas);
    return () => {
      obs.disconnect();
      if (drawRafRef.current !== null) {
        window.cancelAnimationFrame(drawRafRef.current);
        drawRafRef.current = null;
      }
    };
  }, []);

  const toCanvasLocal = (e: PointerEvent | React.PointerEvent, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.clientWidth / Math.max(1, rect.width);
    const scaleY = canvas.clientHeight / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    // Immediately lock textarea the instant a pen hovers so Windows DirectInk NEVER hijacks it!
    if (e.pointerType === "pen" && !isGlobalTextBox && mouseTyping) {
      setMouseTyping(false);
      textareaRef.current?.blur();
    }
  };

  const handlePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const isPen = e.pointerType === "pen";
    const isMouse = e.pointerType === "mouse";

    // Global Keyboard / Pen-to-Text tool: let pen & mouse focus and write into the textarea natively!
    if (isGlobalTextBox) {
      e.stopPropagation();
      return;
    }

    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const tailEraser = isPen && (e.buttons & 32) !== 0;
    const barrelErase = isPen && barrelAction === "erase" && (e.buttons & 2) !== 0;
    const wantsErase =
      tailEraser || barrelErase || (isGlobalEraser && (isPen || (isMouse && e.button === 0)));

    // Mouse click (when NOT using global Eraser) -> enable keyboard typing inside this sticky note!
    if (isMouse && !wantsErase) {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (!mouseTyping) {
        setMouseTyping(true);
        window.requestAnimationFrame(() => {
          textareaRef.current?.focus();
        });
      }
      return;
    }

    // Pen contact (or Mouse with global Eraser): NEVER focus textarea, ALWAYS draw or erase!
    if (!isPen && !wantsErase) return;

    e.preventDefault();
    e.stopPropagation();

    if (mouseTyping) {
      setMouseTyping(false);
    }
    if (document.activeElement instanceof HTMLElement && wrap.contains(document.activeElement)) {
      document.activeElement.blur();
    }

    try {
      wrap.setPointerCapture(e.pointerId);
    } catch {
      // Safe ignore
    }

    const { x, y } = toCanvasLocal(e, canvas);
    const localEraseRadius = Math.max(5, eraserSize / Math.max(0.6, cameraRef.current.scale));

    if (wantsErase) {
      if (eraserMode === "partial") {
        let changed = false;
        const nextList: InkStroke[] = [];
        for (const s of strokesRef.current) {
          const res = eraseStrokePartial(s, x, y, localEraseRadius);
          if (res.hit) changed = true;
          nextList.push(...res.replacementStrokes);
        }
        activeRef.current = {
          pointerId: e.pointerId,
          mode: "erase-partial",
          stroke: null,
          erasedIds: new Set(),
          workingStrokes: nextList,
          changed,
          startTime: performance.now(),
        };
        if (changed) {
          redraw(nextList, true);
        }
      } else {
        const erasedIds = new Set<string>();
        for (const s of strokesRef.current) {
          if (hitTestLocalStroke(x, y, s, localEraseRadius)) erasedIds.add(s.id);
        }
        activeRef.current = {
          pointerId: e.pointerId,
          mode: "erase-stroke",
          stroke: null,
          erasedIds,
          workingStrokes: strokesRef.current,
          changed: erasedIds.size > 0,
          startTime: performance.now(),
        };
        if (erasedIds.size > 0) {
          redraw(strokesRef.current.filter((s) => !erasedIds.has(s.id)), true);
        }
      }
      return;
    }

    // Drawing with Pen on Sticky Note using global pencil tool, color, and zoom-clarity-aware stroke width (min 1.4px)!
    const inkTool: InkToolKind =
      activeTool === "highlighter"
        ? "highlighter"
        : pencilMode === "thin"
          ? "fine-pen"
          : "pencil";
    const effectiveSize = computeZoomAdjustedStrokeSize(strokeSize, cameraRef.current.scale);
    const now = performance.now();

    const stroke: InkStroke = {
      id: makeStrokeId(),
      space: "world",
      tool: inkTool,
      color: inkColor,
      size: effectiveSize,
      opacity: inkTool === "highlighter" ? 0.36 : inkTool === "pencil" ? 0.78 : 0.9,
      points: [
        {
          x,
          y,
          pressure: Math.max(0.2, e.pressure > 0 ? e.pressure : 0.54),
          tiltX: e.tiltX || 0,
          tiltY: e.tiltY || 0,
          t: 0,
        },
      ],
      createdAt: new Date().toISOString(),
    };

    activeRef.current = {
      pointerId: e.pointerId,
      mode: "draw",
      stroke,
      erasedIds: new Set(),
      workingStrokes: strokesRef.current,
      changed: true,
      startTime: now,
    };
    redraw([...strokesRef.current, stroke], false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = activeRef.current;
    const canvas = canvasRef.current;
    if (!active || active.pointerId !== e.pointerId || !canvas) return;

    e.preventDefault();
    e.stopPropagation();

    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    const localEraseRadius = Math.max(5, eraserSize / Math.max(0.6, cameraRef.current.scale));

    if (active.mode === "erase-stroke") {
      let stepChanged = false;
      for (const ce of coalesced) {
        const { x, y } = toCanvasLocal(ce, canvas);
        for (const s of strokesRef.current) {
          if (!active.erasedIds.has(s.id) && hitTestLocalStroke(x, y, s, localEraseRadius)) {
            active.erasedIds.add(s.id);
            active.changed = true;
            stepChanged = true;
          }
        }
      }
      if (stepChanged) {
        redraw(strokesRef.current.filter((s) => !active.erasedIds.has(s.id)), true);
      }
      return;
    }

    if (active.mode === "erase-partial") {
      let stepChanged = false;
      let working = active.workingStrokes;
      for (const ce of coalesced) {
        const { x, y } = toCanvasLocal(ce, canvas);
        let passHit = false;
        const nextList: InkStroke[] = [];
        for (const s of working) {
          const res = eraseStrokePartial(s, x, y, localEraseRadius);
          if (res.hit) passHit = true;
          nextList.push(...res.replacementStrokes);
        }
        if (passHit) {
          working = nextList;
          stepChanged = true;
          active.changed = true;
        }
      }
      if (stepChanged) {
        active.workingStrokes = working;
        if (drawRafRef.current === null) {
          drawRafRef.current = window.requestAnimationFrame(() => {
            drawRafRef.current = null;
            if (activeRef.current?.mode === "erase-partial") {
              redraw(activeRef.current.workingStrokes, true);
            }
          });
        }
      }
      return;
    }

    if (!active.stroke) return;
    for (const ce of coalesced) {
      const { x, y } = toCanvasLocal(ce, canvas);
      const prev = active.stroke.points[active.stroke.points.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y) >= 0.7) {
        active.stroke.points.push({
          x,
          y,
          pressure: Math.max(0.2, ce.pressure > 0 ? ce.pressure : 0.54),
          tiltX: ce.tiltX || 0,
          tiltY: ce.tiltY || 0,
          t: Math.max(0, performance.now() - active.startTime),
        });
      }
    }
    if (drawRafRef.current === null) {
      drawRafRef.current = window.requestAnimationFrame(() => {
        drawRafRef.current = null;
        const cur = activeRef.current;
        if (cur?.stroke) {
          redraw([...strokesRef.current, cur.stroke], false);
        }
      });
    }
  };

  const finishStroke = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = activeRef.current;
    const wrap = wrapRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    e.stopPropagation();
    if (wrap && wrap.hasPointerCapture(e.pointerId)) {
      wrap.releasePointerCapture(e.pointerId);
    }
    activeRef.current = null;

    if (active.mode === "erase-stroke") {
      if (active.erasedIds.size > 0) {
        onChangeStrokes(strokesRef.current.filter((s) => !active.erasedIds.has(s.id)));
      }
      return;
    }

    if (active.mode === "erase-partial") {
      if (active.changed) {
        onChangeStrokes(active.workingStrokes);
      }
      return;
    }

    if (active.stroke && active.stroke.points.length > 0) {
      onChangeStrokes([...strokesRef.current, active.stroke]);
    }
  };

  return (
    <div
      ref={wrapRef}
      className={`callout-body ${!typingEnabled ? "callout-body--pencil" : ""} ${isGlobalEraser ? "callout-body--eraser" : ""}`}
      onPointerEnter={handlePointerEnter}
      onPointerDownCapture={handlePointerDownCapture}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
    >
      <textarea
        ref={textareaRef}
        className="sticky-textarea"
        readOnly={!typingEnabled}
        tabIndex={typingEnabled ? 0 : -1}
        placeholder={
          strokes.length > 0
            ? ""
            : isGlobalTextBox
              ? "Write with pen or type…"
              : "Click to type or write with pencil"
        }
        value={typedText}
        onBlur={() => setMouseTyping(false)}
        onChange={(e) => onChangeTypedText(e.target.value)}
      />
      <canvas
        ref={canvasRef}
        className={`mini-ink-pad ${!typingEnabled ? "mini-ink-pad--interactive" : ""}`}
      />
    </div>
  );
});
