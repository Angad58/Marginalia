import { describe, expect, it } from "vitest";
import {
  BookmarkEntrySchema,
  TextHighlightSchema,
  chooseOptimalStickySide,
  computeClosestGraphicAnchorPoint,
  computeElasticArrowPath,
} from "./index.js";

describe("v0.2 shared contracts & smart arrow geometry", () => {
  it("validates BookmarkEntrySchema for auto and manual bookmarks", () => {
    const manual = BookmarkEntrySchema.parse({
      id: "bm-1",
      pageId: "p-3",
      pageIndex: 2,
      cameraX: -40,
      cameraY: -1200,
      scale: 1.05,
      label: "Transformer Figure 1",
      note: "Re-read Multi-Head Attention equations",
      kind: "manual",
      createdAt: "2026-12-25T00:00:00Z",
      updatedAt: "2026-12-25T00:00:00Z",
    });
    expect(manual.label).toBe("Transformer Figure 1");
    expect(manual.kind).toBe("manual");

    const auto = BookmarkEntrySchema.parse({
      id: "bm-auto",
      pageId: "p-1",
      pageIndex: 0,
      cameraX: 0,
      cameraY: 0,
      scale: 1,
      kind: "auto",
      createdAt: "2026-12-25T00:00:00Z",
      updatedAt: "2026-12-25T00:00:00Z",
    });
    expect(auto.label).toBe("");
    expect(auto.note).toBe("");
  });

  it("supports pen-circle and pen-mark highlight sources alongside legacy sources", () => {
    const circle = TextHighlightSchema.parse({
      id: "hl-c",
      pageId: "p-1",
      rects: [{ x: 80, y: 120, width: 140, height: 48 }],
      exactText: "key concept",
      source: "pen-circle",
      linkedStrokeIds: ["s-1"],
      color: "#C9303E",
      createdAt: "2026-12-25T00:00:00Z",
    });
    expect(circle.source).toBe("pen-circle");
  });

  it("chooses the closer margin for compact circles/underlines and balances wide underlines", () => {
    // Compact circle near left side of an 800px page -> left margin
    expect(
      chooseOptimalStickySide(
        { x: 90, y: 200, width: 120, height: 42 },
        800,
        { shapeKind: "circle" },
      ),
    ).toBe("left");

    // Compact circle near right side of an 800px page -> right margin
    expect(
      chooseOptimalStickySide(
        { x: 560, y: 200, width: 130, height: 42 },
        800,
        { shapeKind: "circle" },
      ),
    ).toBe("right");

    // Full-line underline with crowded right margin -> left margin
    expect(
      chooseOptimalStickySide(
        { x: 80, y: 300, width: 640, height: 20 },
        800,
        { shapeKind: "underline", leftLoad: 0, rightLoad: 2 },
      ),
    ).toBe("left");

    // Full-line underline with equal load -> defaults right
    expect(
      chooseOptimalStickySide(
        { x: 80, y: 300, width: 640, height: 20 },
        800,
        { shapeKind: "underline", leftLoad: 0, rightLoad: 0 },
      ),
    ).toBe("right");
  });

  it("anchors circled graphics at their closest outer rim point instead of center", () => {
    // Circle centered at (300, 200) with radius 60
    const circlePts = Array.from({ length: 36 }, (_, i) => {
      const a = (i / 36) * Math.PI * 2;
      return { x: 300 + Math.cos(a) * 60, y: 200 + Math.sin(a) * 60 };
    });

    // Sticky card to the right at (700, 200) -> must attach near right rim (~364, 200), NOT center (300, 200)
    const rightEdge = computeClosestGraphicAnchorPoint(circlePts, { x: 700, y: 200 }, 0, 0, 4);
    expect(rightEdge).not.toBeNull();
    expect(rightEdge!.x).toBeGreaterThan(360);
    expect(Math.abs(rightEdge!.y - 200)).toBeLessThan(8);

    // Sticky card to the left at (20, 200) -> must attach near left rim (~236, 200)
    const leftEdge = computeClosestGraphicAnchorPoint(circlePts, { x: 20, y: 200 }, 0, 0, 4);
    expect(leftEdge).not.toBeNull();
    expect(leftEdge!.x).toBeLessThan(240);

    const arrow = computeElasticArrowPath(
      { x: 240, y: 140, width: 120, height: 120 },
      { x: 650, y: 150, width: 200, height: 140 },
      rightEdge,
    );
    expect(arrow.end.x).toBeCloseTo(rightEdge!.x, 1);
    expect(arrow.end.y).toBeCloseTo(rightEdge!.y, 1);
  });
});
