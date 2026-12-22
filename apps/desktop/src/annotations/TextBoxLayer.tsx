import React, { useEffect, useMemo, useRef, useState } from "react";
import { GripHorizontal, Minus, Plus, Trash2 } from "lucide-react";
import {
  findPageAtWorldPoint,
  type CameraState,
  type PageFrame,
  type TextBoxNote,
} from "@marginalia/shared";
import type { ActiveTool } from "../state/studioState";

interface TextBoxLayerProps {
  textBoxes: TextBoxNote[];
  frames: PageFrame[];
  cameraRef: React.MutableRefObject<CameraState>;
  activeTool: ActiveTool;
  focusedTextBoxId: string | null;
  onFocusTextBox: (id: string | null) => void;
  onUpdateTextBox: (id: string, patch: Partial<TextBoxNote>) => void;
  onDeleteTextBox: (id: string) => void;
}

/**
 * Global Frameless Text Boxes (Pen-to-Text / Keyboard mode):
 * - When global Keyboard (`T`) mode is active, tapping anywhere drops a clean floating text box
 *   with Windows Ink Handwriting-to-Text enabled (`readOnly={false}`, autoFocus, `inputMode="text"`).
 * - Outside Keyboard/Select modes, Text Boxes become pure pass-through floating text
 *   (`pointer-events: none`) so HP Pen writing NEVER triggers unwanted handwriting recognition!
 */
export const TextBoxLayer: React.FC<TextBoxLayerProps> = React.memo(({
  textBoxes,
  frames,
  cameraRef,
  activeTool,
  focusedTextBoxId,
  onFocusTextBox,
  onUpdateTextBox,
  onDeleteTextBox,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origWorldX: number;
    origWorldY: number;
  } | null>(null);

  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const framesById = useMemo(() => new Map(frames.map((f) => [f.id, f])), [frames]);

  const interactiveMode = activeTool === "textbox" || activeTool === "select";

  // Auto-focus newly created or selected text box so Windows Pen-to-Text / keyboard works immediately
  useEffect(() => {
    if (!focusedTextBoxId) return;
    const id = window.requestAnimationFrame(() => {
      const ta = textareaRefs.current.get(focusedTextBoxId);
      if (ta) {
        ta.focus();
        const len = ta.value.length;
        ta.setSelectionRange(len, len);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [focusedTextBoxId]);

  // Auto-fit textarea heights cleanly when content or fontSize changes
  useEffect(() => {
    for (const tb of textBoxes) {
      const ta = textareaRefs.current.get(tb.id);
      if (!ta) continue;
      ta.style.height = "auto";
      ta.style.height = `${Math.max(26, ta.scrollHeight)}px`;
    }
  }, [textBoxes]);

  const getWorldPos = (tb: TextBoxNote): { x: number; y: number } => {
    if (tb.space === "page" && tb.pageId) {
      const frame = framesById.get(tb.pageId);
      if (frame) return { x: frame.x + tb.x, y: frame.y + tb.y };
    }
    return { x: tb.x, y: tb.y };
  };

  const handleDragStart = (tb: TextBoxNote, e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pos = getWorldPos(tb);
    dragRef.current = {
      id: tb.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origWorldX: pos.x,
      origWorldY: pos.y,
    };
  };

  const handleDragMove = (tb: TextBoxNote, e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== tb.id || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const scale = Math.max(0.1, cameraRef.current.scale);
    const nextWorldX = drag.origWorldX + (e.clientX - drag.startClientX) / scale;
    const nextWorldY = drag.origWorldY + (e.clientY - drag.startClientY) / scale;
    const hitPage = findPageAtWorldPoint(nextWorldX + 20, nextWorldY + 12, frames, 0);
    if (hitPage) {
      onUpdateTextBox(tb.id, {
        space: "page",
        pageId: hitPage.id,
        x: nextWorldX - hitPage.x,
        y: nextWorldY - hitPage.y,
        updatedAt: new Date().toISOString(),
      });
    } else {
      onUpdateTextBox(tb.id, {
        space: "world",
        pageId: undefined,
        x: nextWorldX,
        y: nextWorldY,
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

  if (textBoxes.length === 0) return null;

  return (
    <div className="annotation-overlay-layer annotation-overlay-layer--textboxes annotation-overlay-layer--world">
      {textBoxes.map((tb) => {
        const pos = getWorldPos(tb);
        const isFocused = focusedTextBoxId === tb.id;
        const isEditable = interactiveMode || isFocused;
        const showChrome = isFocused || (interactiveMode && hoveredId === tb.id);

        return (
          <div
            key={tb.id}
            className={`canvas-textbox-card ${isFocused ? "canvas-textbox-card--focused" : ""} ${isEditable ? "canvas-textbox-card--interactive" : ""}`}
            style={{
              left: pos.x,
              top: pos.y,
              width: tb.width,
            }}
            onMouseEnter={() => setHoveredId(tb.id)}
            onMouseLeave={() => setHoveredId((curr) => (curr === tb.id ? null : curr))}
            onPointerDown={(e) => {
              if (isEditable) e.stopPropagation();
            }}
          >
            {showChrome && (
              <div
                className="canvas-textbox-bar"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div
                  className="canvas-textbox-drag"
                  title="Drag to move text box"
                  onPointerDown={(e) => handleDragStart(tb, e)}
                  onPointerMove={(e) => handleDragMove(tb, e)}
                  onPointerUp={handleDragEnd}
                  onPointerCancel={handleDragEnd}
                >
                  <GripHorizontal size={12} />
                </div>
                <button
                  type="button"
                  className="card-icon-btn"
                  title="Smaller text"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    onUpdateTextBox(tb.id, {
                      fontSize: Math.max(11, tb.fontSize - 1.5),
                      updatedAt: new Date().toISOString(),
                    })
                  }
                >
                  <Minus size={11} />
                </button>
                <button
                  type="button"
                  className="card-icon-btn"
                  title="Larger text"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    onUpdateTextBox(tb.id, {
                      fontSize: Math.min(34, tb.fontSize + 1.5),
                      updatedAt: new Date().toISOString(),
                    })
                  }
                >
                  <Plus size={11} />
                </button>
                <button
                  type="button"
                  className="card-icon-btn"
                  title="Delete text box"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onDeleteTextBox(tb.id)}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            )}

            <textarea
              ref={(node) => {
                if (node) textareaRefs.current.set(tb.id, node);
                else textareaRefs.current.delete(tb.id);
              }}
              className="canvas-textbox-input"
              inputMode="text"
              rows={1}
              readOnly={!isEditable}
              tabIndex={isEditable ? 0 : -1}
              placeholder={isEditable ? "Write with pen or type…" : ""}
              value={tb.text}
              style={{
                color: tb.color,
                fontSize: tb.fontSize,
              }}
              onFocus={() => onFocusTextBox(tb.id)}
              onBlur={() => {
                if (focusedTextBoxId === tb.id) onFocusTextBox(null);
                if (tb.text.trim() === "") {
                  onDeleteTextBox(tb.id);
                }
              }}
              onChange={(e) => {
                e.currentTarget.style.height = "auto";
                e.currentTarget.style.height = `${Math.max(26, e.currentTarget.scrollHeight)}px`;
                onUpdateTextBox(tb.id, {
                  text: e.target.value,
                  updatedAt: new Date().toISOString(),
                });
              }}
            />
          </div>
        );
      })}
    </div>
  );
});
