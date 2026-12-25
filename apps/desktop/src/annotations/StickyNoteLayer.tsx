import React, { useMemo, useRef, useState } from "react";
import { Link2, Minimize2, Pin, Trash2, Unlink2 } from "lucide-react";
import {
  computeClosestGraphicAnchorPoint,
  computeElasticArrowPath,
  findPageAtWorldPoint,
  resolveHighlightRects,
  resolvePointAnchor,
  resolveStrokeTransform,
  walkBlocks,
  type BlockAnchor,
  type BlockBox,
  type BlockLayoutContext,
  type CameraState,
  type InkStroke,
  type MarginaliaBlockDocument,
  type PageFrame,
  type Point2D,
  type Rect,
  type StickyAnchor,
  type StickyColor,
  type StickyNote,
  type TextHighlight,
} from "@marginalia/shared";
import type { BlockLayoutRegistry } from "../documents/blockLayoutMap";
import { computeVelocityTilt } from "../motion/motionEngine";
import {
  STICKY_PALETTE,
  type ActiveTool,
  type EraserMode,
  type PencilMode,
  type ThemeMode,
} from "../state/studioState";
import { MiniInkPad } from "./MiniInkPad";

interface StickyNoteLayerProps {
  stickies: StickyNote[];
  highlights: TextHighlight[];
  strokes?: InkStroke[];
  frames: PageFrame[];
  cameraRef: React.MutableRefObject<CameraState>;
  /** Debounced zoom scale (updates only after zoom settles) for crisp HiDPI sticky handwriting */
  renderZoom: number;
  theme: ThemeMode;
  activeTool: ActiveTool;
  pencilMode: PencilMode;
  inkColor: string;
  strokeSize: number;
  eraserMode: EraserMode;
  eraserSize: number;
  barrelAction: "erase" | "pan";
  linkingStickyId: string | null;
  layoutCtx?: BlockLayoutContext;
  layoutRegistry?: BlockLayoutRegistry;
  blockDoc?: MarginaliaBlockDocument;
  onToggleLinkMode: (stickyId: string) => void;
  onUpdateSticky: (id: string, patch: Partial<StickyNote>) => void;
  onDeleteSticky: (id: string) => void;
}

const STICKY_COLORS: StickyColor[] = ["butter", "sage", "blush", "sky", "cream"];
const MARGIN_ANCHOR_REACH_PX = 320;

function isNonStraightMultiPointStroke(stroke: InkStroke): boolean {
  if (stroke.snappedShape || stroke.points.length < 4) return false;
  const first = stroke.points[0]!;
  const last = stroke.points[stroke.points.length - 1]!;
  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  let minX = first.x;
  let maxX = first.x;
  let minY = first.y;
  let maxY = first.y;
  let arc = 0;
  for (let i = 1; i < stroke.points.length; i++) {
    const prev = stroke.points[i - 1]!;
    const curr = stroke.points[i]!;
    arc += Math.hypot(curr.x - prev.x, curr.y - prev.y);
    if (curr.x < minX) minX = curr.x;
    if (curr.x > maxX) maxX = curr.x;
    if (curr.y < minY) minY = curr.y;
    if (curr.y > maxY) maxY = curr.y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  return height >= 16 || arc > Math.max(chord * 1.15, width * 1.15);
}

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

function computeDragBlockAnchor(
  noteWorldX: number,
  noteWorldY: number,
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
    dx: noteWorldX - targetFrame.x - originX,
    dy: noteWorldY - targetFrame.y - originY,
    commitOriginX: originX,
    commitOriginY: originY,
    refWidth: chosen.box.width,
    refHeight: chosen.box.height,
  };
}

