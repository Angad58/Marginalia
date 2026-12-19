import { describe, expect, it } from "vitest";
import type { InkStroke, PageFrame, TextHighlight } from "@marginalia/shared";
import {
  createEmptyHistory,
  pushHistory,
  redoHistory,
  resetContinuousLayout,
  undoHistory,
} from "./studioState";

const mockStroke = (id: string): InkStroke => ({
  id,
  space: "page",
  pageId: "demo-p1",
  tool: "pen",
  color: "#B84430",
  size: 3,
  opacity: 0.96,
  points: [{ x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
  createdAt: "2026-12-19T00:00:00Z",
});

const mockHighlight = (id: string): TextHighlight => ({
  id,
  pageId: "demo-p1",
  rects: [{ x: 10, y: 10, width: 120, height: 18 }],
  exactText: "physical book",
  contextBefore: "read a",
  contextAfter: "with a pen",
  source: "mouse-highlight",
  linkedStrokeIds: [],
  color: "#F6D55C",
  createdAt: "2026-12-19T00:00:00Z",
});

describe("Studio Undo/Redo & Layout Helpers", () => {
  it("supports unified stroke + highlight undo/redo stacks and clears redo on new edits", () => {
    let h = createEmptyHistory();
    const s1 = mockStroke("1");
    const hl1 = mockHighlight("h1");

    h = pushHistory(h, { strokes: [s1], highlights: [] });
    h = pushHistory(h, { strokes: [s1], highlights: [hl1] });
    expect(h.present.strokes.map((s) => s.id)).toEqual(["1"]);
    expect(h.present.highlights.map((x) => x.id)).toEqual(["h1"]);

    h = undoHistory(h);
    expect(h.present.highlights).toHaveLength(0);

    h = redoHistory(h);
    expect(h.present.highlights.map((x) => x.id)).toEqual(["h1"]);

    h = undoHistory(h);
    h = pushHistory(h, { strokes: [s1, mockStroke("3")], highlights: [] });
    expect(h.future).toHaveLength(0);
    expect(h.present.strokes.map((s) => s.id)).toEqual(["1", "3"]);
  });

  it("restores neat vertical continuous spacing from scattered freeform frames", () => {
    const scattered: PageFrame[] = [
      { id: "p1", index: 0, x: -320, y: 120, width: 760, height: 1000, locked: false },
      { id: "p2", index: 1, x: 540, y: 150, width: 760, height: 1000, locked: false },
    ];
    const restored = resetContinuousLayout(scattered);
    expect(restored[0]).toMatchObject({ x: 0, y: 0, locked: true });
    expect(restored[1]).toMatchObject({ x: 0, y: 1034, locked: true });
  });
});
