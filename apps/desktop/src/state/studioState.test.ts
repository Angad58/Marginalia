import { describe, expect, it } from "vitest";
import type {
  InkStroke,
  MarginCallout,
  PageFrame,
  StickyNote,
  TextHighlight,
} from "@marginalia/shared";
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
  tool: "fine-pen",
  color: "#B84430",
  size: 3,
  opacity: 0.56,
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

const mockCallout = (id: string): MarginCallout => ({
  id,
  anchorType: "highlight",
  anchorId: "h1",
  pageId: "demo-p1",
  anchorPoint: { x: 100, y: 200 },
  side: "right",
  cardOffset: { x: 42, y: 180 },
  width: 228,
  height: 116,
  typedText: "Key insight",
  inkStrokes: [],
  color: "#FFFDF7",
  createdAt: "2026-12-19T00:00:00Z",
  updatedAt: "2026-12-19T00:00:00Z",
});

const mockSticky = (id: string): StickyNote => ({
  id,
  space: "page",
  pageId: "demo-p1",
  x: 140,
  y: 260,
  width: 216,
  height: 168,
  color: "butter",
  folded: false,
  typedText: "Re-read this paragraph",
  inkStrokes: [],
  createdAt: "2026-12-19T00:00:00Z",
  updatedAt: "2026-12-19T00:00:00Z",
});

describe("Studio Undo/Redo & Layout Helpers", () => {
  it("supports unified strokes, highlights, callouts, and stickies undo/redo", () => {
    let h = createEmptyHistory();
    const s1 = mockStroke("1");
    const hl1 = mockHighlight("h1");
    const c1 = mockCallout("c1");
    const st1 = mockSticky("st1");

    h = pushHistory(h, { strokes: [s1], highlights: [hl1], callouts: [], stickies: [] });
    h = pushHistory(h, { strokes: [s1], highlights: [hl1], callouts: [c1], stickies: [st1] });
    expect(h.present.callouts.map((c) => c.id)).toEqual(["c1"]);
    expect(h.present.stickies.map((s) => s.id)).toEqual(["st1"]);

    h = undoHistory(h);
    expect(h.present.callouts).toHaveLength(0);
    expect(h.present.stickies).toHaveLength(0);

    h = redoHistory(h);
    expect(h.present.callouts.map((c) => c.id)).toEqual(["c1"]);
    expect(h.present.stickies.map((s) => s.id)).toEqual(["st1"]);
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
