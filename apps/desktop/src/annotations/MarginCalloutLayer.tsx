import React, { useMemo, useRef, useState } from "react";
import { Eraser, GripHorizontal, PenTool, Trash2 } from "lucide-react";
import {
  computeElasticArrowPath,
  type CameraState,
  type InkStroke,
  type MarginCallout,
  type PageFrame,
  type Rect,
  type TextHighlight,
} from "@marginalia/shared";
import { MiniInkPad } from "./MiniInkPad";
import type { ThemeMode } from "../state/studioState";

interface MarginCalloutLayerProps {
  callouts: MarginCallout[];
  highlights: TextHighlight[];
  frames: PageFrame[];
  camera: CameraState;
  theme: ThemeMode;
  inkColor: string;
  onUpdateCallout: (id: string, patch: Partial<MarginCallout>) => void;
  onDeleteCallout: (id: string) => void;
}

export const MarginCalloutLayer: React.FC<MarginCalloutLayerProps> = ({
  callouts,
  highlights,
  frames,
  camera,
  theme,
  inkColor,
  onUpdateCallout,
  onDeleteCallout,
}) => {
  const [sketchCardIds, setSketchCardIds] = useState<Set<string>>(() => new Set());
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origOffsetX: number;
    origOffsetY: number;
    frameWidth: number;
    cardWidth: number;
  } | null>(null);

  const framesById = useMemo(() => new Map(frames.map((f) => [f.id, f])), [frames]);
  const highlightsById = useMemo(() => new Map(highlights.map((h) => [h.id, h])), [highlights]);

  const computeCardWorldRect = (callout: MarginCallout, frame: PageFrame): Rect => {
    const x =
      callout.side === "right"
        ? frame.x + frame.width + callout.cardOffset.x
        : frame.x - callout.width - callout.cardOffset.x;
    const y = frame.y + callout.cardOffset.y;
    return { x, y, width: callout.width, height: callout.height };
  };

  const computeAnchorWorldRect = (callout: MarginCallout, frame: PageFrame): Rect => {
    if (callout.anchorId) {
      const hl = highlightsById.get(callout.anchorId);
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
      x: frame.x + callout.anchorPoint.x - 4,
      y: frame.y + callout.anchorPoint.y - 4,
      width: 8,
      height: 8,
    };
  };

  const toggleSketch = (id: string) => {
    setSketchCardIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDragStart = (
    callout: MarginCallout,
    frame: PageFrame,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      id: callout.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origOffsetX: callout.cardOffset.x,
      origOffsetY: callout.cardOffset.y,
      frameWidth: frame.width,
      cardWidth: callout.width,
    };
  };

  const handleDragMove = (
    callout: MarginCallout,
    frame: PageFrame,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== callout.id || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const dxWorld = (e.clientX - drag.startClientX) / camera.scale;
    const dyWorld = (e.clientY - drag.startClientY) / camera.scale;

    // Calculate absolute world X of card center so dragging across the page smoothly flips left/right margin!
    const origWorldX =
      callout.side === "right"
        ? frame.x + frame.width + drag.origOffsetX
        : frame.x - callout.width - drag.origOffsetX;
    const nextWorldX = origWorldX + dxWorld;
    const cardCenterX = nextWorldX + callout.width / 2;
    const pageCenterX = frame.x + frame.width / 2;

    if (cardCenterX >= pageCenterX) {
      const rightGap = Math.max(18, nextWorldX - (frame.x + frame.width));
      onUpdateCallout(callout.id, {
        side: "right",
        cardOffset: { x: rightGap, y: drag.origOffsetY + dyWorld },
        updatedAt: new Date().toISOString(),
      });
    } else {
      const leftGap = Math.max(18, frame.x - (nextWorldX + callout.width));
      onUpdateCallout(callout.id, {
        side: "left",
        cardOffset: { x: leftGap, y: drag.origOffsetY + dyWorld },
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      e.stopPropagation();
      dragRef.current = null;
    }
  };

  return (
    <>
      {/* Full-viewport live elastic curved connector arrows */}
      <svg className="callout-arrows-svg" aria-hidden="true">
        {callouts.map((callout) => {
          const frame = framesById.get(callout.pageId);
          if (!frame) return null;

          const cardWorld = computeCardWorldRect(callout, frame);
          const anchorWorld = computeAnchorWorldRect(callout, frame);

          const cardScreen: Rect = {
            x: cardWorld.x * camera.scale + camera.x,
            y: cardWorld.y * camera.scale + camera.y,
            width: cardWorld.width * camera.scale,
            height: cardWorld.height * camera.scale,
          };
          const anchorScreen: Rect = {
            x: anchorWorld.x * camera.scale + camera.x,
            y: anchorWorld.y * camera.scale + camera.y,
            width: anchorWorld.width * camera.scale,
            height: anchorWorld.height * camera.scale,
          };

          const geo = computeElasticArrowPath(anchorScreen, cardScreen);
          const [tip, leftWing, rightWing] = geo.arrowHeadPoints;
          const pointsStr = `${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${leftWing.x.toFixed(1)},${leftWing.y.toFixed(1)} ${rightWing.x.toFixed(1)},${rightWing.y.toFixed(1)}`;

          return (
            <g key={callout.id} className="callout-arrow-group">
              <circle
                cx={geo.start.x}
                cy={geo.start.y}
                r={3}
                fill="var(--accent)"
                opacity={0.75}
              />
              <path
                d={geo.pathD}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={1.75}
                strokeLinecap="round"
                opacity={0.78}
              />
              <polygon points={pointsStr} fill="var(--accent)" opacity={0.88} />
            </g>
          );
        })}
      </svg>

      {/* Margin Callout Cards positioned in blank margin space */}
      <div className="annotation-overlay-layer">
        {callouts.map((callout) => {
          const frame = framesById.get(callout.pageId);
          if (!frame) return null;

          const worldRect = computeCardWorldRect(callout, frame);
          const screenLeft = worldRect.x * camera.scale + camera.x;
          const screenTop = worldRect.y * camera.scale + camera.y;
          const screenWidth = worldRect.width * camera.scale;
          const screenMinHeight = worldRect.height * camera.scale;
          const sketchMode = sketchCardIds.has(callout.id);

          return (
            <div
              key={callout.id}
              className="margin-callout-card"
              style={{
                left: screenLeft,
                top: screenTop,
                width: screenWidth,
                minHeight: screenMinHeight,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                className="margin-callout-inner"
                style={{
                  width: worldRect.width,
                  minHeight: worldRect.height,
                  zoom: camera.scale,
                }}
              >
                <div
                  className="callout-header"
                  title="Drag to move anywhere in the left or right margin"
                  onPointerDown={(e) => handleDragStart(callout, frame, e)}
                  onPointerMove={(e) => handleDragMove(callout, frame, e)}
                  onPointerUp={handleDragEnd}
                  onPointerCancel={handleDragEnd}
                >
                  <span className="callout-label">
                    <GripHorizontal size={13} />
                    <span>Margin Note</span>
                  </span>
                  <div className="callout-actions" onPointerDown={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`card-icon-btn ${sketchMode ? "card-icon-btn--active" : ""}`}
                      title={
                        sketchMode
                          ? "Switch back to typing (HP Pen always writes)"
                          : "Draw with mouse inside this note (HP Pen always writes)"
                      }
                      onClick={() => toggleSketch(callout.id)}
                    >
                      <PenTool size={12} />
                    </button>
                    {callout.inkStrokes.length > 0 && (
                      <button
                        type="button"
                        className="card-icon-btn"
                        title="Clear handwriting on this note"
                        onClick={() =>
                          onUpdateCallout(callout.id, {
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
                      className="card-icon-btn"
                      title="Delete margin note"
                      onClick={() => onDeleteCallout(callout.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <MiniInkPad
                  strokes={callout.inkStrokes}
                  inkColor={inkColor}
                  theme={theme}
                  mouseDrawEnabled={sketchMode}
                  onAddStroke={(stroke: InkStroke) =>
                    onUpdateCallout(callout.id, {
                      inkStrokes: [...callout.inkStrokes, stroke],
                      updatedAt: new Date().toISOString(),
                    })
                  }
                >
                  <textarea
                    className="callout-textarea"
                    placeholder="Write a margin note… (or handwrite with HP Pen)"
                    value={callout.typedText}
                    rows={3}
                    onChange={(e) =>
                      onUpdateCallout(callout.id, {
                        typedText: e.target.value,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                  />
                </MiniInkPad>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
};
