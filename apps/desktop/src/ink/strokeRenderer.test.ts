import { describe, expect, it, vi } from "vitest";
import type { BlockLayoutContext, InkStroke, PageFrame, TextHighlight } from "@marginalia/shared";
import {
  computeInkLayerGpuTransform,
  drawInkStroke,
  drawTextHighlight,
  getStrokeWorldBounds,
  hitTestStroke,
  INK_OVERSCAN_PX,
  renderCommittedAnnotations,
} from "./strokeRenderer";

describe("GPU Overscanned Ink Layer Transform", () => {
  it("maps any world point to exact target screen coordinates during pan and zoom", () => {
    const snapCam = { x: 120, y: -340, scale: 1.15 };
    const liveCam = { x: 45, y: -420, scale: 1.4 };
    const O = INK_OVERSCAN_PX;

    const gpu = computeInkLayerGpuTransform(liveCam, snapCam, 1440, 900, O);

    // Verify arbitrary world points land at exact screen positions under (-O + tx + cx * ds)
    for (const [wx, wy] of [
      [0, 0],
      [350, 820],
      [712, 1640],
    ] as const) {
      const cx = wx * snapCam.scale + snapCam.x + O;
      const cy = wy * snapCam.scale + snapCam.y + O;
      const renderedScreenX = -O + gpu.tx + cx * gpu.ds;
      const renderedScreenY = -O + gpu.ty + cy * gpu.ds;
      expect(renderedScreenX).toBeCloseTo(wx * liveCam.scale + liveCam.x, 6);
      expect(renderedScreenY).toBeCloseTo(wy * liveCam.scale + liveCam.y, 6);
    }
  });

  it("avoids canvas redraws within the 220px overscan buffer and triggers crisp reraster once exited or zoom drifts", () => {
    const snapCam = { x: 200, y: 80, scale: 1.0 };

    // Small pan (+140px) stays inside 220px overscan -> ZERO redraw needed!
    const smallPan = computeInkLayerGpuTransform({ x: 340, y: -60, scale: 1.0 }, snapCam, 1440, 900);
    expect(smallPan.needsReraster).toBe(false);

    // Pan past 220px overscan -> signals crisp redraw
    const bigPan = computeInkLayerGpuTransform({ x: 460, y: 80, scale: 1.0 }, snapCam, 1440, 900);
    expect(bigPan.needsReraster).toBe(true);

    // Zoom past 1.48x -> signals crisp retina redraw
    const bigZoom = computeInkLayerGpuTransform({ x: 200, y: 80, scale: 1.65 }, snapCam, 1440, 900);
    expect(bigZoom.needsReraster).toBe(true);
  });
});

