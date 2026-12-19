import { describe, expect, it } from "vitest";
import type { InkStroke, PageFrame } from "@marginalia/shared";
import { pushHistory, redoHistory, resetContinuousLayout, undoHistory, type HistoryState } from "./studioState";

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

describe("Studio Undo/Redo & Layout Helpers", () => {
  it("supports clean undo and redo stacks and clears redo on new edits", () => {
    let h: HistoryState = { past: [], present: [], future: [] };
    const s1 = mockStroke("1");
    const s2 = mockStroke("2");

    h = pushHistory(h, [s1]);
    h = pushHistory(h, [s1, s2]);
    expect(h.present.map((s) => s.id)).toEqual(["1", "2"]);

    h = undoHistory(h);
    expect(h.present.map((s) => s.id)).toEqual(["1"]);

    h = redoHistory(h);
    expect(h.present.map((s) => s.id)).toEqual(["1", "2"]);

    h = undoHistory(h);
    h = pushHistory(h, [s1, mockStroke("3")]);
    expect(h.future).toHaveLength(0);
    expect(h.present.map((s) => s.id)).toEqual(["1", "3"]);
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