export const StickyNoteLayer: React.FC<StickyNoteLayerProps> = React.memo(({
  stickies,
  highlights,
  strokes = [],
  frames,
  cameraRef,
  renderZoom,
  theme,
  activeTool,
  pencilMode,
  inkColor,
  strokeSize,
  eraserMode,
  eraserSize,
  barrelAction,
  linkingStickyId,
  layoutCtx,
  layoutRegistry,
  blockDoc,
  onToggleLinkMode,
  onUpdateSticky,
  onDeleteSticky,
}) => {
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
  const strokesById = useMemo(() => new Map(strokes.map((s) => [s.id, s])), [strokes]);

  const resolveStickyPlacement = (
    sticky: StickyNote,
  ): { visible: boolean; x: number; y: number } => {
    const fallbackFrame =
      sticky.space === "page" && sticky.pageId ? framesById.get(sticky.pageId) : undefined;
    const fallbackWorld = {
      x: (fallbackFrame?.x ?? 0) + sticky.x,
      y: (fallbackFrame?.y ?? 0) + sticky.y,
    };

    if (!layoutCtx || !sticky.anchor) {
      return { visible: true, ...fallbackWorld };
    }

    const anchorPageId =
      sticky.anchor.kind === "text-range" ||
      sticky.anchor.kind === "block" ||
      sticky.anchor.kind === "page"
        ? sticky.anchor.pageId
        : sticky.anchor.kind === "span-pair"
          ? sticky.anchor.start.pageId
          : sticky.pageId;
    const anchorFrame = anchorPageId ? framesById.get(anchorPageId) : undefined;
    const fallbackLocal =
      sticky.space === "page"
        ? { x: sticky.x, y: sticky.y }
        : {
            x: sticky.x - (anchorFrame?.x ?? 0),
            y: sticky.y - (anchorFrame?.y ?? 0),
          };

    const resolved = resolvePointAnchor(
      sticky.anchor,
      sticky.pageId ?? anchorPageId,
      fallbackLocal,
      layoutCtx,
    );

    if (!resolved.visible) {
      if (sticky.space === "page") {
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

  const getStickyWorldPos = (sticky: StickyNote): { x: number; y: number } => {
    const placed = resolveStickyPlacement(sticky);
    return { x: placed.x, y: placed.y };
  };

  const computeAnchorWorldRect = (
    anchor: StickyAnchor,
    frame: PageFrame,
  ): { rect: Rect; isCollapsedFallback: boolean } | null => {
    if (anchor.highlightId) {
      const hl = highlightsById.get(anchor.highlightId);
      if (hl) {
        let rects = hl.rects;
        if (layoutCtx) {
          const resolvedHl = resolveHighlightRects(hl, layoutCtx);
          if (!resolvedHl.visible) {
            const ptRes = resolvePointAnchor(
              anchor.anchor ?? hl.anchor,
              anchor.pageId,
              anchor.point,
              layoutCtx,
            );
            if (ptRes.isCollapsedFallback) {
              return {
                rect: {
                  x: frame.x + ptRes.x - 4,
                  y: frame.y + ptRes.y - 4,
                  width: 8,
                  height: 8,
                },
                isCollapsedFallback: true,
              };
            }
            return null;
          }
          rects = resolvedHl.rects;
        }
        if (rects.length > 0) {
          const first = rects[0]!;
          let minX = first.x;
          let minY = first.y;
          let maxX = first.x + first.width;
          let maxY = first.y + first.height;
          for (const r of rects) {
            minX = Math.min(minX, r.x);
            minY = Math.min(minY, r.y);
            maxX = Math.max(maxX, r.x + r.width);
            maxY = Math.max(maxY, r.y + r.height);
          }
          return {
            rect: {
              x: frame.x + minX,
              y: frame.y + minY,
              width: maxX - minX,
              height: maxY - minY,
            },
            isCollapsedFallback: false,
          };
        }
      }
    }

    if (layoutCtx && anchor.anchor) {
      const ptRes = resolvePointAnchor(anchor.anchor, anchor.pageId, anchor.point, layoutCtx);
      if (!ptRes.visible && !ptRes.isCollapsedFallback) {
        return null;
      }
      return {
        rect: {
          x: frame.x + ptRes.x - 4,
          y: frame.y + ptRes.y - 4,
          width: 8,
          height: 8,
        },
        isCollapsedFallback: Boolean(ptRes.isCollapsedFallback),
      };
    }

    return {
      rect: {
        x: frame.x + anchor.point.x - 4,
        y: frame.y + anchor.point.y - 4,
        width: 8,
        height: 8,
      },
      isCollapsedFallback: false,
    };
  };

  const computeClosestAnchorEdgePoint = (
    anchor: StickyAnchor,
    cardWorld: Rect,
  ): Point2D | null => {
    const linkedHl = anchor.highlightId ? highlightsById.get(anchor.highlightId) : undefined;
    const isCircleOrMarkHl =
      linkedHl?.source === "pen-circle" || linkedHl?.source === "pen-mark";

    const strokeId = anchor.strokeId ?? linkedHl?.linkedStrokeIds?.[0];
    if (!strokeId) return null;

    const stroke = strokesById.get(strokeId);
    if (!stroke || stroke.snappedShape || stroke.points.length === 0) return null;

    if (!isCircleOrMarkHl && !isNonStraightMultiPointStroke(stroke)) {
      return null;
    }

    let ox = 0;
    let oy = 0;
    if (layoutCtx) {
      const resolved = resolveStrokeTransform(stroke, layoutCtx);
      if (!resolved.visible) return null;
      ox = resolved.ox + resolved.dx;
      oy = resolved.oy + resolved.dy;
    } else if (stroke.space === "page" && stroke.pageId) {
      const strokeFrame = framesById.get(stroke.pageId);
      if (strokeFrame) {
        ox = strokeFrame.x;
        oy = strokeFrame.y;
      }
    }

    const cardCenter: Point2D = {
      x: cardWorld.x + cardWorld.width / 2,
      y: cardWorld.y + cardWorld.height / 2,
    };
    return computeClosestGraphicAnchorPoint(stroke.points, cardCenter, ox, oy, 4);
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

    const scale = Math.max(0.1, cameraRef.current.scale);
    const nextWorldX = drag.origWorldX + dxScreen / scale;
    const nextWorldY = drag.origWorldY + dyScreen / scale;
    const centerWorldX = nextWorldX + sticky.width / 2;
    const centerWorldY = nextWorldY + sticky.height / 2;

    const hitPage = findPageAtWorldPoint(centerWorldX, centerWorldY, frames, 0);
    const nextAnchor = computeDragBlockAnchor(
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
      onUpdateSticky(sticky.id, {
        space: "page",
        pageId: hitPage.id,
        x: nextWorldX - hitPage.x,
        y: nextWorldY - hitPage.y,
        anchor: nextAnchor,
        updatedAt: new Date().toISOString(),
      });
    } else {
      onUpdateSticky(sticky.id, {
        space: "world",
        pageId: undefined,
        x: nextWorldX,
        y: nextWorldY,
        anchor: nextAnchor,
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
    const scale = Math.max(0.1, cameraRef.current.scale);
    const nextW = Math.max(
      176,
      Math.min(440, r.origW + (e.clientX - r.startClientX) / scale),
    );
    const nextH = Math.max(
      132,
      Math.min(440, r.origH + (e.clientY - r.startClientY) / scale),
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
      {/* World-space elastic curved connector arrows — GPU-transformed with zero per-frame SVG math! */}
      <svg className="callout-arrows-svg callout-arrows-svg--world" aria-hidden="true">
        {stickies.map((sticky) => {
          const anchors = sticky.anchors ?? [];
          if (anchors.length === 0) return null;

          const placed = resolveStickyPlacement(sticky);
          if (!placed.visible) return null;
          const worldPos = { x: placed.x, y: placed.y };
          const cardWorld: Rect = sticky.folded
            ? {
                x: worldPos.x,
                y: worldPos.y,
                width: 28,
                height: 28,
              }
            : {
                x: worldPos.x,
                y: worldPos.y,
                width: sticky.width,
                height: sticky.height,
              };

          return anchors.map((anchor) => {
            const frame = framesById.get(anchor.pageId);
            if (!frame) return null;

            const anchorResolved = computeAnchorWorldRect(anchor, frame);
            if (!anchorResolved) return null;
            const exactEdgePoint = anchorResolved.isCollapsedFallback
              ? null
              : computeClosestAnchorEdgePoint(anchor, cardWorld);
            const geo = computeElasticArrowPath(anchorResolved.rect, cardWorld, exactEdgePoint);
            const [tip, leftWing, rightWing] = geo.arrowHeadPoints;
            const pointsStr = `${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${leftWing.x.toFixed(1)},${leftWing.y.toFixed(1)} ${rightWing.x.toFixed(1)},${rightWing.y.toFixed(1)}`;
            const isLinking = linkingStickyId === sticky.id;
            const opacity = sticky.folded
              ? 0.35
              : isLinking
                ? 0.95
                : anchorResolved.isCollapsedFallback
                  ? 0.5
                  : 0.62;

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
                  strokeDasharray={anchorResolved.isCollapsedFallback ? "4 4" : undefined}
                  vectorEffect="non-scaling-stroke"
                  strokeLinecap="round"
                  opacity={opacity}
                />
                <polygon points={pointsStr} fill="var(--accent)" opacity={Math.min(1, opacity + 0.1)} />
              </g>
            );
          });
        })}
      </svg>

      {/* Unified Tactile Foldable Sticky Notes in static world coordinates (GPU scaled by parent!) */}
      <div className="annotation-overlay-layer annotation-overlay-layer--stickies annotation-overlay-layer--world">
        {stickies.map((sticky) => {
          const palette = STICKY_PALETTE[sticky.color] ?? STICKY_PALETTE.butter;
          const placed = resolveStickyPlacement(sticky);
          if (!placed.visible) return null;
          const worldPos = { x: placed.x, y: placed.y };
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
                  left: worldPos.x,
                  top: worldPos.y,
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

          const isLinking = linkingStickyId === sticky.id;
          const isTilting = dragTilt?.id === sticky.id;
          const tiltDeg = isTilting ? dragTilt.deg : 0;

          return (
            <div
              key={sticky.id}
              className={`sticky-note-card ${isLinking ? "sticky-note-card--linking" : ""} ${isTilting ? "sticky-note-card--tilting" : ""}`}
              style={{
                left: worldPos.x,
                top: worldPos.y,
                width: sticky.width,
                height: sticky.height,
                transform: tiltDeg !== 0 ? `rotate(${tiltDeg.toFixed(2)}deg)` : undefined,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                className="sticky-note-inner"
                style={{
                  width: sticky.width,
                  height: sticky.height,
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
                  activeTool={activeTool}
                  pencilMode={pencilMode}
                  inkColor={inkColor}
                  strokeSize={strokeSize}
                  eraserMode={eraserMode}
                  eraserSize={eraserSize}
                  barrelAction={barrelAction}
                  theme={theme}
                  cameraRef={cameraRef}
                  zoomScale={renderZoom}
                  typedText={sticky.typedText}
                  onChangeTypedText={(text) =>
                    onUpdateSticky(sticky.id, {
                      typedText: text,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  onChangeStrokes={(nextStrokes: InkStroke[]) =>
                    onUpdateSticky(sticky.id, {
                      inkStrokes: nextStrokes,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                />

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
});
