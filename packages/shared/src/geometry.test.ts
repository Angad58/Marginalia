import { describe, expect, it } from "vitest";
import {
  computeElasticArrowPath,
  computeReadingWidthCamera,
  computeZoomAdjustedStrokeSize,
  eraseStrokePartial,
  findPageAtWorldPoint,
  hitTestStroke,
  pageLocalToWorld,
  recognizeQuickShape,
  screenToWorld,
  solveMarginSlot,
  worldToPageLocal,
  worldToScreen,
  zoomCameraAtScreenPoint,
} from "./geometry.js";
import type { InkPoint, InkStroke, PageFrame } from "./schema.js";

const sampleFrames: PageFrame[] = [
  { id: "p1", index: 0, x: 0, y: 0, width: 760, height: 1020, locked: true },
  { id: "p2", index: 1, x: 0, y: 1052, width: 760, height: 1020, locked: true },
];

describe("Camera & Coordinate Transforms", () => {
  it("round-trips screen <-> world coordinates accurately", () => {
    const cam = { x: 240, y: -120, scale: 1.75 };
    const world = screenToWorld(590, 405, cam);
    const screen = worldToScreen(world.x, world.y, cam);
    expect(screen.x).toBeCloseTo(590, 5);
    expect(screen.y).toBeCloseTo(405, 5);
  });

  it("keeps the focal world point stationary when zooming around cursor", () => {
    const cam = { x: 180, y: 60, scale: 1.0 };
    const focusScreen = { x: 620, y: 310 };
    const before = screenToWorld(focusScreen.x, focusScreen.y, cam);
    const zoomed = zoomCameraAtScreenPoint(cam, 2.25, focusScreen.x, focusScreen.y);
    const after = screenToWorld(focusScreen.x, focusScreen.y, zoomed);
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
  });

  it("converts page-local coordinates and detects hits on pages", () => {
    const frame = sampleFrames[1]!;
    const local = worldToPageLocal(120, 1152, frame);
    expect(local).toEqual({ x: 120, y: 100 });
    expect(pageLocalToWorld(local.x, local.y, frame)).toEqual({ x: 120, y: 1152 });
    expect(findPageAtWorldPoint(120, 1152, sampleFrames)?.id).toBe("p2");
    expect(findPageAtWorldPoint(-200, 1152, sampleFrames)).toBeUndefined();
  });

  it("centers reading width neatly inside the viewport", () => {
    const cam = computeReadingWidthCamera(sampleFrames, 1440, 900, 0.25);
    const leftEdge = worldToScreen(0, 0, cam).x;
    const rightEdge = worldToScreen(760, 0, cam).x;
    expect(leftEdge + rightEdge).toBeCloseTo(1440, 3);
  });
});

describe("QuickShape Recognizer", () => {
  const makeLine = (x1: number, y1: number, x2: number, y2: number, wobble = 2): InkPoint[] =>
    Array.from({ length: 12 }, (_, i) => {
      const t = i / 11;
      return {
        x: x1 + (x2 - x1) * t,
        y: y1 + (y2 - y1) * t + Math.sin(t * Math.PI * 3) * wobble,
        pressure: 0.5,
        tiltX: 0,
        tiltY: 0,
        t: i * 16,
      };
    });

  it("snaps a slightly wobbly near-horizontal underline to a perfectly level line", () => {
    const pts = makeLine(80, 220, 420, 228, 3);
    const shape = recognizeQuickShape(pts);
    expect(shape).not.toBeNull();
    expect(shape?.kind).toBe("line");
    expect(shape?.y1).toBe(220);
    expect(shape?.y2).toBe(220);
  });

  it("rejects highly curved scribbles from snapping to a line", () => {
    const scribble: InkPoint[] = Array.from({ length: 24 }, (_, i) => {
      const a = (i / 23) * Math.PI * 2;
      return {
        x: 200 + Math.cos(a) * 60,
        y: 200 + Math.sin(a) * 60,
        pressure: 0.5,
        tiltX: 0,
        tiltY: 0,
        t: i * 12,
      };
    });
    expect(recognizeQuickShape(scribble)).toBeNull();
  });

  it("snaps to an arrow when forceArrow is set", () => {
    const pts = makeLine(100, 100, 340, 260, 4);
    const shape = recognizeQuickShape(pts, { forceArrow: true });
    expect(shape?.kind).toBe("arrow");
  });
});

