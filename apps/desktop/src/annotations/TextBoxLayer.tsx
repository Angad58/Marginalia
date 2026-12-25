import React, { useEffect, useMemo, useRef, useState } from "react";
import { GripHorizontal, Minus, Plus, Trash2 } from "lucide-react";
import {
  findPageAtWorldPoint,
  resolvePointAnchor,
  walkBlocks,
  type BlockAnchor,
  type BlockBox,
  type BlockLayoutContext,
  type CameraState,
  type MarginaliaBlockDocument,
  type PageFrame,
  type TextBoxNote,
} from "@marginalia/shared";
import type { BlockLayoutRegistry } from "../documents/blockLayoutMap";
import type { ActiveTool } from "../state/studioState";

interface TextBoxLayerProps {
  textBoxes: TextBoxNote[];
  frames: PageFrame[];
  cameraRef: React.MutableRefObject<CameraState>;
  activeTool: ActiveTool;
  focusedTextBoxId: string | null;
  layoutCtx?: BlockLayoutContext;
  layoutRegistry?: BlockLayoutRegistry;
  blockDoc?: MarginaliaBlockDocument;
  onFocusTextBox: (id: string | null) => void;
  onUpdateTextBox: (id: string, patch: Partial<TextBoxNote>) => void;
  onDeleteTextBox: (id: string) => void;
}

const MARGIN_ANCHOR_REACH_PX = 320;

function collectVisibleBlockBoxesForFrame(
  frame: PageFrame,
  layoutCtx: BlockLayoutContext,
  layoutRegistry?: BlockLayoutRegistry,
  blockDoc?: MarginaliaBlockDocument,
): Array<{ blockId: string; box: BlockBox }> {
  const out: Array<{ blockId: string; box: BlockBox }> = [];
  if (layoutRegistry) {
    const all = layoutRegistry.getAllBlockBoxes(frame.id);
    if (all.size > 0) {
      for (const [blockId, box] of all) {
        if (box.visible) out.push({ blockId, box });
      }
      return out;
    }
  }
  const seen = new Set<string>();
  const addId = (blockId: string) => {
    if (seen.has(blockId)) return;
    seen.add(blockId);
    const box = layoutCtx.getBlockBox(frame.id, blockId);
    if (box && box.visible) out.push({ blockId, box });
  };
  if (frame.blockIds && frame.blockIds.length > 0) {
    for (const bid of frame.blockIds) addId(bid);
  }
  if (blockDoc) {
    walkBlocks(blockDoc.blocks, (b) => addId(b.id));
  }
  return out;
}

