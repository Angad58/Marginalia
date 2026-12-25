import { z } from "zod";
import type {
  InkStroke,
  PageFrame,
  Rect,
  SnappedShape,
  TextHighlight,
} from "./schema.js";

export const TextRangeAnchorSchema = z.object({
  kind: z.literal("text-range"),
  pageId: z.string().min(1),
  blockId: z.string().min(1),
  charStart: z.number().int().nonnegative(),
  charEnd: z.number().int().nonnegative(),
  exactText: z.string(),
  contextBefore: z.string().default(""),
  contextAfter: z.string().default(""),
  baselineOffsetY: z.number().default(0),
  commitOriginX: z.number(),
  commitOriginY: z.number(),
  refSpanWidth: z.number().positive().optional(),
  tipOffsetX: z.number().optional(),
  tipOffsetY: z.number().optional(),
});
export type TextRangeAnchor = z.infer<typeof TextRangeAnchorSchema>;

export const BlockAnchorSchema = z.object({
  kind: z.literal("block"),
  pageId: z.string().min(1),
  blockId: z.string().min(1),
  edge: z.enum(["body", "left-margin", "right-margin"]).default("body"),
  dx: z.number(),
  dy: z.number(),
  commitOriginX: z.number(),
  commitOriginY: z.number(),
  refWidth: z.number().optional(),
  refHeight: z.number().optional(),
});
export type BlockAnchor = z.infer<typeof BlockAnchorSchema>;

export const PageAnchorSchema = z.object({
  kind: z.literal("page"),
  pageId: z.string().min(1),
});
export type PageAnchor = z.infer<typeof PageAnchorSchema>;

export const WorldAnchorSchema = z.object({
  kind: z.literal("world"),
});
export type WorldAnchor = z.infer<typeof WorldAnchorSchema>;

export const SpanEndpointSchema = z.discriminatedUnion("kind", [
  TextRangeAnchorSchema,
  BlockAnchorSchema,
]);
export type SpanEndpoint = z.infer<typeof SpanEndpointSchema>;

export const SpanPairAnchorSchema = z.object({
  kind: z.literal("span-pair"),
  start: SpanEndpointSchema,
  end: SpanEndpointSchema,
  layoutMode: z.enum(["arrow", "stretch-y", "frozen"]).default("arrow"),
});
export type SpanPairAnchor = z.infer<typeof SpanPairAnchorSchema>;

export const AnchorRefSchema = z.discriminatedUnion("kind", [
  PageAnchorSchema,
  WorldAnchorSchema,
  TextRangeAnchorSchema,
  BlockAnchorSchema,
  SpanPairAnchorSchema,
]);
export type AnchorRef = z.infer<typeof AnchorRefSchema>;

export interface BlockBox {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  collapsedHostBlockId?: string;
}

export interface BlockLayoutContext {
  framesById: Map<string, PageFrame>;
  getBlockBox(pageId: string, blockId: string): BlockBox | null;
  getTextRangeRects(
    pageId: string,
    blockId: string,
    charStart: number,
    charEnd: number,
    exactText: string,
  ): Rect[] | null;
}

export interface ResolvedStrokeTransform {
  visible: boolean;
  ox: number;
  oy: number;
  dx: number;
  dy: number;
  collapsedHostBlockId?: string;
  snappedShapeOverride?: SnappedShape;
}

export interface ResolvedHighlightRects {
  visible: boolean;
  rects: Rect[];
  collapsedHostBlockId?: string;
}

export interface ResolvedPointAnchor {
  visible: boolean;
  pageId?: string;
  x: number;
  y: number;
  collapsedHostBlockId?: string;
  isCollapsedFallback?: boolean;
}

export interface ResolvedSpanPair {
  visible: boolean;
  start: { x: number; y: number };
  end: { x: number; y: number };
  collapsedHostBlockId?: string;
}

interface EndpointResolution {
  visible: boolean;
  dx: number;
  dy: number;
  worldX: number;
  worldY: number;
  collapsedHostBlockId?: string;
}

function getBlockAnchorOrigin(box: BlockBox, edge: BlockAnchor["edge"]): { x: number; y: number } {
  return {
    x: edge === "right-margin" ? box.x + box.width : box.x,
    y: box.y,
  };
}

