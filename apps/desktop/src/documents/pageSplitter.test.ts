import { describe, expect, it } from "vitest";
import {
  computeBlockAwarePageSplits,
  computeParagraphAwarePageBreaks,
  splitBlockDocumentFrames,
  splitFrameAndAnnotations,
} from "./pageSplitter";
import type {
  BlockBox,
  InkStroke,
  MarginaliaBlockDocument,
  PageFrame,
  StickyNote,
  TextBoxNote,
  TextHighlight,
} from "@marginalia/shared";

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

    const textBoxes: TextBoxNote[] = [
      {
        id: "tb-p2",
        space: "page",
        pageId: "web-p1",
        x: 120,
        y: 1120,
        width: 220,
        text: "Page 2 inline note",
        color: "#1F2328",
        fontSize: 15,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "tb-world",
        space: "world",
        x: 960,
        y: 1050,
        width: 220,
        text: "Margin note in world space",
        color: "#1F2328",
        fontSize: 15,
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ];

    const res = splitFrameAndAnnotations(src, [], slices, strokes, highlights, stickies, textBoxes);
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
    expect(res.textBoxes[0]!.pageId).toBe(res.frames[1]!.id);
    expect(res.textBoxes[0]!.y).toBe(190);
    expect(res.textBoxes[1]!.space).toBe("world");
    expect(res.textBoxes[1]!.y).toBe(1050);
  });
});