describe("Collision-Free Margin Callout Solver", () => {
  it("packs 10 notes targeting the exact same line with zero overlaps", () => {
    const placed: Array<{ y: number; height: number }> = [];
    const cardHeight = 96;
    const gap = 14;
    for (let i = 0; i < 10; i++) {
      const y = solveMarginSlot(300, cardHeight, placed, gap);
      placed.push({ y, height: cardHeight });
    }
    const sorted = [...placed].sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const curr = sorted[i]!;
      expect(curr.y).toBeGreaterThanOrEqual(prev.y + prev.height + gap - 0.001);
    }
  });
});

describe("Elastic Arrow Geometry & Stroke Hit Testing", () => {
  it("connects the nearest edges of a highlight and a right-margin card", () => {
    const arrow = computeElasticArrowPath(
      { x: 100, y: 240, width: 320, height: 18 },
      { x: 810, y: 210, width: 240, height: 100 },
    );
    expect(arrow.start.x).toBe(810);
    expect(arrow.end.x).toBe(424);
    expect(arrow.pathD.startsWith("M 810.0")).toBe(true);
    expect(arrow.arrowHeadPoints).toHaveLength(3);
  });

  it("hit-tests page-local strokes correctly in world coordinates", () => {
    const framesById = new Map(sampleFrames.map((f) => [f.id, f]));
    const stroke: InkStroke = {
      id: "s1",
      space: "page",
      pageId: "p2",
      tool: "pen",
      color: "#1F2328",
      size: 3,
      opacity: 1,
      points: [
        { x: 40, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 240, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100 },
      ],
      createdAt: "2026-12-19T00:00:00Z",
    };
    // p2 starts at world y=1052, so stroke is at world y=1152
    expect(hitTestStroke(140, 1154, stroke, framesById, 8)).toBe(true);
    expect(hitTestStroke(140, 100, stroke, framesById, 8)).toBe(false);
  });
});

describe("Partial Stroke Eraser & Zoom-Adjusted Stroke Sizing", () => {
  const sampleLine = (x1: number, y1: number, x2: number, y2: number): InkPoint[] =>
    Array.from({ length: 41 }, (_, i) => {
      const t = i / 40;
      return {
        x: x1 + (x2 - x1) * t,
        y: y1 + (y2 - y1) * t,
        pressure: 0.55,
        tiltX: 0,
        tiltY: 0,
        t: i * 5,
      };
    });

  it("slices only the middle of a stroke into 2 clean continuous pieces while leaving untouched strokes identical", () => {
    const stroke: InkStroke = {
      id: "line-1",
      space: "world",
      tool: "fine-pen",
      color: "#1F2328",
      size: 2.4,
      opacity: 0.9,
      points: sampleLine(0, 50, 200, 50),
      createdAt: "2026-12-20T00:00:00Z",
    };

    const miss = eraseStrokePartial(stroke, 100, 120, 10);
    expect(miss.hit).toBe(false);
    expect(miss.replacementStrokes[0]).toBe(stroke);

    const cut = eraseStrokePartial(stroke, 100, 50, 20);
    expect(cut.hit).toBe(true);
    expect(cut.replacementStrokes).toHaveLength(2);
    const leftPiece = cut.replacementStrokes[0]!;
    const rightPiece = cut.replacementStrokes[1]!;
    expect(leftPiece.points[leftPiece.points.length - 1]!.x).toBeLessThan(82);
    expect(rightPiece.points[0]!.x).toBeGreaterThan(118);
  });

  it("partially erases a snapped straight line by densifying and slicing cleanly", () => {
    const snapped: InkStroke = {
      id: "snap-1",
      space: "world",
      tool: "pencil",
      color: "#C9303E",
      size: 3,
      opacity: 0.7,
      points: sampleLine(0, 100, 240, 100),
      snappedShape: { kind: "line", x1: 0, y1: 100, x2: 240, y2: 100 },
      createdAt: "2026-12-20T00:00:00Z",
    };
    const res = eraseStrokePartial(snapped, 120, 100, 18);
    expect(res.hit).toBe(true);
    expect(res.replacementStrokes).toHaveLength(2);
    expect(res.replacementStrokes[0]!.snappedShape).toBeUndefined();
  });

  it("refines sticky stroke width cleanly relative to zoom clarity while honoring the 1.4px floor", () => {
    expect(computeZoomAdjustedStrokeSize(3.0, 1.0)).toBe(3.0);
    expect(computeZoomAdjustedStrokeSize(3.0, 2.0)).toBeLessThan(2.4);
    expect(computeZoomAdjustedStrokeSize(3.0, 2.0)).toBeGreaterThan(1.8);
    expect(computeZoomAdjustedStrokeSize(1.4, 3.0)).toBe(1.4);
    expect(computeZoomAdjustedStrokeSize(6.0, 2.0)).toBeGreaterThan(computeZoomAdjustedStrokeSize(3.0, 2.0));
  });
});
