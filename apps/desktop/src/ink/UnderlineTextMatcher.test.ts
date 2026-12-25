import { describe, expect, it } from "vitest";
import type { InkStroke } from "@marginalia/shared";
import {
  matchCircledText,
  matchLineAwareHighlight,
  matchPenUnderlineText,
  type TextWordSpan,
} from "./UnderlineTextMatcher";

const sampleWords: TextWordSpan[] = [
  // Line 1 (y=100..118)
  { index: 0, text: "When", rect: { x: 80, y: 100, width: 42, height: 18 } },
  { index: 1, text: "you", rect: { x: 128, y: 100, width: 28, height: 18 } },
  { index: 2, text: "read", rect: { x: 162, y: 100, width: 34, height: 18 } },
  { index: 3, text: "a", rect: { x: 202, y: 100, width: 10, height: 18 } },
  { index: 4, text: "physical", rect: { x: 218, y: 100, width: 62, height: 18 } },
  { index: 5, text: "book", rect: { x: 286, y: 100, width: 38, height: 18 } },
  // Line 2 (y=134..152)
  { index: 6, text: "every", rect: { x: 80, y: 134, width: 44, height: 18 } },
  { index: 7, text: "underline", rect: { x: 130, y: 134, width: 72, height: 18 } },
  { index: 8, text: "stays", rect: { x: 208, y: 134, width: 38, height: 18 } },
  { index: 9, text: "forever.", rect: { x: 252, y: 134, width: 58, height: 18 } },
];