function resolveEndpoint(
  endpoint: SpanEndpoint,
  ctx: BlockLayoutContext,
): EndpointResolution {
  const frame = ctx.framesById.get(endpoint.pageId);
  const fx = frame?.x ?? 0;
  const fy = frame?.y ?? 0;
  const box = ctx.getBlockBox(endpoint.pageId, endpoint.blockId);

  if (box && !box.visible) {
    const tipOx = endpoint.kind === "text-range" ? (endpoint.tipOffsetX ?? 0) : 0;
    const tipOy = endpoint.kind === "text-range" ? (endpoint.tipOffsetY ?? 0) : 0;
    return {
      visible: false,
      dx: 0,
      dy: 0,
      worldX: fx + endpoint.commitOriginX + tipOx,
      worldY: fy + endpoint.commitOriginY + tipOy,
      collapsedHostBlockId: box.collapsedHostBlockId,
    };
  }

  if (endpoint.kind === "text-range") {
    const tipOx = endpoint.tipOffsetX ?? 0;
    const tipOy = endpoint.tipOffsetY ?? 0;
    const rects = ctx.getTextRangeRects(
      endpoint.pageId,
      endpoint.blockId,
      endpoint.charStart,
      endpoint.charEnd,
      endpoint.exactText,
    );
    if (rects && rects.length > 0) {
      const first = rects[0]!;
      const liveOriginX = first.x;
      const liveOriginY = first.y + first.height;
      return {
        visible: true,
        dx: liveOriginX - endpoint.commitOriginX,
        dy: liveOriginY - endpoint.commitOriginY,
        worldX: fx + liveOriginX + tipOx,
        worldY: fy + liveOriginY + endpoint.baselineOffsetY + tipOy,
      };
    }
    return {
      visible: true,
      dx: 0,
      dy: 0,
      worldX: fx + endpoint.commitOriginX + tipOx,
      worldY: fy + endpoint.commitOriginY + endpoint.baselineOffsetY + tipOy,
    };
  }

  if (!box) {
    return {
      visible: true,
      dx: 0,
      dy: 0,
      worldX: fx + endpoint.commitOriginX + endpoint.dx,
      worldY: fy + endpoint.commitOriginY + endpoint.dy,
    };
  }

  const origin = getBlockAnchorOrigin(box, endpoint.edge);
  return {
    visible: true,
    dx: origin.x - endpoint.commitOriginX,
    dy: origin.y - endpoint.commitOriginY,
    worldX: fx + origin.x + endpoint.dx,
    worldY: fy + origin.y + endpoint.dy,
  };
}

