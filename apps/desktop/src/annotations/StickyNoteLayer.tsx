import React, { useMemo, useRef, useState } from "react";
import { Eraser, Link2, Minimize2, PenTool, Pin, Trash2, Unlink2 } from "lucide-react";
import {
  computeElasticArrowPath,
  findPageAtWorldPoint,
  type CameraState,
  type InkStroke,
  type PageFrame,
  type Rect,
  type StickyAnchor,
  type StickyColor,
  type StickyNote,
  type TextHighlight,
} from "@marginalia/shared";
import { computeVelocityTilt } from "../motion/motionEngine";
import { STICKY_PALETTE, type ThemeMode } from "../state/studioState";
import { MiniInkPad } from "./MiniInkPad";

interface StickyNoteLayerProps {
  stickies: StickyNote[];
  highlights: TextHighlight[];
  frames: PageFrame[];
  camera: CameraState;
  theme: ThemeMode;
  inkColor: string;
  linkingStickyId: string | null;
  onToggleLinkMode: (stickyId: string) => void;
  onUpdateSticky: (id: string, patch: Partial<StickyNote>) => void;
  onDeleteSticky: (id: string) => void;
}

const STICKY_COLORS: StickyColor[] = ["butter", "sage", "blush", "sky", "cream"];

export const StickyNoteLayer: React.FC<StickyNoteLayerProps> = ({
  stickies,
  highlights,
  frames,
  camera,
  theme,
  inkColor,
  linkingStickyId,
  onToggleLinkMode,
  onUpdateSticky,
  onDeleteSticky,
}) => {
  const [sketchIds, setSketchIds] = useState<Set<string>>(() => new Set());
  const [dragTilt, setDragTilt] = useState<{ id: string; deg: number } | null>(null);
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    lastClientX: number;
    origWorldX: number;
    origWorldY: number;
    moved: boolean;
  } | null>(null);

  const resizeRef = useRef<{
    id: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const framesById = useMemo(() => new Map(frames.map((f) => [f.id, f])), [frames]);
  const highlightsById = useMemo(() => new Map(highlights.map((h) => [h.id, h])), [highlights]);

  const getStickyWorldPos = (sticky: StickyNote): { x: number; y: number } => {
    if (sticky.space === "page" && sticky.pageId) {
      const frame = framesById.get(sticky.pageId);
      if (frame) {
        return { x: frame.x + sticky.x, y: frame.y + sticky.y };
      }
    }
    return { x: sticky.x, y: sticky.y };
  };

  const computeAnchorWorldRect = (anchor: StickyAnchor, frame: PageFrame): Rect => {
    if (anchor.highlightId) {
      const hl = highlightsById.get(anchor.highlightId);
      if (hl && hl.rects.length > 0) {
        const first = hl.rects[0]!;
        let minX = first.x;
        let minY = first.y;
        let maxX = first.x + first.width;
        let maxY = first.y + first.height;
        for (const r of hl.rects) {
          minX = Math.min(minX, r.x);
          minY = Math.min(minY, r.y);
          maxX = Math.max(maxX, r.x + r.width);
          maxY = Math.max(maxY, r.y + r.height);
        }
        return {
          x: frame.x + minX,
          y: frame.y + minY,
          width: maxX - minX,
          height: maxY - minY,
        };
      }
    }
    return {
      x: frame.x + anchor.point.x - 4,
      y: frame.y + anchor.point.y - 4,
      width: 8,
      height: 8,
    };
  };

  const toggleSketch = (id: string) => {
    setSketchIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDragStart = (sticky: StickyNote, e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const worldPos = getStickyWorldPos(sticky);
    dragRef.current = {
      id: sticky.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      lastClientX: e.clientX,
      origWorldX: worldPos.x,
      origWorldY: worldPos.y,
      moved: false,
    };
  };

  const handleDragMove = (sticky: StickyNote, e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== sticky.id || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const vx = e.clientX - drag.lastClientX;
    drag.lastClientX = e.clientX;
    setDragTilt({ id: sticky.id, deg: computeVelocityTilt(vx, 3.0) });

    const dxScreen = e.clientX - drag.startClientX;
    const dyScreen = e.clientY - drag.startClientY;
    if (Math.hypot(dxScreen, dyScreen) > 4) {
      drag.moved = true;
    }

    const nextWorldX = drag.origWorldX + dxScreen / camera.scale;
    const nextWorldY = drag.origWorldY + dyScreen / camera.scale;
    const centerWorldX = nextWorldX + sticky.width / 2;
    const centerWorldY = nextWorldY + sticky.height / 2;

    const hitPage = findPageAtWorldPoint(centerWorldX, centerWorldY, frames, 0);
    if (hitPage) {
      onUpdateSticky(sticky.id, {
        space: "page",
        pageId: hitPage.id,
        x: nextWorldX - hitPage.x,
        y: nextWorldY - hitPage.y,
        updatedAt: new Date().toISOString(),
      });
    } else {
      onUpdateSticky(sticky.id, {
        space: "world",
        pageId: undefined,
        x: nextWorldX,
        y: nextWorldY,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const handleDragEnd = (
    sticky: StickyNote,
    e: React.PointerEvent<HTMLElement>,
    wasFolded: boolean,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const didMove = drag.moved;
    dragRef.current = null;
    setDragTilt(null);
    if (wasFolded && !didMove) {
      onUpdateSticky(sticky.id, { folded: false, updatedAt: new Date().toISOString() });
    }
  };

  const handleResizeStart = (sticky: StickyNote, e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = {
      id: sticky.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origW: sticky.width,
      origH: sticky.height,
    };
  };

  const handleResizeMove = (sticky: StickyNote, e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeRef.current;
    if (!r || r.id !== sticky.id || r.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const nextW = Math.max(
      176,
      Math.min(440, r.origW + (e.clientX - r.startClientX) / camera.scale),
    );
    const nextH = Math.max(
      132,
      Math.min(440, r.origH + (e.clientY - r.startClientY) / camera.scale),
    );
    onUpdateSticky(sticky.id, {
      width: Math.round(nextW),
      height: Math.round(nextH),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleResizeEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizeRef.current?.pointerId === e.pointerId) {
      e.stopPropagation();
      resizeRef.current = null;
    }
  };

  return (
    <>
      {/* Live elastic curved connector arrows linking one or multiple lines to any Sticky Note */}
      <svg className="callout-arrows-svg" aria-hidden="true">
        {stickies.map((sticky) => {
          const anchors = sticky.anchors ?? [];
          if (anchors.length === 0) return null;

          const worldPos = getStickyWorldPos(sticky);
          const cardScreen: Rect = sticky.folded
            ? {
                x: worldPos.x * camera.scale + camera.x,
                y: worldPos.y * camera.scale + camera.y,
                width: 28,
                height: 28,
              }
            : {
                x: worldPos.x * camera.scale + camera.x,
                y: worldPos.y * camera.scale + camera.y,
                width: sticky.width * camera.scale,
                height: sticky.height * camera.scale,
              };

          return anchors.map((anchor) => {
            const frame = framesById.get(anchor.pageId);
            if (!frame) return null;

            const anchorWorld = computeAnchorWorldRect(anchor, frame);
            const anchorScreen: Rect = {
              x: anchorWorld.x * camera.scale + camera.x,
              y: anchorWorld.y * camera.scale + camera.y,
              width: anchorWorld.width * camera.scale,
              height: anchorWorld.height * camera.scale,
            };

            const geo = computeElasticArrowPath(anchorScreen, cardScreen);
            const [tip, leftWing, rightWing] = geo.arrowHeadPoints;
            const pointsStr = `${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${leftWing.x.toFixed(1)},${leftWing.y.toFixed(1)} ${rightWing.x.toFixed(1)},${rightWing.y.toFixed(1)}`;
            const isLinking = linkingStickyId === sticky.id;
            const opacity = sticky.folded ? 0.35 : isLinking ? 0.95 : 0.76;

            return (
              <g key={`${sticky.id}-${anchor.id}`} className="callout-arrow-group">
                <circle
                  cx={geo.start.x}
                  cy={geo.start.y}
                  r={3}
                  fill="var(--accent)"
                  opacity={opacity}
                />
                <path
                  d={geo.pathD}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={isLinking ? 2.1 : 1.7}
                  strokeLinecap="round"
                  opacity={opacity}
                />
                <polygon points={pointsStr} fill="var(--accent)" opacity={Math.min(1, opacity + 0.1)} />
              </g>
            );
          });
        })}
      </svg>

      {/* Unified Tactile Foldable Sticky Notes */}
      <div className="annotation-overlay-layer annotation-overlay-layer--stickies">
        {stickies.map((sticky) => {
          const palette = STICKY_PALETTE[sticky.color] ?? STICKY_PALETTE.butter;
          const worldPos = getStickyWorldPos(sticky);
          const screenLeft = worldPos.x * camera.scale + camera.x;
          const screenTop = worldPos.y * camera.scale + camera.y;
          const anchorCount = (sticky.anchors ?? []).length;
          const previewSnippet = sticky.typedText.trim()
            ? sticky.typedText.trim().slice(0, 64)
            : sticky.inkStrokes.length > 0
              ? "Handwritten note"
              : "Empty sticky note";

          if (sticky.folded) {
            return (
              <button
                key={sticky.id}
                type="button"
                className="sticky-folded-tab"
                style={{
                  left: screenLeft,
                  top: screenTop,
                  backgroundColor: palette.header,
                  borderColor: palette.border,
                  color: palette.text,
                }}
                title={`${previewSnippet}${anchorCount > 0 ? ` (${anchorCount} linked)` : ""} — Click to unfold, or drag to move`}
                onPointerDown={(e) => handleDragStart(sticky, e)}
                onPointerMove={(e) => handleDragMove(sticky, e)}
                onPointerUp={(e) => handleDragEnd(sticky, e, true)}
                onPointerCancel={(e) => handleDragEnd(sticky, e, false)}
              >
                <Pin size={13} />
              </button>
            );
          }

          const sketchMode = sketchIds.has(sticky.id);
          const isLinking = linkingStickyId === sticky.id;
          const isTilting = dragTilt?.id === sticky.id;
          const tiltDeg = isTilting ? dragTilt.deg : 0;

          return (
            <div
              key={sticky.id}
              className={`sticky-note-card ${isLinking ? "sticky-note-card--linking" : ""} ${isTilting ? "sticky-note-card--tilting" : ""}`}
              style={{
                left: screenLeft,
                top: screenTop,
                width: sticky.width * camera.scale,
                height: sticky.height * camera.scale,
                transform: tiltDeg !== 0 ? `rotate(${tiltDeg.toFixed(2)}deg)` : undefined,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                className="sticky-note-inner"
                style={{
                  width: sticky.width,
                  height: sticky.height,
                  zoom: camera.scale,
                  backgroundColor: palette.bg,
                  borderColor: isLinking ? "var(--accent)" : palette.border,
                  color: palette.text,
                }}
              >
                <div
                  className="sticky-header"
                  style={{ backgroundColor: palette.header }}
                  title="Drag anywhere over text or margins · Double-click to fold"
                  onPointerDown={(e) => handleDragStart(sticky, e)}
                  onPointerMove={(e) => handleDragMove(sticky, e)}
                  onPointerUp={(e) => handleDragEnd(sticky, e, false)}
                  onPointerCancel={(e) => handleDragEnd(sticky, e, false)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onUpdateSticky(sticky.id, {
                      folded: true,
                      updatedAt: new Date().toISOString(),
                    });
                  }}
                >
                  <div className="sticky-color-dots" onPointerDown={(e) => e.stopPropagation()}>
                    {STICKY_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`sticky-color-dot ${sticky.color === c ? "sticky-color-dot--active" : ""}`}
                        style={{ backgroundColor: STICKY_PALETTE[c].header }}
                        title={STICKY_PALETTE[c].label}
                        onClick={() =>
                          onUpdateSticky(sticky.id, {
                            color: c,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      />
                    ))}
                    {anchorCount > 0 && (
                      <span
                        className="sticky-link-count"
                        title={`${anchorCount} connected line${anchorCount > 1 ? "s" : ""}`}
                      >
                        {anchorCount}
                      </span>
                    )}
                  </div>

                  <div className="callout-actions" onPointerDown={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`card-icon-btn sticky-icon-btn ${isLinking ? "card-icon-btn--active" : ""}`}
                      title={
                        isLinking
                          ? "Click any underline, highlight, or line to connect (click again to cancel)"
                          : "Connect a line to this note (click, then click any line or underline)"
                      }
                      onClick={() => onToggleLinkMode(sticky.id)}
                    >
                      <Link2 size={12} />
                    </button>
                    {anchorCount > 0 && (
                      <button
                        type="button"
                        className="card-icon-btn sticky-icon-btn"
                        title="Disconnect all arrows (keep sticky standalone)"
                        onClick={() =>
                          onUpdateSticky(sticky.id, {
                            anchors: [],
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      >
                        <Unlink2 size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`card-icon-btn sticky-icon-btn ${sketchMode ? "card-icon-btn--active" : ""}`}
                      title={sketchMode ? "Switch to typing mode" : "Switch to pencil mode"}
                      onClick={() => toggleSketch(sticky.id)}
                    >
                      <PenTool size={12} />
                    </button>
                    {sticky.inkStrokes.length > 0 && (
                      <button
                        type="button"
                        className="card-icon-btn sticky-icon-btn"
                        title="Clear handwriting on sticky"
                        onClick={() =>
                          onUpdateSticky(sticky.id, {
                            inkStrokes: [],
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      >
                        <Eraser size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="card-icon-btn sticky-icon-btn"
                      title="Fold sticky into compact pinned tab"
                      onClick={() =>
                        onUpdateSticky(sticky.id, {
                          folded: true,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                    >
                      <Minimize2 size={12} />
                    </button>
                    <button
                      type="button"
                      className="card-icon-btn sticky-icon-btn"
                      title="Delete sticky note"
                      onClick={() => onDeleteSticky(sticky.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <MiniInkPad
                  strokes={sticky.inkStrokes}
                  inkColor={inkColor}
                  theme={theme}
                  zoomScale={camera.scale}
                  pencilModeActive={sketchMode}
                  onChangeStrokes={(nextStrokes: InkStroke[]) =>
                    onUpdateSticky(sticky.id, {
                      inkStrokes: nextStrokes,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                >
                  <textarea
                    className="sticky-textarea"
                    placeholder={
                      sticky.inkStrokes.length > 0 ? "" : "Write a note or write with pencil"
                    }
                    value={sticky.typedText}
                    onChange={(e) =>
                      onUpdateSticky(sticky.id, {
                        typedText: e.target.value,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                  />
                </MiniInkPad>

                <div
                  className="sticky-resize-handle"
                  title="Drag to resize sticky note"
                  onPointerDown={(e) => handleResizeStart(sticky, e)}
                  onPointerMove={(e) => handleResizeMove(sticky, e)}
                  onPointerUp={handleResizeEnd}
                  onPointerCancel={handleResizeEnd}
                />
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
};
