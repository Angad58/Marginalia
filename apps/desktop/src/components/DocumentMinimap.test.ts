import { describe, expect, it } from "vitest";
import type { CameraState, PageFrame } from "@marginalia/shared";
import {
  MINIMAP_MIN_LENS_H,
  MINIMAP_MIN_LENS_W,
  MINIMAP_PAD_Y,
  MINIMAP_WIDTH,
  computeMinimapLayout,
  findMinimapPageAtY,
} from "./DocumentMinimap";

function makeContinuousFrames(count: number, width = 816, height = 1056, gap = 34): PageFrame[] {
  const frames: PageFrame[] = [];
  let y = 0;
  for (let i = 0; i < count; i++) {
    frames.push({
      id: `page-${i + 1}`,
      index: i,
      x: 0,
      y,
      width,
      height,
      locked: true,
    });
    y += height + gap;
  }
  return frames;
}

describe("computeMinimapLayout", () => {
  it("handles empty frames safely without NaN or throwing", () => {
    const layout = computeMinimapLayout([], { x: 0, y: 0, scale: 1 }, 1280, 800, MINIMAP_WIDTH, 600);
    expect(layout.worldBounds).toEqual({
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
      width: 0,
      height: 0,
    });
    expect(layout.pageRects).toEqual([]);
    expect(layout.viewportLens).toEqual({ top: 0, height: 0, left: 0, width: 0 });
    expect(layout.minimapYToWorldY(120)).toBe(0);
  });

  it("maps multi-page continuous documents preserving aspect ratios, order, and gaps", () => {
    const frames = makeContinuousFrames(5, 816, 1056, 34);
    const camera: CameraState = { x: 232, y: 40, scale: 1 };
    const layout = computeMinimapLayout(frames, camera, 1280, 800, 88, 600);

    // 5 pages * 1056 + 4 gaps * 34 = 5280 + 136 = 5416
    expect(layout.worldBounds).toEqual({
      minX: 0,
      minY: 0,
      maxX: 816,
      maxY: 5416,
      width: 816,
      height: 5416,
    });

    expect(layout.pageRects).toHaveLength(5);
    expect(layout.scale).toBeGreaterThan(0);

    // Every page rect fits strictly inside the minimap column and preserves aspect ratio
    for (let i = 0; i < layout.pageRects.length; i++) {
      const r = layout.pageRects[i]!;
      expect(r.frameId).toBe(`page-${i + 1}`);
      expect(r.pageIndex).toBe(i);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(88);
      expect(r.y).toBeGreaterThanOrEqual(MINIMAP_PAD_Y - 1e-6);
      expect(r.y + r.height).toBeLessThanOrEqual(600);
      expect(r.width / r.height).toBeCloseTo(816 / 1056, 5);

      if (i > 0) {
        const prev = layout.pageRects[i - 1]!;
        const gapPx = r.y - (prev.y + prev.height);
        expect(gapPx).toBeCloseTo(34 * layout.scale, 5);
      }
    }

    // Horizontally centered inside mapWidth
    const first = layout.pageRects[0]!;
    expect(first.x).toBeCloseTo((88 - first.width) / 2, 5);
  });

  it("fits very tall multi-page documents vertically within the minimap height", () => {
    const frames = makeContinuousFrames(24, 816, 1056, 34);
    const layout = computeMinimapLayout(frames, { x: 200, y: 0, scale: 1 }, 1280, 800, 88, 520);

    const first = layout.pageRects[0]!;
    const last = layout.pageRects[layout.pageRects.length - 1]!;

    expect(first.y).toBeCloseTo(MINIMAP_PAD_Y, 5);
    expect(last.y + last.height).toBeCloseTo(520 - MINIMAP_PAD_Y, 5);
  });

  it("handles freeform scattered frames with negative coordinates cleanly", () => {
    const frames: PageFrame[] = [
      { id: "a", index: 0, x: -300, y: -200, width: 600, height: 800, locked: false },
      { id: "b", index: 1, x: 500, y: 400, width: 600, height: 800, locked: false },
    ];
    const layout = computeMinimapLayout(frames, { x: 0, y: 0, scale: 1 }, 1200, 800, 88, 400);

    expect(layout.worldBounds).toEqual({
      minX: -300,
      minY: -200,
      maxX: 1100,
      maxY: 1200,
      width: 1400,
      height: 1400,
    });

    const rectA = layout.pageRects[0]!;
    const rectB = layout.pageRects[1]!;
    expect(rectA.x).toBeLessThan(rectB.x);
    expect(rectA.y).toBeLessThan(rectB.y);
    expect(rectA.x).toBeGreaterThanOrEqual(0);
    expect(rectB.x + rectB.width).toBeLessThanOrEqual(88);
    expect(rectB.y + rectB.height).toBeLessThanOrEqual(400);
  });

  it("clamps viewportLens strictly inside minimap bounds across scroll & zoom extremes", () => {
    const frames = makeContinuousFrames(6, 816, 1056, 34);
    const mapW = 88;
    const mapH = 500;

    // 1. Normal mid-document reading window
    const midCam: CameraState = { x: 232, y: -2200, scale: 1 };
    const midLayout = computeMinimapLayout(frames, midCam, 1280, 800, mapW, mapH);
    expect(midLayout.viewportLens.top).toBeGreaterThan(0);
    expect(midLayout.viewportLens.top + midLayout.viewportLens.height).toBeLessThan(mapH);
    expect(midLayout.viewportLens.height).toBeCloseTo(800 * midLayout.scale, 4);
    expect(midLayout.viewportLens.left).toBe(0);
    expect(midLayout.viewportLens.width).toBe(mapW);

    // 2. Scrolled far above top of document -> clamped to top with minimum visible lens height
    const farAbove = computeMinimapLayout(frames, { x: 232, y: 5000, scale: 1 }, 1280, 800, mapW, mapH);
    expect(farAbove.viewportLens.top).toBe(0);
    expect(farAbove.viewportLens.height).toBeGreaterThanOrEqual(MINIMAP_MIN_LENS_H);
    expect(farAbove.viewportLens.top + farAbove.viewportLens.height).toBeLessThanOrEqual(mapH);

    // 3. Scrolled far below bottom of document -> clamped to bottom edge
    const farBelow = computeMinimapLayout(frames, { x: 232, y: -20000, scale: 1 }, 1280, 800, mapW, mapH);
    expect(farBelow.viewportLens.top).toBeGreaterThanOrEqual(0);
    expect(farBelow.viewportLens.top + farBelow.viewportLens.height).toBeCloseTo(mapH, 5);
    expect(farBelow.viewportLens.height).toBeGreaterThanOrEqual(MINIMAP_MIN_LENS_H);

    // 4. Zoomed way out covering entire document -> lens fills full minimap without overflowing
    const zoomedOut = computeMinimapLayout(frames, { x: 500, y: 50, scale: 0.1 }, 1280, 800, mapW, mapH);
    expect(zoomedOut.viewportLens.top).toBe(0);
    expect(zoomedOut.viewportLens.height).toBe(mapH);
    expect(zoomedOut.viewportLens.left).toBe(0);
    expect(zoomedOut.viewportLens.width).toBe(mapW);

    // 4b. Partially scrolled above page 1 -> top clamps to 0 while bottom tracks visible extent
    const partialTop = computeMinimapLayout(frames, { x: 500, y: 500, scale: 0.1 }, 1280, 800, mapW, mapH);
    expect(partialTop.viewportLens.top).toBe(0);
    expect(partialTop.viewportLens.height).toBeGreaterThan(MINIMAP_MIN_LENS_H);
    expect(partialTop.viewportLens.height).toBeLessThan(mapH);

    // 5. Zoomed deep in (5x) on center of page 2 -> lens shrinks accurately and stays >= min size
    const zoomedIn = computeMinimapLayout(frames, { x: -1200, y: -6500, scale: 5 }, 1280, 800, mapW, mapH);
    expect(zoomedIn.viewportLens.width).toBeGreaterThanOrEqual(MINIMAP_MIN_LENS_W);
    expect(zoomedIn.viewportLens.width).toBeLessThan(mapW);
    expect(zoomedIn.viewportLens.left).toBeGreaterThan(0);
    expect(zoomedIn.viewportLens.left + zoomedIn.viewportLens.width).toBeLessThanOrEqual(mapW);
    expect(zoomedIn.viewportLens.height).toBeGreaterThanOrEqual(MINIMAP_MIN_LENS_H);
    expect(zoomedIn.viewportLens.top + zoomedIn.viewportLens.height).toBeLessThanOrEqual(mapH);
  });

  it("maintains exact round-trip accuracy for minimapYToWorldY across all pages and clamps out-of-range clicks", () => {
    const frames = makeContinuousFrames(8, 816, 1056, 34);
    const layout = computeMinimapLayout(frames, { x: 200, y: 0, scale: 1 }, 1280, 800, 88, 620);

    // Every page top, midpoint, and bottom round-trips cleanly
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i]!;
      const rect = layout.pageRects[i]!;

      expect(layout.minimapYToWorldY(rect.y)).toBeCloseTo(frame.y, 6);
      expect(layout.minimapYToWorldY(rect.y + rect.height / 2)).toBeCloseTo(
        frame.y + frame.height / 2,
        6,
      );
      expect(layout.minimapYToWorldY(rect.y + rect.height)).toBeCloseTo(
        frame.y + frame.height,
        6,
      );
    }

    // Arbitrary sample points across worldBounds round-trip via worldYToMinimapY -> minimapYToWorldY
    const samples = [0, 125.5, 1090, 2750.25, 5120.75, layout.worldBounds.maxY];
    for (const wy of samples) {
      const localY = layout.worldYToMinimapY(wy);
      expect(layout.minimapYToWorldY(localY)).toBeCloseTo(wy, 6);
    }

    // Out-of-bounds localY clamps safely to [minY, maxY]
    expect(layout.minimapYToWorldY(-100)).toBe(layout.worldBounds.minY);
    expect(layout.minimapYToWorldY(0)).toBe(layout.worldBounds.minY);
    expect(layout.minimapYToWorldY(9999)).toBe(layout.worldBounds.maxY);
  });
});

describe("findMinimapPageAtY", () => {
  it("resolves exact page under cursor and falls back to nearest page in gaps or margins", () => {
    const frames = makeContinuousFrames(4, 816, 1056, 34);
    const layout = computeMinimapLayout(frames, { x: 200, y: 0, scale: 1 }, 1280, 800, 88, 600);

    expect(findMinimapPageAtY([], 50)).toBeNull();

    // Direct hits on each page
    for (const rect of layout.pageRects) {
      const hit = findMinimapPageAtY(layout.pageRects, rect.y + rect.height / 2);
      expect(hit?.pageIndex).toBe(rect.pageIndex);
    }

    // Above page 1 resolves to page 1; below last page resolves to last page
    expect(findMinimapPageAtY(layout.pageRects, 0)?.pageIndex).toBe(0);
    expect(findMinimapPageAtY(layout.pageRects, 595)?.pageIndex).toBe(3);
  });
});