describe("Block-aware IR page splitter", () => {
  const blockDoc: MarginaliaBlockDocument = {
    irVersion: 1,
    title: "Timelines",
    sourceUrl: "https://example.com/timelines",
    capturedAt: "2026-12-25T00:00:00.000Z",
    outline: [],
    footnotes: {},
    assets: {},
    blocks: [
      { id: "p1", type: "paragraph", inlines: [{ type: "text", text: "Intro paragraph" }] },
      {
        id: "disc-1",
        type: "disclosure",
        variant: "omission",
        summary: [{ type: "text", text: "[...]" }],
        defaultOpen: false,
        children: [
          {
            id: "disc-child-1",
            type: "paragraph",
            inlines: [{ type: "text", text: "Omitted detail" }],
          },
        ],
      },
      {
        id: "h2",
        type: "heading",
        level: 2,
        inlines: [{ type: "text", text: "Next Section" }],
      },
      { id: "p2", type: "paragraph", inlines: [{ type: "text", text: "Section body" }] },
      { id: "p3", type: "paragraph", inlines: [{ type: "text", text: "Closing body" }] },
    ],
  };

  const blockBoxes = new Map<string, BlockBox>([
    ["p1", { x: 72, y: 140, width: 576, height: 320, visible: true }],
    ["disc-1", { x: 72, y: 476, width: 576, height: 300, visible: true }],
    ["h2", { x: 72, y: 792, width: 576, height: 42, visible: true }],
    ["p2", { x: 72, y: 850, width: 576, height: 340, visible: true }],
    ["p3", { x: 72, y: 1206, width: 576, height: 220, visible: true }],
  ]);

  it("groups contiguous blockIds without splitting inside a block and keeps headings attached to their following block", () => {
    const splits = computeBlockAwarePageSplits(blockDoc, blockBoxes, 920);
    expect(splits.length).toBe(2);
    // p1 + disc-1 fit cleanly on page 1; h2 would orphan at bottom so it moves to page 2 with p2 + p3!
    expect(splits[0]!.blockIds).toEqual(["p1", "disc-1"]);
    expect(splits[1]!.blockIds).toEqual(["h2", "p2", "p3"]);
  });

  it("never strands a heading alone even if its following block exceeds targetHeight", () => {
    const tallDoc: MarginaliaBlockDocument = {
      ...blockDoc,
      blocks: [
        { id: "h-tall", type: "heading", level: 2, inlines: [{ type: "text", text: "Big Section" }] },
        { id: "p-tall", type: "paragraph", inlines: [{ type: "text", text: "Giant block" }] },
        { id: "p-next", type: "paragraph", inlines: [{ type: "text", text: "Next page block" }] },
      ],
    };
    const tallBoxes = new Map<string, BlockBox>([
      ["h-tall", { x: 72, y: 120, width: 576, height: 40, visible: true }],
      ["p-tall", { x: 72, y: 176, width: 576, height: 1100, visible: true }],
      ["p-next", { x: 72, y: 1292, width: 576, height: 200, visible: true }],
    ]);

    const splits = computeBlockAwarePageSplits(tallDoc, tallBoxes, 900);
    expect(splits).toHaveLength(2);
    expect(splits[0]!.blockIds).toEqual(["h-tall", "p-tall"]);
    expect(splits[1]!.blockIds).toEqual(["p-next"]);
  });

  it("re-parents strokes, highlights, stickies, sticky anchors, and textBoxes by anchor.blockId (including nested children) and Y fallback", () => {
    const src: PageFrame = {
      id: "blk-doc-1",
      index: 0,
      x: 100,
      y: 0,
      width: 720,
      height: 1500,
      locked: true,
      contentKind: "block-ir",
    };

    const splits = computeBlockAwarePageSplits(blockDoc, blockBoxes, 920);
    // Page 2 top block is h2 at y=792 -> splitTopY[1] = 792 - 64 = 728
    const strokes: InkStroke[] = [
      {
        id: "st-nested-disc",
        space: "page",
        pageId: "blk-doc-1",
        tool: "pencil",
        color: "#1F2328",
        size: 2,
        opacity: 0.7,
        points: [{ x: 100, y: 520, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
        anchor: {
          kind: "block",
          pageId: "blk-doc-1",
          blockId: "disc-child-1",
          edge: "body",
          dx: 28,
          dy: 20,
          commitOriginX: 72,
          commitOriginY: 500,
        },
        createdAt: "2026-12-25T00:00:00.000Z",
      },
      {
        id: "st-p2",
        space: "page",
        pageId: "blk-doc-1",
        tool: "fine-pen",
        color: "#B84430",
        size: 2,
        opacity: 0.56,
        points: [{ x: 90, y: 870, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 }],
        anchor: {
          kind: "text-range",
          pageId: "blk-doc-1",
          blockId: "p2",
          charStart: 0,
          charEnd: 7,
          exactText: "Section",
          contextBefore: "",
          contextAfter: "body",
          baselineOffsetY: 0.5,
          commitOriginX: 72,
          commitOriginY: 868,
        },
        createdAt: "2026-12-25T00:00:00.000Z",
      },
    ];

    const highlights: TextHighlight[] = [
      {
        id: "hl-p2",
        pageId: "blk-doc-1",
        rects: [{ x: 72, y: 850, width: 120, height: 18 }],
        exactText: "Section",
        contextBefore: "",
        contextAfter: "body",
        source: "pen-underline",
        linkedStrokeIds: ["st-p2"],
        color: "#B84430",
        anchor: {
          kind: "text-range",
          pageId: "blk-doc-1",
          blockId: "p2",
          charStart: 0,
          charEnd: 7,
          exactText: "Section",
          contextBefore: "",
          contextAfter: "body",
          baselineOffsetY: 0.5,
          commitOriginX: 72,
          commitOriginY: 868,
        },
        createdAt: "2026-12-25T00:00:00.000Z",
      },
    ];

    const stickies: StickyNote[] = [
      {
        id: "sticky-margin",
        space: "world",
        x: 860,
        y: 860,
        width: 220,
        height: 150,
        color: "butter",
        folded: false,
        typedText: "Margin sticky anchored to p2",
        inkStrokes: [],
        anchor: {
          kind: "block",
          pageId: "blk-doc-1",
          blockId: "p2",
          edge: "right-margin",
          dx: 112,
          dy: 10,
          commitOriginX: 648,
          commitOriginY: 850,
        },
        anchors: [
          {
            id: "sa-1",
            pageId: "blk-doc-1",
            highlightId: "hl-p2",
            point: { x: 132, y: 859 },
            anchor: highlights[0]!.anchor,
          },
        ],
        createdAt: "2026-12-25T00:00:00.000Z",
        updatedAt: "2026-12-25T00:00:00.000Z",
      },
    ];

    const textBoxes: TextBoxNote[] = [
      {
        id: "tb-y-fallback",
        space: "page",
        pageId: "blk-doc-1",
        x: 110,
        y: 1220,
        width: 200,
        text: "Unanchored page-2 note",
        color: "#1F2328",
        fontSize: 15,
        createdAt: "2026-12-25T00:00:00.000Z",
        updatedAt: "2026-12-25T00:00:00.000Z",
      },
    ];

    const res = splitBlockDocumentFrames(
      src,
      [],
      splits,
      blockBoxes,
      strokes,
      highlights,
      stickies,
      textBoxes,
      blockDoc,
    );

    expect(res.frames).toHaveLength(2);
    expect(res.frames[0]!.contentKind).toBe("block-ir");
    expect(res.frames[0]!.blockIds).toEqual(["p1", "disc-1"]);
    expect(res.frames[1]!.blockIds).toEqual(["h2", "p2", "p3"]);

    // Nested disclosure stroke stays on page 1
    expect(res.strokes[0]!.pageId).toBe(res.frames[0]!.id);
    expect(res.strokes[0]!.anchor?.kind === "block" && res.strokes[0]!.anchor.pageId).toBe(
      res.frames[0]!.id,
    );

    // p2 stroke & highlight move to page 2 with shifted local Y & commitOriginY (dy = 792 - 64 = 728)
    expect(res.strokes[1]!.pageId).toBe(res.frames[1]!.id);
    expect(res.strokes[1]!.points[0]!.y).toBe(870 - 728);
    expect(
      res.strokes[1]!.anchor?.kind === "text-range" && res.strokes[1]!.anchor.commitOriginY,
    ).toBe(868 - 728);

    expect(res.highlights[0]!.pageId).toBe(res.frames[1]!.id);
    expect(res.highlights[0]!.rects[0]!.y).toBe(850 - 728);

    // World-space margin sticky & its StickyAnchor re-point onto page 2
    expect(res.stickies[0]!.anchor?.kind === "block" && res.stickies[0]!.anchor.pageId).toBe(
      res.frames[1]!.id,
    );
    expect(res.stickies[0]!.anchors[0]!.pageId).toBe(res.frames[1]!.id);
    expect(res.stickies[0]!.anchors[0]!.point.y).toBe(859 - 728);

    // Unanchored textBox on p3 falls back by Y onto page 2
    expect(res.textBoxes[0]!.pageId).toBe(res.frames[1]!.id);
    expect(res.textBoxes[0]!.y).toBe(1220 - 728);
  });
});