export function resolveStrokeTransform(
  stroke: InkStroke,
  ctx: BlockLayoutContext,
): ResolvedStrokeTransform {
  const frame =
    stroke.space === "page" && stroke.pageId ? ctx.framesById.get(stroke.pageId) : undefined;
  const ox = frame?.x ?? 0;
  const oy = frame?.y ?? 0;
  const anchor = stroke.anchor;

  if (!anchor || anchor.kind === "page" || anchor.kind === "world") {
    return { visible: true, ox, oy, dx: 0, dy: 0 };
  }

  if (anchor.kind === "text-range") {
    const box = ctx.getBlockBox(anchor.pageId, anchor.blockId);
    if (box && !box.visible) {
      return {
        visible: false,
        ox,
        oy,
        dx: 0,
        dy: 0,
        collapsedHostBlockId: box.collapsedHostBlockId,
      };
    }
    const rects = ctx.getTextRangeRects(
      anchor.pageId,
      anchor.blockId,
      anchor.charStart,
      anchor.charEnd,
      anchor.exactText,
    );
    if (rects && rects.length > 0) {
      const first = rects[0]!;
      const liveOriginX = first.x;
      const liveOriginY = first.y + first.height;
      return {
        visible: true,
        ox,
        oy,
        dx: liveOriginX - anchor.commitOriginX,
        dy: liveOriginY - anchor.commitOriginY,
      };
    }
    return { visible: true, ox, oy, dx: 0, dy: 0 };
  }

  if (anchor.kind === "block") {
    const box = ctx.getBlockBox(anchor.pageId, anchor.blockId);
    if (box && !box.visible) {
      return {
        visible: false,
        ox,
        oy,
        dx: 0,
        dy: 0,
        collapsedHostBlockId: box.collapsedHostBlockId,
      };
    }
    if (!box) {
      return { visible: true, ox, oy, dx: 0, dy: 0 };
    }
    const origin = getBlockAnchorOrigin(box, anchor.edge);
    return {
      visible: true,
      ox,
      oy,
      dx: origin.x - anchor.commitOriginX,
      dy: origin.y - anchor.commitOriginY,
    };
  }

  // span-pair
  if (anchor.layoutMode === "frozen") {
    return { visible: true, ox, oy, dx: 0, dy: 0 };
  }

  const startRes = resolveEndpoint(anchor.start, ctx);
  const endRes = resolveEndpoint(anchor.end, ctx);

  if (!startRes.visible || !endRes.visible) {
    return {
      visible: false,
      ox,
      oy,
      dx: 0,
      dy: 0,
      collapsedHostBlockId: startRes.collapsedHostBlockId ?? endRes.collapsedHostBlockId,
    };
  }

  if (stroke.snappedShape?.kind === "arrow") {
    const resolveArrowTip = (
      endpoint: SpanEndpoint,
      epRes: EndpointResolution,
      rawX: number,
      rawY: number,
    ): { x: number; y: number } => {
      if (endpoint.kind === "text-range" && stroke.space === "page" && endpoint.pageId === stroke.pageId) {
        return {
          x: ox + rawX + epRes.dx,
          y: oy + rawY + epRes.dy,
        };
      }
      return {
        x: epRes.worldX,
        y: epRes.worldY,
      };
    };

    const tip1 = resolveArrowTip(
      anchor.start,
      startRes,
      stroke.snappedShape.x1,
      stroke.snappedShape.y1,
    );
    const tip2 = resolveArrowTip(
      anchor.end,
      endRes,
      stroke.snappedShape.x2,
      stroke.snappedShape.y2,
    );

    return {
      visible: true,
      ox: 0,
      oy: 0,
      dx: 0,
      dy: 0,
      snappedShapeOverride: {
        kind: "arrow",
        x1: tip1.x,
        y1: tip1.y,
        x2: tip2.x,
        y2: tip2.y,
      },
    };
  }

  return {
    visible: true,
    ox,
    oy,
    dx: startRes.dx,
    dy: startRes.dy,
  };
}

export function resolveHighlightRects(
  hl: TextHighlight,
  ctx: BlockLayoutContext,
): ResolvedHighlightRects {
  const anchor = hl.anchor;
  if (!anchor || anchor.kind === "page" || anchor.kind === "world") {
    return { visible: true, rects: hl.rects };
  }

  if (anchor.kind === "text-range") {
    const box = ctx.getBlockBox(anchor.pageId, anchor.blockId);
    if (box && !box.visible) {
      return {
        visible: false,
        rects: [],
        collapsedHostBlockId: box.collapsedHostBlockId,
      };
    }
    const rects = ctx.getTextRangeRects(
      anchor.pageId,
      anchor.blockId,
      anchor.charStart,
      anchor.charEnd,
      anchor.exactText,
    );
    if (rects && rects.length > 0) {
      return { visible: true, rects };
    }
    return { visible: true, rects: hl.rects };
  }

  if (anchor.kind === "block") {
    const box = ctx.getBlockBox(anchor.pageId, anchor.blockId);
    if (box && !box.visible) {
      return {
        visible: false,
        rects: [],
        collapsedHostBlockId: box.collapsedHostBlockId,
      };
    }
    if (!box) {
      return { visible: true, rects: hl.rects };
    }
    const origin = getBlockAnchorOrigin(box, anchor.edge);
    const dx = origin.x - anchor.commitOriginX;
    const dy = origin.y - anchor.commitOriginY;
    if (dx === 0 && dy === 0) {
      return { visible: true, rects: hl.rects };
    }
    return {
      visible: true,
      rects: hl.rects.map((r) => ({
        x: r.x + dx,
        y: r.y + dy,
        width: r.width,
        height: r.height,
      })),
    };
  }

  // span-pair highlight fallback
  const startRes = resolveEndpoint(anchor.start, ctx);
  const endRes = resolveEndpoint(anchor.end, ctx);
  if (!startRes.visible || !endRes.visible) {
    return {
      visible: false,
      rects: [],
      collapsedHostBlockId: startRes.collapsedHostBlockId ?? endRes.collapsedHostBlockId,
    };
  }
  return { visible: true, rects: hl.rects };
}