function computeTextBoxDragAnchor(
  tbWorldX: number,
  tbWorldY: number,
  centerWorldX: number,
  centerWorldY: number,
  hitPage: PageFrame | undefined,
  frames: PageFrame[],
  layoutCtx?: BlockLayoutContext,
  layoutRegistry?: BlockLayoutRegistry,
  blockDoc?: MarginaliaBlockDocument,
): BlockAnchor | undefined {
  if (!layoutCtx) return undefined;

  let targetFrame: PageFrame | undefined =
    hitPage && hitPage.contentKind === "block-ir" ? hitPage : undefined;

  if (!targetFrame && !hitPage) {
    let bestFrameDist = Infinity;
    for (const f of frames) {
      if (f.contentKind !== "block-ir") continue;
      if (
        centerWorldY >= f.y - 40 &&
        centerWorldY <= f.y + f.height + 40 &&
        centerWorldX >= f.x - MARGIN_ANCHOR_REACH_PX &&
        centerWorldX <= f.x + f.width + MARGIN_ANCHOR_REACH_PX
      ) {
        const horizDist =
          centerWorldX < f.x
            ? f.x - centerWorldX
            : centerWorldX > f.x + f.width
              ? centerWorldX - (f.x + f.width)
              : 0;
        if (horizDist < bestFrameDist) {
          bestFrameDist = horizDist;
          targetFrame = f;
        }
      }
    }
  }

  if (!targetFrame) return undefined;

  const candidates = collectVisibleBlockBoxesForFrame(
    targetFrame,
    layoutCtx,
    layoutRegistry,
    blockDoc,
  );
  if (candidates.length === 0) return undefined;

  const lx = centerWorldX - targetFrame.x;
  const ly = centerWorldY - targetFrame.y;

  let chosen: { blockId: string; box: BlockBox } | null = null;
  let bestArea = Infinity;
  for (const c of candidates) {
    if (
      lx >= c.box.x &&
      lx <= c.box.x + c.box.width &&
      ly >= c.box.y &&
      ly <= c.box.y + c.box.height
    ) {
      const area = c.box.width * c.box.height;
      if (area <= bestArea) {
        bestArea = area;
        chosen = c;
      }
    }
  }

  if (!chosen) {
    let bestDist = Infinity;
    for (const c of candidates) {
      const dy =
        ly < c.box.y
          ? c.box.y - ly
          : ly > c.box.y + c.box.height
            ? ly - (c.box.y + c.box.height)
            : 0;
      if (dy < bestDist) {
        bestDist = dy;
        chosen = c;
      }
    }
  }

  if (!chosen) return undefined;

  const edge: BlockAnchor["edge"] =
    lx < chosen.box.x
      ? "left-margin"
      : lx > chosen.box.x + chosen.box.width
        ? "right-margin"
        : "body";
  const originX = edge === "right-margin" ? chosen.box.x + chosen.box.width : chosen.box.x;
  const originY = chosen.box.y;

  return {
    kind: "block",
    pageId: targetFrame.id,
    blockId: chosen.blockId,
    edge,
    dx: tbWorldX - targetFrame.x - originX,
    dy: tbWorldY - targetFrame.y - originY,
    commitOriginX: originX,
    commitOriginY: originY,
    refWidth: chosen.box.width,
    refHeight: chosen.box.height,
  };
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
  layoutCtx,
  layoutRegistry,
  blockDoc,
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

  const resolveTextBoxPlacement = (
    tb: TextBoxNote,
  ): { visible: boolean; x: number; y: number } => {
    const fallbackFrame = tb.space === "page" && tb.pageId ? framesById.get(tb.pageId) : undefined;
    const fallbackWorld = {
      x: (fallbackFrame?.x ?? 0) + tb.x,
      y: (fallbackFrame?.y ?? 0) + tb.y,
    };

    if (!layoutCtx || !tb.anchor) {
      return { visible: true, ...fallbackWorld };
    }

    const anchorPageId =
      tb.anchor.kind === "text-range" ||
      tb.anchor.kind === "block" ||
      tb.anchor.kind === "page"
        ? tb.anchor.pageId
        : tb.anchor.kind === "span-pair"
          ? tb.anchor.start.pageId
          : tb.pageId;
    const anchorFrame = anchorPageId ? framesById.get(anchorPageId) : undefined;
    const fallbackLocal =
      tb.space === "page"
        ? { x: tb.x, y: tb.y }
        : {
            x: tb.x - (anchorFrame?.x ?? 0),
            y: tb.y - (anchorFrame?.y ?? 0),
          };

    const resolved = resolvePointAnchor(
      tb.anchor,
      tb.pageId ?? anchorPageId,
      fallbackLocal,
      layoutCtx,
    );

    if (!resolved.visible) {
      if (tb.space === "page") {
        return { visible: false, ...fallbackWorld };
      }
      return { visible: true, ...fallbackWorld };
    }

    const resFrame = resolved.pageId ? framesById.get(resolved.pageId) : anchorFrame;
    return {
      visible: true,
      x: (resFrame?.x ?? 0) + resolved.x,
      y: (resFrame?.y ?? 0) + resolved.y,
    };
  };

  const getWorldPos = (tb: TextBoxNote): { x: number; y: number } => {
    const placed = resolveTextBoxPlacement(tb);
    return { x: placed.x, y: placed.y };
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
    const centerWorldX = nextWorldX + 20;
    const centerWorldY = nextWorldY + 12;
    const hitPage = findPageAtWorldPoint(centerWorldX, centerWorldY, frames, 0);
    const nextAnchor = computeTextBoxDragAnchor(
      nextWorldX,
      nextWorldY,
      centerWorldX,
      centerWorldY,
      hitPage,
      frames,
      layoutCtx,
      layoutRegistry,
      blockDoc,
    );
    if (hitPage) {
      onUpdateTextBox(tb.id, {
        space: "page",
        pageId: hitPage.id,
        x: nextWorldX - hitPage.x,
        y: nextWorldY - hitPage.y,
        anchor: nextAnchor,
        updatedAt: new Date().toISOString(),
      });
    } else {
      onUpdateTextBox(tb.id, {
        space: "world",
        pageId: undefined,
        x: nextWorldX,
        y: nextWorldY,
        anchor: nextAnchor,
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
        const placed = resolveTextBoxPlacement(tb);
        if (!placed.visible) return null;
        const pos = { x: placed.x, y: placed.y };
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
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  e.currentTarget.blur();
                }
              }}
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
