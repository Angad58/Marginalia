import React, { useEffect, useRef } from "react";
import type { InkStroke } from "@marginalia/shared";
import { renderLocalInkCanvas } from "../ink/strokeRenderer";
import type { ThemeMode } from "../state/studioState";

interface MiniInkPadProps {
  strokes: InkStroke[];
  onAddStroke: (stroke: InkStroke) => void;
  inkColor: string;
  theme: ThemeMode;
  /** When true, mouse drags also draw ink; HP Pen ALWAYS writes directly on contact */
  mouseDrawEnabled: boolean;
  children: React.ReactNode;
}

function makeStrokeId(): string {
  return `nink-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Dual-input container for Margin Callouts and Sticky Notes:
 * - HP Pen touching anywhere on the body immediately writes smooth ink without toggling modes.
 * - Mouse clicks naturally focus the inner textarea for typing (or sketch when mouseDrawEnabled is on).
 */
export const MiniInkPad: React.FC<MiniInkPadProps> = ({
  strokes,
  onAddStroke,
  inkColor,
  theme,
  mouseDrawEnabled,
  children,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef<{
    pointerId: number;
    stroke: InkStroke;
    startTime: number;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderLocalInkCanvas(canvas, strokes, theme);
  }, [strokes, theme]);

  const handlePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const allowDraw = e.pointerType === "pen" || (mouseDrawEnabled && e.button === 0);
    if (!allowDraw) return;

    e.preventDefault();
    e.stopPropagation();
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    wrap.setPointerCapture(e.pointerId);

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.clientWidth / Math.max(1, rect.width);
    const scaleY = canvas.clientHeight / Math.max(1, rect.height);
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    const now = performance.now();
    const stroke: InkStroke = {
      id: makeStrokeId(),
      space: "world",
      tool: "fine-pen",
      color: inkColor,
      size: 2.2,
      opacity: 0.9,
      points: [
        {
          x,
          y,
          pressure: e.pointerType === "pen" ? Math.max(0.2, e.pressure || 0.5) : 0.5,
          tiltX: e.tiltX || 0,
          tiltY: e.tiltY || 0,
          t: 0,
        },
      ],
      createdAt: new Date().toISOString(),
    };

    activeRef.current = { pointerId: e.pointerId, stroke, startTime: now };
    renderLocalInkCanvas(canvas, [...strokes, stroke], theme);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = activeRef.current;
    const canvas = canvasRef.current;
    if (!active || active.pointerId !== e.pointerId || !canvas) return;

    e.stopPropagation();
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.clientWidth / Math.max(1, rect.width);
    const scaleY = canvas.clientHeight / Math.max(1, rect.height);
    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];

    for (const ce of coalesced) {
      const x = (ce.clientX - rect.left) * scaleX;
      const y = (ce.clientY - rect.top) * scaleY;
      active.stroke.points.push({
        x,
        y,
        pressure: ce.pointerType === "pen" ? Math.max(0.2, ce.pressure || 0.5) : 0.5,
        tiltX: ce.tiltX || 0,
        tiltY: ce.tiltY || 0,
        t: Math.max(0, performance.now() - active.startTime),
      });
    }

    renderLocalInkCanvas(canvas, [...strokes, active.stroke], theme);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = activeRef.current;
    const wrap = wrapRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    e.stopPropagation();
    if (wrap && wrap.hasPointerCapture(e.pointerId)) {
      wrap.releasePointerCapture(e.pointerId);
    }
    activeRef.current = null;
    if (active.stroke.points.length > 0) {
      onAddStroke(active.stroke);
    }
  };

  return (
    <div
      ref={wrapRef}
      className="callout-body"
      style={{ cursor: mouseDrawEnabled ? "crosshair" : undefined }}
      onPointerDownCapture={handlePointerDownCapture}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {children}
      <canvas ref={canvasRef} className="mini-ink-pad" />
    </div>
  );
};