function getCollapsedHostFallback(
  pageId: string,
  box: BlockBox,
  fallbackPoint: { x: number; y: number },
  ctx: BlockLayoutContext,
): ResolvedPointAnchor {
  if (box.collapsedHostBlockId) {
    const hostBox = ctx.getBlockBox(pageId, box.collapsedHostBlockId);
    if (hostBox) {
      return {
        visible: false,
        pageId,
        x: hostBox.x + hostBox.width * 0.5,
        y: hostBox.y + 14,
        collapsedHostBlockId: box.collapsedHostBlockId,
        isCollapsedFallback: true,
      };
    }
  }
  return {
    visible: false,
    pageId,
    x: fallbackPoint.x,
    y: fallbackPoint.y,
    collapsedHostBlockId: box.collapsedHostBlockId,
  };
}

export function resolvePointAnchor(
  anchor: AnchorRef | undefined,
  fallbackPageId: string | undefined,
  fallbackPoint: { x: number; y: number },
  ctx: BlockLayoutContext,
): ResolvedPointAnchor {
  if (!anchor || anchor.kind === "page" || anchor.kind === "world") {
    return {
      visible: true,
      pageId: anchor?.kind === "page" ? anchor.pageId : fallbackPageId,
      x: fallbackPoint.x,
      y: fallbackPoint.y,
    };
  }

  if (anchor.kind === "text-range") {
    const box = ctx.getBlockBox(anchor.pageId, anchor.blockId);
    if (box && !box.visible) {
      return getCollapsedHostFallback(anchor.pageId, box, fallbackPoint, ctx);
    }
    const rects = ctx.getTextRangeRects(
      anchor.pageId,
      anchor.blockId,
      anchor.charStart,
      anchor.charEnd,
      anchor.exactText,
    );
    if (rects && rects.length > 0) {
      const first = rects[0]!;
      const liveOriginX = first.x;
      const liveOriginY = first.y + first.height;
      return {
        visible: true,
        pageId: anchor.pageId,
        x: fallbackPoint.x + (liveOriginX - anchor.commitOriginX),
        y: fallbackPoint.y + (liveOriginY - anchor.commitOriginY),
      };
    }
    return {
      visible: true,
      pageId: fallbackPageId ?? anchor.pageId,
      x: fallbackPoint.x,
      y: fallbackPoint.y,
    };
  }

  if (anchor.kind === "block") {
    const box = ctx.getBlockBox(anchor.pageId, anchor.blockId);
    if (box && !box.visible) {
      return getCollapsedHostFallback(anchor.pageId, box, fallbackPoint, ctx);
    }
    if (!box) {
      return {
        visible: true,
        pageId: fallbackPageId,
        x: fallbackPoint.x,
        y: fallbackPoint.y,
      };
    }
    const origin = getBlockAnchorOrigin(box, anchor.edge);
    return {
      visible: true,
      pageId: anchor.pageId,
      x: origin.x + anchor.dx,
      y: origin.y + anchor.dy,
    };
  }

  // span-pair fallback to start endpoint
  const res = resolveEndpoint(anchor.start, ctx);
  if (!res.visible) {
    return {
      visible: false,
      pageId: anchor.start.pageId,
      x: fallbackPoint.x,
      y: fallbackPoint.y,
      collapsedHostBlockId: res.collapsedHostBlockId,
    };
  }
  const frame = ctx.framesById.get(anchor.start.pageId);
  return {
    visible: true,
    pageId: anchor.start.pageId,
    x: res.worldX - (frame?.x ?? 0),
    y: res.worldY - (frame?.y ?? 0),
  };
}

export function resolveSpanPair(
  anchor: SpanPairAnchor,
  ctx: BlockLayoutContext,
): ResolvedSpanPair {
  const startRes = resolveEndpoint(anchor.start, ctx);
  const endRes = resolveEndpoint(anchor.end, ctx);

  if (anchor.layoutMode !== "frozen" && (!startRes.visible || !endRes.visible)) {
    return {
      visible: false,
      start: { x: startRes.worldX, y: startRes.worldY },
      end: { x: endRes.worldX, y: endRes.worldY },
      collapsedHostBlockId: startRes.collapsedHostBlockId ?? endRes.collapsedHostBlockId,
    };
  }

  return {
    visible: true,
    start: { x: startRes.worldX, y: startRes.worldY },
    end: { x: endRes.worldX, y: endRes.worldY },
  };
}
