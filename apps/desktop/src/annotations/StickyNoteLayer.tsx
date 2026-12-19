import React, { useMemo, useRef, useState } from "react";
import { Eraser, Minimize2, PenTool, Pin, Trash2 } from "lucide-react";
import {
  findPageAtWorldPoint,
  type CameraState,
  type InkStroke,
  type PageFrame,
  type StickyColor,
  type StickyNote,
} from "@marginalia/shared";
import { STICKY_PALETTE, type ThemeMode } from "../state/studioState";
import { MiniInkPad } from "./MiniInkPad";

interface StickyNoteLayerProps {
  stickies: StickyNote[];
  frames: PageFrame[];
  camera: CameraState;
  theme: ThemeMode;
  inkColor: string;
  onUpdateSticky: (id: string, patch: Partial<StickyNote>) => void;
  onDeleteSticky: (id: string) => void;
}

const STICKY_COLORS: StickyColor[] = ["butter", "sage", "blush", "sky", "cream"];

export const StickyNoteLayer: React.FC<StickyNoteLayerProps> = ({
  stickies,
  frames,
  camera,
  theme,
  inkColor,
  onUpdateSticky,
  onDeleteSticky,
}) => {
  const [sketchIds, setSketchIds] = useState<Set<string>>(() => new Set());
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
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

  const getStickyWorldPos = (sticky: StickyNote): { x: number; y: number } => {
    if (sticky.space === "page" && sticky.pageId) {
      const frame = framesById.get(sticky.pageId);
      if (frame) {
        return { x: frame.x + sticky.x, y: frame.y + sticky.y };
      }
    }
    return { x: sticky.x, y: sticky.y };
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
      origWorldX: worldPos.x,
      origWorldY: worldPos.y,
      moved: false,
    };
  };

  const handleDragMove = (sticky: StickyNote, e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== sticky.id || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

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

  const handleDragEnd = (sticky: StickyNote, e: React.PointerEvent<HTMLElement>, wasFolded: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const didMove = drag.moved;
    dragRef.current = null;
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
    const nextW = Math.max(168, Math.min(420, r.origW + (e.clientX - r.startClientX) / camera.scale));
    const nextH = Math.max(132, Math.min(420, r.origH + (e.clientY - r.startClientY) / camera.scale));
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
    <div className="annotation-overlay-layer annotation-overlay-layer--stickies">
      {stickies.map((sticky) => {
        const palette = STICKY_PALETTE[sticky.color] ?? STICKY_PALETTE.butter;
        const worldPos = getStickyWorldPos(sticky);
        const screenLeft = worldPos.x * camera.scale + camera.x;
        const screenTop = worldPos.y * camera.scale + camera.y;
        const previewSnippet = sticky.typedText.trim()
          ? sticky.typedText.trim().slice(0, 64)
          : sticky.inkStrokes.length > 0
            ? "Handwritten sticky note"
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
              title={`${previewSnippet} — Click to unfold, or drag to move`}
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

        return (
          <div
            key={sticky.id}
            className="sticky-note-card"
            style={{
              left: screenLeft,
              top: screenTop,
              width: sticky.width * camera.scale,
              height: sticky.height * camera.scale,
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
                borderColor: palette.border,
                color: palette.text,
              }}
            >
              <div
                className="sticky-header"
                style={{ backgroundColor: palette.header }}
                title="Drag anywhere over text or margins · Double-click to fold into a compact pin"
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
                </div>

                <div className="callout-actions" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className={`card-icon-btn sticky-icon-btn ${sketchMode ? "card-icon-btn--active" : ""}`}
                    title={
                      sketchMode
                        ? "Switch back to typing (HP Pen always writes)"
                        : "Handwrite with mouse (HP Pen always writes)"
                    }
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
                inkColor="#27241F"
                theme={theme}
                mouseDrawEnabled={sketchMode}
                onAddStroke={(stroke: InkStroke) =>
                  onUpdateSticky(sticky.id, {
                    inkStrokes: [...sticky.inkStrokes, stroke],
                    updatedAt: new Date().toISOString(),
                  })
                }
              >
                <textarea
                  className="sticky-textarea"
                  placeholder="Jot a sticky note… (or write with HP Pen)"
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
  );
};
