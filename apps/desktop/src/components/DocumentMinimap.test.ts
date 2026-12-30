import { describe, expect, it } from "vitest";
import type { CameraState, PageFrame } from "@marginalia/shared";
import {
  MINIMAP_MAX_SCALE,
  MINIMAP_MIN_LENS_H,
  MINIMAP_MIN_LENS_W,
  MINIMAP_PAD_X,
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
    expect(layout.scrollTop).toBe(0);
    expect(layout.trackHeight).toBe(600);
    expect(layout.maxScrollTop).toBe(0);
    expect(layout.pageRects).toEqual([]);
    expect(layout.viewportLens).toEqual({ top: 0, height: 0, left: 0, width: 0 });
    expect(layout.minimapYToWorldY(120)).toBe(0);
    expect(layout.scrubYToWorldY(120)).toBe(0);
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

    const innerW = 88 - MINIMAP_PAD_X * 2;
    expect(layout.scale).toBeCloseTo(Math.min(MINIMAP_MAX_SCALE, innerW / 816), 6);
    expect(layout.scrollTop).toBe(0);
    expect(layout.maxScrollTop).toBe(0);
    expect(layout.trackHeight).toBe(600);
    expect(layout.pageRects).toHaveLength(5);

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

  it("renders long multi-page documents as a VS Code-style windowed minimap with proportional scrollTop", () => {
    const frames = makeContinuousFrames(24, 816, 1056, 34);
    const mapW = MINIMAP_WIDTH;
    const mapH = 520;
    const innerW = mapW - MINIMAP_PAD_X * 2;
    const expectedScale = Math.min(MINIMAP_MAX_SCALE, innerW / 816);
    const totalHeight = frames[frames.length - 1]!.y + frames[frames.length - 1]!.height;
    const expectedTrackHeight = totalHeight * expectedScale + MINIMAP_PAD_Y * 2;
    const expectedMaxScrollTop = expectedTrackHeight - mapH;

    // 1. Top of document: scrollTop === 0, page 1 starts at padY, lens at top showing after-context
    const topLayout = computeMinimapLayout(frames, { x: 200, y: 0, scale: 1 }, 1280, 800, mapW, mapH);
    expect(topLayout.scale).toBeCloseTo(expectedScale, 6);
    expect(topLayout.trackHeight).toBeGreaterThan(mapH);
    expect(topLayout.trackHeight).toBeCloseTo(expectedTrackHeight, 5);
    expect(topLayout.maxScrollTop).toBeCloseTo(expectedMaxScrollTop, 5);
    expect(topLayout.scrollTop).toBe(0);
    expect(topLayout.pageRects[0]!.width).toBeCloseTo(innerW, 5);
    expect(topLayout.pageRects[0]!.y).toBeCloseTo(MINIMAP_PAD_Y, 5);
    expect(topLayout.viewportLens.top).toBeCloseTo(MINIMAP_PAD_Y, 5);

    // 2. Middle of document: scrollTop advances proportionally, lens centered with before/after context
    const midWorldTop = (totalHeight - 800) / 2;
    const midLayout = computeMinimapLayout(
      frames,
      { x: 200, y: -midWorldTop, scale: 1 },
      1280,
      800,
      mapW,
      mapH,
    );
    expect(midLayout.scrollTop).toBeGreaterThan(0);
    expect(midLayout.scrollTop).toBeLessThan(midLayout.maxScrollTop);
    expect(midLayout.scrollTop).toBeCloseTo(expectedMaxScrollTop * 0.5, 4);

    const midLensCenter = midLayout.viewportLens.top + midLayout.viewportLens.height / 2;
    expect(midLensCenter).toBeCloseTo(mapH / 2, 0);

    // Pages exist both above and below the visible lens window (surrounding context)
    const visibleBefore = midLayout.pageRects.some(
      (r) => r.y + r.height > 0 && r.y < midLayout.viewportLens.top,
    );
    const visibleAfter = midLayout.pageRects.some(
      (r) => r.y > midLayout.viewportLens.top + midLayout.viewportLens.height && r.y < mapH,
    );
    expect(visibleBefore).toBe(true);
    expect(visibleAfter).toBe(true);

    // 3. Bottom of document: scrollTop === maxScrollTop, last page ends at mapH - padY, lens at bottom
    const bottomWorldTop = totalHeight - 800;
    const bottomLayout = computeMinimapLayout(
      frames,
      { x: 200, y: -bottomWorldTop, scale: 1 },
      1280,
      800,
      mapW,
      mapH,
    );
    expect(bottomLayout.scrollTop).toBeCloseTo(bottomLayout.maxScrollTop, 5);
    const lastRect = bottomLayout.pageRects[bottomLayout.pageRects.length - 1]!;
    expect(lastRect.y + lastRect.height).toBeCloseTo(mapH - MINIMAP_PAD_Y, 5);
    expect(bottomLayout.viewportLens.top + bottomLayout.viewportLens.height).toBeCloseTo(
      mapH - MINIMAP_PAD_Y,
      5,
    );
  });

  it("preserves scale and page width without thinning when expanding a long dropdown", () => {
    const mapW = MINIMAP_WIDTH;
    const mapH = 600;
    const innerW = mapW - MINIMAP_PAD_X * 2;
    const collapsedFrames: PageFrame[] = [
      { id: "doc-1", index: 0, x: 0, y: 0, width: 794, height: 1123, locked: true },
    ];
    const expandedFrames: PageFrame[] = [
      { id: "doc-1", index: 0, x: 0, y: 0, width: 794, height: 15000, locked: true },
    ];

    const collapsed = computeMinimapLayout(
      collapsedFrames,
      { x: 200, y: 0, scale: 1 },
      1280,
      800,
      mapW,
      mapH,
    );
    const expanded = computeMinimapLayout(
      expandedFrames,
      { x: 200, y: -4000, scale: 1 },
      1280,
      800,
      mapW,
      mapH,
    );

    expect(expanded.scale).toBeCloseTo(collapsed.scale, 6);
    expect(expanded.pageRects[0]!.width).toBeCloseTo(collapsed.pageRects[0]!.width, 6);
    expect(expanded.pageRects[0]!.width).toBeCloseTo(innerW, 5);
    expect(expanded.trackHeight).toBeCloseTo(15000 * expanded.scale + MINIMAP_PAD_Y * 2, 5);
    expect(expanded.maxScrollTop).toBeGreaterThan(0);
    expect(expanded.scrollTop).toBeGreaterThan(0);
    expect(expanded.scrollTop).toBeLessThan(expanded.maxScrollTop);

    // Narrow synthetic frame respects MINIMAP_MAX_SCALE cap
    const narrowFrames: PageFrame[] = [
      { id: "narrow", index: 0, x: 0, y: 0, width: 200, height: 600, locked: false },
    ];
    const narrow = computeMinimapLayout(narrowFrames, { x: 0, y: 0, scale: 1 }, 1280, 800, mapW, mapH);
    expect(narrow.scale).toBe(MINIMAP_MAX_SCALE);
    expect(narrow.pageRects[0]!.width).toBeCloseTo(200 * MINIMAP_MAX_SCALE, 6);
    expect(narrow.pageRects[0]!.x).toBeCloseTo((mapW - 200 * MINIMAP_MAX_SCALE) / 2, 6);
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

    // 6. Extreme zoom-out on a very tall 24-page document keeps lens clamped inside minimap
    const tallFrames = makeContinuousFrames(24, 816, 1056, 34);
    const tallZoomedOut = computeMinimapLayout(
      tallFrames,
      { x: 500, y: -1000, scale: 0.1 },
      1280,
      800,
      mapW,
      mapH,
    );
    expect(tallZoomedOut.viewportLens.top).toBeGreaterThanOrEqual(0);
    expect(tallZoomedOut.viewportLens.top + tallZoomedOut.viewportLens.height).toBeLessThanOrEqual(mapH);
    expect(tallZoomedOut.viewportLens.height).toBeGreaterThanOrEqual(MINIMAP_MIN_LENS_H);
  });

  it("maintains exact round-trip accuracy for minimapYToWorldY (including scrollTop > 0) and clamps out-of-range clicks", () => {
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

    // Windowed tall document with scrollTop > 0 also round-trips accurately
    const tallFrames = makeContinuousFrames(24, 816, 1056, 34);
    const scrolled = computeMinimapLayout(
      tallFrames,
      { x: 200, y: -12000, scale: 1 },
      1280,
      800,
      88,
      520,
    );
    expect(scrolled.scrollTop).toBeGreaterThan(0);

    for (const wy of [0, 5000, 12400, 18500, scrolled.worldBounds.maxY]) {
      const localY = scrolled.worldYToMinimapY(wy);
      expect(scrolled.minimapYToWorldY(localY)).toBeCloseTo(wy, 6);
    }

    // Visible clicks inside [0, 520] map strictly monotonically inside [minY, maxY]
    const visiblePoints = [10, 130, 260, 390, 510].map((y) => scrolled.minimapYToWorldY(y));
    for (let i = 1; i < visiblePoints.length; i++) {
      expect(visiblePoints[i]!).toBeGreaterThan(visiblePoints[i - 1]!);
    }
  });

  it("maps scrubYToWorldY monotonically from top lens center to bottom lens center across full document", () => {
    const mapW = MINIMAP_WIDTH;
    const mapH = 520;
    const tallFrames = makeContinuousFrames(24, 816, 1056, 34);
    const vpH = 800;
    const layout = computeMinimapLayout(
      tallFrames,
      { x: 200, y: -10000, scale: 1 },
      1280,
      vpH,
      mapW,
      mapH,
    );

    const rawLensH = vpH * layout.scale;
    const halfLensH = Math.max(MINIMAP_MIN_LENS_H, rawLensH) / 2;
    const minCenter = MINIMAP_PAD_Y + halfLensH;
    const maxCenter = mapH - MINIMAP_PAD_Y - halfLensH;

    // Endpoints map to [minY + vpH/2, maxY - vpH/2]
    const topTarget = layout.scrubYToWorldY(minCenter);
    const bottomTarget = layout.scrubYToWorldY(maxCenter);
    expect(topTarget).toBeCloseTo(layout.worldBounds.minY + vpH / 2, 4);
    expect(bottomTarget).toBeCloseTo(layout.worldBounds.maxY - vpH / 2, 4);

    // Clamps outside [minCenter, maxCenter]
    expect(layout.scrubYToWorldY(-100)).toBeCloseTo(topTarget, 6);
    expect(layout.scrubYToWorldY(9999)).toBeCloseTo(bottomTarget, 6);

    // Strictly monotonic across drag positions
    const steps = 8;
    let prev = Number.NEGATIVE_INFINITY;
    for (let i = 0; i <= steps; i++) {
      const y = minCenter + ((maxCenter - minCenter) * i) / steps;
      const worldY = layout.scrubYToWorldY(y);
      expect(worldY).toBeGreaterThan(prev);
      prev = worldY;
    }

    // Extreme zoom-out (rawLensH >= innerH) stays finite and monotonic
    const zoomedOutTall = computeMinimapLayout(
      tallFrames,
      { x: 200, y: -1000, scale: 0.12 },
      1280,
      vpH,
      mapW,
      mapH,
    );
    const zTop = zoomedOutTall.scrubYToWorldY(MINIMAP_PAD_Y);
    const zMid = zoomedOutTall.scrubYToWorldY(mapH / 2);
    const zBot = zoomedOutTall.scrubYToWorldY(mapH - MINIMAP_PAD_Y);
    expect(Number.isFinite(zTop)).toBe(true);
    expect(Number.isFinite(zMid)).toBe(true);
    expect(Number.isFinite(zBot)).toBe(true);
    expect(zMid).toBeGreaterThanOrEqual(zTop);
    expect(zBot).toBeGreaterThanOrEqual(zMid);

    // Short document (maxScrollTop === 0) matches minimapYToWorldY
    const shortFrames = makeContinuousFrames(3, 816, 1056, 34);
    const shortLayout = computeMinimapLayout(shortFrames, { x: 200, y: 0, scale: 1 }, 1280, vpH, mapW, 600);
    expect(shortLayout.maxScrollTop).toBe(0);
    for (const y of [20, 150, 300]) {
      expect(shortLayout.scrubYToWorldY(y)).toBeCloseTo(shortLayout.minimapYToWorldY(y), 6);
    }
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

  it("resolves visible mid-document pages accurately on windowed layouts with scrollTop > 0", () => {
    const frames = makeContinuousFrames(24, 816, 1056, 34);
    // Scroll to roughly page 12 (index 11)
    const targetWorldY = frames[11]!.y;
    const layout = computeMinimapLayout(
      frames,
      { x: 200, y: -targetWorldY, scale: 1 },
      1280,
      800,
      MINIMAP_WIDTH,
      520,
    );

    expect(layout.scrollTop).toBeGreaterThan(0);

    const lensMidY = layout.viewportLens.top + layout.viewportLens.height / 2;
    const midHit = findMinimapPageAtY(layout.pageRects, lensMidY);
    expect(midHit).not.toBeNull();
    expect(midHit!.pageIndex).toBeGreaterThanOrEqual(10);
    expect(midHit!.pageIndex).toBeLessThanOrEqual(13);

    // Every page currently inside [0, 520] resolves to itself at its midpoint
    const visibleRects = layout.pageRects.filter((r) => r.y >= 0 && r.y + r.height <= 520);
    expect(visibleRects.length).toBeGreaterThan(2);
    for (const rect of visibleRects) {
      const hit = findMinimapPageAtY(layout.pageRects, rect.y + rect.height / 2);
      expect(hit?.pageIndex).toBe(rect.pageIndex);
    }
  });
});
