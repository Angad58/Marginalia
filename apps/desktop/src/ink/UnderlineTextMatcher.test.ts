import { describe, expect, it } from "vitest";
import type { InkStroke } from "@marginalia/shared";
import {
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
});
