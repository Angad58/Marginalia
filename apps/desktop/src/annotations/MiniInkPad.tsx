import React, { useEffect, useRef, useState } from "react";
import type { InkStroke } from "@marginalia/shared";
import { renderLocalInkCanvas } from "../ink/strokeRenderer";
import type { ThemeMode } from "../state/studioState";

interface MiniInkPadProps {
  strokes: InkStroke[];
  onChangeStrokes: (next: InkStroke[]) => void;
  inkColor: string;
  theme: ThemeMode;
  zoomScale?: number;
  /** True when user explicitly toggles Pencil mode on the note card */
  pencilModeActive: boolean;
  children: React.ReactNode;
}

function makeStrokeId(): string {
  return `nink-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function hitTestLocalStroke(x: number, y: number, stroke: InkStroke, radius = 10): boolean {
  const pts = stroke.points;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (Math.hypot(p.x - x, p.y - y) <= radius) return true;
  }
  return false;
}

/**
 * Rock-solid dual-input surface for Margin Callouts and Sticky Notes:
 * - Uses touch-action: none across the entire surface so Windows/WebView2 never fires
 *   pointercancel when an HP pen touches or writes over the textarea.
 * - Automatically raises the interactive ink layer the instant an HP pen hovers or contacts
 *   the card (or whenever Pencil mode is toggled on for mouse writing).
 * - Supports HP pen barrel/tail stroke erasing right inside the note.
 * - Re-renders crisply on resize via ResizeObserver so strokes never vanish when resizing.
 */
export const MiniInkPad: React.FC<MiniInkPadProps> = React.memo(({
  strokes,
  onChangeStrokes,
  inkColor,
  theme,
  zoomScale = 1,
  pencilModeActive,
  children,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const zoomScaleRef = useRef(zoomScale);
  zoomScaleRef.current = zoomScale;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const drawRafRef = useRef<number | null>(null);

  const [penHovering, setPenHovering] = useState(false);

  const activeRef = useRef<{
    pointerId: number;
    mode: "draw" | "erase";
    stroke: InkStroke | null;
    erasedIds: Set<string>;
    startTime: number;
  } | null>(null);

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
    if (e.pointerType === "pen") {
      setPenHovering(true);
    }
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "pen" && !activeRef.current) {
      setPenHovering(false);
    }
  };

  const handlePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const isPen = e.pointerType === "pen";
    const allowDraw = isPen || (pencilModeActive && e.button === 0);
    if (!allowDraw) return;

    e.preventDefault();
    e.stopPropagation();

    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    // Blur any focused textarea so Windows touch keyboard / cursor never interferes with ink
    if (document.activeElement instanceof HTMLElement && wrap.contains(document.activeElement)) {
      document.activeElement.blur();
    }

    try {
      wrap.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback if pointer capture is rejected
    }

    const { x, y } = toCanvasLocal(e, canvas);
    const tailOrBarrelErase = isPen && ((e.buttons & 32) !== 0 || (e.buttons & 2) !== 0);

    if (tailOrBarrelErase) {
      const erasedIds = new Set<string>();
      for (const s of strokesRef.current) {
        if (hitTestLocalStroke(x, y, s, 11)) erasedIds.add(s.id);
      }
      activeRef.current = {
        pointerId: e.pointerId,
        mode: "erase",
        stroke: null,
        erasedIds,
        startTime: performance.now(),
      };
      if (erasedIds.size > 0) {
        redraw(strokesRef.current.filter((s) => !erasedIds.has(s.id)));
      }
      return;
    }

    const now = performance.now();
    const stroke: InkStroke = {
      id: makeStrokeId(),
      space: "world",
      tool: "fine-pen",
      color: inkColor,
      size: 2.3,
      opacity: 0.92,
      points: [
        {
          x,
          y,
          pressure: isPen ? Math.max(0.22, e.pressure > 0 ? e.pressure : 0.55) : 0.52,
          tiltX: isPen ? e.tiltX || 0 : 0,
          tiltY: isPen ? e.tiltY || 0 : 0,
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

    if (active.mode === "erase") {
      let changed = false;
      for (const ce of coalesced) {
        const { x, y } = toCanvasLocal(ce, canvas);
        for (const s of strokesRef.current) {
          if (!active.erasedIds.has(s.id) && hitTestLocalStroke(x, y, s, 11)) {
            active.erasedIds.add(s.id);
            changed = true;
          }
        }
      }
      if (changed) {
        redraw(strokesRef.current.filter((s) => !active.erasedIds.has(s.id)));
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
          pressure: ce.pointerType === "pen" ? Math.max(0.22, ce.pressure > 0 ? ce.pressure : 0.55) : 0.52,
          tiltX: ce.pointerType === "pen" ? ce.tiltX || 0 : 0,
          tiltY: ce.pointerType === "pen" ? ce.tiltY || 0 : 0,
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
    if (e.pointerType === "pen") {
      setPenHovering(false);
    }

    if (active.mode === "erase") {
      if (active.erasedIds.size > 0) {
        onChangeStrokes(strokesRef.current.filter((s) => !active.erasedIds.has(s.id)));
      }
      return;
    }

    if (active.stroke && active.stroke.points.length > 0) {
      onChangeStrokes([...strokesRef.current, active.stroke]);
    }
  };

  const inkOverlayActive = pencilModeActive || penHovering;

  return (
    <div
      ref={wrapRef}
      className={`callout-body ${inkOverlayActive ? "callout-body--pencil" : ""}`}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onPointerDownCapture={handlePointerDownCapture}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
    >
      {children}
      <canvas
        ref={canvasRef}
        className={`mini-ink-pad ${inkOverlayActive ? "mini-ink-pad--interactive" : ""}`}
      />
    </div>
  );
});