describe("Line-Aware Highlighter & Pen Underline Text Matcher", () => {
  it("snaps a highlighter sweep strictly to the exact height of the swept words", () => {
    const sweep = [
      { x: 165, y: 108, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
      { x: 245, y: 111, pressure: 0.5, tiltX: 0, tiltY: 0, t: 40 },
      { x: 315, y: 109, pressure: 0.5, tiltX: 0, tiltY: 0, t: 80 },
    ];
    const match = matchLineAwareHighlight(sweep, sampleWords);
    expect(match).not.toBeNull();
    expect(match?.exactText).toBe("read a physical book");
    expect(match?.rects).toHaveLength(1);
    expect(match?.rects[0]).toEqual({ x: 162, y: 100, width: 162, height: 18 });
    expect(match?.contextBefore).toBe("When you");
    expect(match?.contextAfter).toBe("every underline stays forever.");
  });

  it("matches words sitting directly above a pen underline drawn slightly below the baseline", () => {
    const underline: InkStroke = {
      id: "u1",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 3,
      opacity: 0.96,
      points: [
        { x: 128, y: 155, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
        { x: 310, y: 156, pressure: 0.6, tiltX: 0, tiltY: 0, t: 90 },
      ],
      createdAt: "2026-12-19T00:00:00Z",
    };

    const match = matchPenUnderlineText(underline, sampleWords);
    expect(match).not.toBeNull();
    expect(match?.exactText).toBe("underline stays forever.");
    expect(match?.contextBefore).toContain("every");
  });

  it("ignores non-underline doodles like tall vertical strokes", () => {
    const doodle: InkStroke = {
      id: "d1",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 3,
      opacity: 0.96,
      points: [
        { x: 150, y: 90, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
        { x: 152, y: 190, pressure: 0.6, tiltX: 0, tiltY: 0, t: 90 },
      ],
      createdAt: "2026-12-19T00:00:00Z",
    };
    expect(matchPenUnderlineText(doodle, sampleWords)).toBeNull();
  });

  it("matches slightly sloped and QuickShape-held underlines cleanly", () => {
    const slopedUnderline: InkStroke = {
      id: "u-sloped",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 3,
      opacity: 0.96,
      points: [
        { x: 160, y: 118, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
        { x: 240, y: 126, pressure: 0.6, tiltX: 0, tiltY: 0, t: 45 },
        { x: 325, y: 132, pressure: 0.6, tiltX: 0, tiltY: 0, t: 90 },
      ],
      createdAt: "2026-12-19T00:00:00Z",
    };

    const slopedMatch = matchPenUnderlineText(slopedUnderline, sampleWords);
    expect(slopedMatch).not.toBeNull();
    expect(slopedMatch?.exactText).toBe("read a physical book");

    const heldQuickShape: InkStroke = {
      id: "u-held",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 3,
      opacity: 0.96,
      points: [
        { x: 218, y: 120, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
        { x: 278, y: 131, pressure: 0.6, tiltX: 0, tiltY: 0, t: 180 },
      ],
      snappedShape: {
        kind: "line",
        x1: 218,
        y1: 132,
        x2: 280,
        y2: 132,
      },
      createdAt: "2026-12-19T00:00:00Z",
    };

    const heldMatch = matchPenUnderlineText(heldQuickShape, sampleWords);
    expect(heldMatch).not.toBeNull();
    expect(heldMatch?.exactText).toBe("physical");
  });

  it("captures a single-line circled word/phrase via matchCircledText", () => {
    const cx = 250;
    const cy = 109;
    const rx = 44;
    const ry = 16;
    const points = Array.from({ length: 16 }, (_, i) => {
      const theta = (i / 15) * Math.PI * 1.92;
      return {
        x: cx + Math.cos(theta) * rx,
        y: cy + Math.sin(theta) * ry,
        pressure: 0.6,
        tiltX: 0,
        tiltY: 0,
        t: i * 12,
      };
    });

    const circle: InkStroke = {
      id: "c1",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 3,
      opacity: 0.96,
      points,
      createdAt: "2026-12-19T00:00:00Z",
    };

    const match = matchCircledText(circle, sampleWords);
    expect(match).not.toBeNull();
    expect(match?.exactText).toBe("a physical");
    expect(match?.rects).toHaveLength(1);
    expect(match?.contextBefore).toBe("When you read");
    expect(match?.contextAfter).toContain("book");
  });

  it("captures a multi-line circled passage via matchCircledText", () => {
    // Tall hand-drawn box/loop enclosing words across Line 1 and Line 2
    const points = [
      { x: 124, y: 94, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
      { x: 185, y: 92, pressure: 0.6, tiltX: 0, tiltY: 0, t: 15 },
      { x: 255, y: 95, pressure: 0.6, tiltX: 0, tiltY: 0, t: 30 },
      { x: 262, y: 124, pressure: 0.6, tiltX: 0, tiltY: 0, t: 45 },
      { x: 256, y: 158, pressure: 0.6, tiltX: 0, tiltY: 0, t: 60 },
      { x: 190, y: 160, pressure: 0.6, tiltX: 0, tiltY: 0, t: 75 },
      { x: 122, y: 156, pressure: 0.6, tiltX: 0, tiltY: 0, t: 90 },
      { x: 120, y: 125, pressure: 0.6, tiltX: 0, tiltY: 0, t: 105 },
      { x: 126, y: 98, pressure: 0.6, tiltX: 0, tiltY: 0, t: 120 },
    ];

    const multiCircle: InkStroke = {
      id: "c2",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 3,
      opacity: 0.96,
      points,
      createdAt: "2026-12-19T00:00:00Z",
    };

    const match = matchCircledText(multiCircle, sampleWords);
    expect(match).not.toBeNull();
    expect(match?.exactText).toBe("you read a physical underline stays");
    expect(match?.rects).toHaveLength(2);
    expect(match?.matchedWords).toHaveLength(6);
  });

  it("rejects open random squiggles and snapped shapes in matchCircledText", () => {
    const squiggle: InkStroke = {
      id: "sq1",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 3,
      opacity: 0.96,
      points: [
        { x: 80, y: 102, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
        { x: 105, y: 120, pressure: 0.6, tiltX: 0, tiltY: 0, t: 10 },
        { x: 135, y: 104, pressure: 0.6, tiltX: 0, tiltY: 0, t: 20 },
        { x: 165, y: 122, pressure: 0.6, tiltX: 0, tiltY: 0, t: 30 },
        { x: 195, y: 103, pressure: 0.6, tiltX: 0, tiltY: 0, t: 40 },
        { x: 225, y: 121, pressure: 0.6, tiltX: 0, tiltY: 0, t: 50 },
        { x: 255, y: 105, pressure: 0.6, tiltX: 0, tiltY: 0, t: 60 },
        { x: 290, y: 118, pressure: 0.6, tiltX: 0, tiltY: 0, t: 70 },
      ],
      createdAt: "2026-12-19T00:00:00Z",
    };

    expect(matchCircledText(squiggle, sampleWords)).toBeNull();

    const snappedLine: InkStroke = {
      ...squiggle,
      id: "sq2",
      snappedShape: { kind: "line", x1: 80, y1: 118, x2: 290, y2: 118 },
    };

    expect(matchCircledText(snappedLine, sampleWords)).toBeNull();
  });
});
