import { describe, expect, it } from "vitest";
import { computeParagraphAwarePageBreaks, splitFrameAndAnnotations } from "./pageSplitter";
import type { InkStroke, PageFrame, StickyNote, TextHighlight } from "@marginalia/shared";

describe("Paragraph-aware page splitter", () => {
  it("never cuts inside a paragraph block that crosses the target page height", () => {
    const blocks = [
      { top: 40, bottom: 260 },
      { top: 280, bottom: 620 },
      { top: 640, bottom: 920 },
      // Crosses targetHeight (1040) -> MUST move completely onto page 2!
      { top: 940, bottom: 1210 },
      { top: 1230, bottom: 1650 },
      { top: 1670, bottom: 1980 },
    ];

    const slices = computeParagraphAwarePageBreaks(blocks, 2060, 1040, 520);
    expect(slices.length).toBeGreaterThanOrEqual(2);
    // Cut between page 1 and page 2 MUST fall strictly inside the gap (920..940), never clipping either paragraph!
    expect(slices[0]!.yEnd).toBeGreaterThanOrEqual(922);
    expect(slices[0]!.yEnd).toBeLessThanOrEqual(938);
    expect(slices[1]!.yStart).toBe(slices[0]!.yEnd);
    expect(slices[slices.length - 1]!.yEnd).toBe(2060);
  });

  it("never strands an orphan heading at the bottom of a page — pushes it to the start of the next page", () => {
    const blocks = [
      { top: 40, bottom: 420 },
      { top: 440, bottom: 880 },
      // Heading right before targetHeight (1040) whose paragraph starts on Page 2
      { top: 910, bottom: 960, isHeading: true },
      { top: 980, bottom: 1320 },
      { top: 1340, bottom: 1800 },
    ];

    const slices = computeParagraphAwarePageBreaks(blocks, 1860, 1040, 520);
    expect(slices.length).toBeGreaterThanOrEqual(2);
    // Cut MUST occur BEFORE the heading (between 880 and 910), keeping heading + paragraph together on Page 2!
    expect(slices[0]!.yEnd).toBeGreaterThanOrEqual(880);
    expect(slices[0]!.yEnd).toBeLessThanOrEqual(910);
  });

  it("re-parents strokes, highlights, and sticky anchors onto their new numbered pages without shifting coordinates", () => {
    const src: PageFrame = {
      id: "web-p1",
      index: 0,
      x: 0,
      y: 0,
      width: 900,
      height: 2000,
      locked: true,
    };
    const slices = [
      { yStart: 0, yEnd: 930 },
      { yStart: 930, yEnd: 2000 },
    ];
    const strokes: InkStroke[] = [
      {
        id: "st-p2",
        space: "page",
        pageId: "web-p1",
        tool: "fine-pen",
        color: "#000000",
        size: 2,
        opacity: 0.6,
        points: [{ x: 100, y: 1100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
        createdAt: "2026-12-20T00:00:00.000Z",
      },
    ];
    const highlights: TextHighlight[] = [
      {
        id: "hl-p2",
        pageId: "web-p1",
        rects: [{ x: 80, y: 1080, width: 200, height: 20 }],
        exactText: "Paragraph on page two",
        contextBefore: "",
        contextAfter: "",
        source: "mouse-highlight",
        linkedStrokeIds: [],
        color: "#F6D55C",
        createdAt: "2026-12-20T00:00:00.000Z",
      },
    ];
    const stickies: StickyNote[] = [
      {
        id: "st-1",
        space: "world",
        x: 940,
        y: 1050,
        width: 220,
        height: 160,
        color: "butter",
        folded: false,
        typedText: "Note linked to page 2",
        inkStrokes: [],
        anchors: [{ id: "a1", pageId: "web-p1", highlightId: "hl-p2", point: { x: 180, y: 1090 } }],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ];

    const res = splitFrameAndAnnotations(src, [], slices, strokes, highlights, stickies);
    expect(res.frames).toHaveLength(2);
    expect(res.frames[0]!.index).toBe(0);
    expect(res.frames[1]!.index).toBe(1);
    expect(res.frames[1]!.sliceOffsetY).toBe(930);
    expect(res.strokes[0]!.pageId).toBe(res.frames[1]!.id);
    expect(res.strokes[0]!.points[0]!.y).toBe(170);
    expect(res.highlights[0]!.pageId).toBe(res.frames[1]!.id);
    expect(res.highlights[0]!.rects[0]!.y).toBe(150);
    expect(res.stickies[0]!.anchors[0]!.pageId).toBe(res.frames[1]!.id);
    expect(res.stickies[0]!.anchors[0]!.point.y).toBe(160);
  });
});