describe("getStrokeWorldBounds", () => {
  const framesById = new Map<string, PageFrame>([
    [
      "page-1",
      {
        id: "page-1",
        index: 0,
        x: 100,
        y: 250,
        width: 720,
        height: 1000,
        locked: true,
      },
    ],
  ]);

  it("computes cached local bounds offset by page frame coordinates", () => {
    const stroke: InkStroke = {
      id: "s-1",
      space: "page",
      pageId: "page-1",
      tool: "pencil",
      color: "#1F2328",
      size: 2,
      opacity: 0.8,
      points: [
        { x: 20, y: 30, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 120, y: 70, pressure: 0.6, tiltX: 0, tiltY: 0, t: 10 },
      ],
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    const bounds = getStrokeWorldBounds(stroke, framesById);
    expect(bounds).not.toBeNull();
    // pad = max(8, 2 * 3.2) = 8; ox = 100, oy = 250
    expect(bounds!.x).toBeCloseTo(100 + 20 - 8, 5);
    expect(bounds!.y).toBeCloseTo(250 + 30 - 8, 5);
    expect(bounds!.width).toBeCloseTo(100 + 16, 5);
    expect(bounds!.height).toBeCloseTo(40 + 16, 5);

    // Moving the frame shifts world bounds without invalidating local WeakMap cache
    const movedFrames = new Map<string, PageFrame>([
      ["page-1", { ...framesById.get("page-1")!, x: 400, y: 500 }],
    ]);
    const movedBounds = getStrokeWorldBounds(stroke, movedFrames);
    expect(movedBounds!.x).toBeCloseTo(400 + 20 - 8, 5);
    expect(movedBounds!.y).toBeCloseTo(500 + 30 - 8, 5);
  });

  it("handles snapped shapes and empty strokes", () => {
    const arrowStroke: InkStroke = {
      id: "s-arrow",
      space: "world",
      tool: "pencil",
      color: "#1F2328",
      size: 3,
      opacity: 0.9,
      points: [{ x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
      snappedShape: { kind: "arrow", x1: 10, y1: 20, x2: 110, y2: 60 },
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    const arrowBounds = getStrokeWorldBounds(arrowStroke, framesById);
    expect(arrowBounds).not.toBeNull();
    expect(arrowBounds!.x).toBeLessThanOrEqual(10);
    expect(arrowBounds!.x + arrowBounds!.width).toBeGreaterThanOrEqual(110);

    const emptyStroke: InkStroke = {
      ...arrowStroke,
      id: "s-empty",
      snappedShape: undefined,
      points: [],
    };
    expect(getStrokeWorldBounds(emptyStroke, framesById)).toBeNull();
  });
});

describe("BlockLayoutContext integration in strokeRenderer", () => {
  const frame: PageFrame = {
    id: "page-1",
    index: 0,
    x: 100,
    y: 200,
    width: 720,
    height: 1200,
    locked: true,
    contentKind: "block-ir",
  };
  const framesById = new Map<string, PageFrame>([[frame.id, frame]]);

  function makeMockCtx() {
    return {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      globalCompositeOperation: "source-over",
      globalAlpha: 1,
      fillStyle: "#000",
      strokeStyle: "#000",
      lineWidth: 1,
      lineCap: "round",
      lineJoin: "round",
    } as unknown as CanvasRenderingContext2D;
  }

  it("suppresses ink strokes and highlights inside collapsed disclosures (visible === false)", () => {
    const hiddenStroke: InkStroke = {
      id: "s-hidden",
      space: "page",
      pageId: "page-1",
      tool: "pencil",
      color: "#1F2328",
      size: 2,
      opacity: 0.9,
      points: [
        { x: 40, y: 120, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 140, y: 120, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 },
      ],
      anchor: {
        kind: "block",
        pageId: "page-1",
        blockId: "child-blk",
        edge: "body",
        dx: 0,
        dy: 0,
        commitOriginX: 40,
        commitOriginY: 100,
      },
      createdAt: "2026-12-25T00:00:00.000Z",
    };

    const hiddenHighlight: TextHighlight = {
      id: "hl-hidden",
      pageId: "page-1",
      rects: [{ x: 40, y: 100, width: 120, height: 18 }],
      exactText: "Hidden sentence",
      contextBefore: "",
      contextAfter: "",
      source: "mouse-highlight",
      linkedStrokeIds: [],
      color: "#F6D55C",
      anchor: {
        kind: "text-range",
        pageId: "page-1",
        blockId: "child-blk",
        charStart: 0,
        charEnd: 15,
        exactText: "Hidden sentence",
        contextBefore: "",
        contextAfter: "",
        baselineOffsetY: 0,
        commitOriginX: 40,
        commitOriginY: 118,
      },
      createdAt: "2026-12-25T00:00:00.000Z",
    };

    const collapsedCtx: BlockLayoutContext = {
      framesById,
      getBlockBox: (_pid, bid) =>
        bid === "child-blk"
          ? { x: 0, y: 0, width: 0, height: 0, visible: false, collapsedHostBlockId: "disc-1" }
          : null,
      getTextRangeRects: () => null,
    };

    expect(getStrokeWorldBounds(hiddenStroke, framesById, collapsedCtx)).toBeNull();
    expect(hitTestStroke(160, 320, hiddenStroke, framesById, 10, collapsedCtx)).toBe(false);

    const ctx = makeMockCtx();
    drawInkStroke(ctx, hiddenStroke, framesById, "light", true, collapsedCtx);
    drawTextHighlight(ctx, hiddenHighlight, framesById, "light", false, collapsedCtx);
    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.fill).not.toHaveBeenCalled();

    const fakeCanvas = {
      clientWidth: 1000,
      clientHeight: 800,
      width: 1000,
      height: 800,
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;

    renderCommittedAnnotations(
      fakeCanvas,
      [hiddenStroke],
      [hiddenHighlight],
      [frame],
      { x: 0, y: 0, scale: 1 },
      "light",
      null,
      INK_OVERSCAN_PX,
      framesById,
      collapsedCtx,
    );
    expect(ctx.save).not.toHaveBeenCalled();
  });

  it("applies reflow delta translation (ox + dx, oy + dy) and stretches span-pair snapped arrows", () => {
    const stroke: InkStroke = {
      id: "s-reflow",
      space: "page",
      pageId: "page-1",
      tool: "pencil",
      color: "#B84430",
      size: 2.5,
      opacity: 0.7,
      points: [
        { x: 60, y: 122, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
        { x: 180, y: 122, pressure: 0.6, tiltX: 0, tiltY: 0, t: 10 },
      ],
      anchor: {
        kind: "text-range",
        pageId: "page-1",
        blockId: "p-below",
        charStart: 0,
        charEnd: 12,
        exactText: "Moved phrase",
        contextBefore: "",
        contextAfter: "",
        baselineOffsetY: 0,
        commitOriginX: 60,
        commitOriginY: 118,
      },
      createdAt: "2026-12-25T00:00:00.000Z",
    };

    const arrow: InkStroke = {
      id: "s-arrow-pair",
      space: "page",
      pageId: "page-1",
      tool: "pencil",
      color: "#1F2328",
      size: 2.5,
      opacity: 0.92,
      points: [{ x: 60, y: 60, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
      snappedShape: { kind: "arrow", x1: 60, y1: 60, x2: 120, y2: 118 },
      anchor: {
        kind: "span-pair",
        layoutMode: "arrow",
        start: {
          kind: "block",
          pageId: "page-1",
          blockId: "p-above",
          edge: "body",
          dx: 20,
          dy: 10,
          commitOriginX: 40,
          commitOriginY: 50,
        },
        end: {
          kind: "block",
          pageId: "page-1",
          blockId: "p-below",
          edge: "body",
          dx: 80,
          dy: 18,
          commitOriginX: 40,
          commitOriginY: 100,
        },
      },
      createdAt: "2026-12-25T00:00:00.000Z",
    };

    // p-above stays at y=50; p-below shifts down by +140px (from 100 -> 240, text from 118 -> 258)
    const reflowedCtx: BlockLayoutContext = {
      framesById,
      getBlockBox: (_pid, bid) => {
        if (bid === "p-above") return { x: 40, y: 50, width: 600, height: 30, visible: true };
        if (bid === "p-below") return { x: 40, y: 240, width: 600, height: 40, visible: true };
        return null;
      },
      getTextRangeRects: (_pid, bid) =>
        bid === "p-below" ? [{ x: 60, y: 240, width: 120, height: 18 }] : null,
    };

    const bounds = getStrokeWorldBounds(stroke, framesById, reflowedCtx);
    expect(bounds).not.toBeNull();
    // frame.y (200) + dy (258 - 118 = 140) + local y (122) - pad (8) = 454
    expect(bounds!.y).toBeCloseTo(200 + 140 + 122 - 8, 4);

    // Hit-test misses old Y (200 + 122 = 322), hits live reflowed Y (200 + 140 + 122 = 462)
    expect(hitTestStroke(220, 322, stroke, framesById, 8, reflowedCtx)).toBe(false);
    expect(hitTestStroke(220, 462, stroke, framesById, 8, reflowedCtx)).toBe(true);

    // Span-pair snapped arrow stretches endpoint from world y=318 to y=458 (200 + 118 + 140)
    expect(hitTestStroke(220, 458, arrow, framesById, 8, reflowedCtx)).toBe(true);

    const ctx = makeMockCtx();
    drawInkStroke(ctx, arrow, framesById, "light", true, reflowedCtx);
    expect(ctx.moveTo).toHaveBeenCalledWith(160, 260);
    expect(ctx.lineTo).toHaveBeenCalled();
    const arrowBounds = getStrokeWorldBounds(arrow, framesById, reflowedCtx);
    expect(arrowBounds).not.toBeNull();
    expect(arrowBounds!.y + arrowBounds!.height).toBeGreaterThanOrEqual(458);
  });
});
