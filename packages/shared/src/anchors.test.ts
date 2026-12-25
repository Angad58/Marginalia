import { describe, expect, it } from "vitest";
import {
  resolveHighlightRects,
  resolvePointAnchor,
  resolveSpanPair,
  resolveStrokeTransform,
  type BlockBox,
  type BlockLayoutContext,
} from "./anchors.js";
import {
  extractBlockPlainText,
  extractDocumentPlainText,
  findAncestorDisclosureIds,
  findAncestorRevealPath,
  MarginaliaBlockDocumentSchema,
  walkBlocks,
  type MarginaliaBlockDocument,
} from "./blockIr.js";
import {
  BlockClipPayloadSchema,
  DocumentMetaSchema,
  InkStrokeSchema,
  PageFrameSchema,
  StickyAnchorSchema,
  StickyNoteSchema,
  TextBoxNoteSchema,
  TextHighlightSchema,
  type InkStroke,
  type PageFrame,
  type Rect,
  type TextHighlight,
} from "./schema.js";

function makeFullTestDocument(): MarginaliaBlockDocument {
  return {
    irVersion: 1,
    title: "AI Timelines & Marginalia IR",
    sourceUrl: "https://example.com/ai-timelines",
    capturedAt: "2026-12-25T00:00:00Z",
    byline: "Jane Researcher",
    siteName: "Lens Academy",
    readingTimeMin: 6,
    outline: [
      { id: "out-1", label: "Introduction", level: 1, targetBlockId: "b-heading" },
      { id: "out-2", label: "Details", level: 2, targetBlockId: "b-disc-inner-p" },
    ],
    footnotes: {
      fn1: [
        {
          id: "fn1-p1",
          type: "paragraph",
          inlines: [{ type: "text", text: "Footnote explanation text." }],
        },
      ],
    },
    assets: {
      "asset-1": {
        id: "asset-1",
        mimeType: "image/png",
        originalUrl: "https://example.com/diagram.png",
        width: 640,
        height: 360,
      },
      "asset-inline": {
        id: "asset-inline",
        mimeType: "image/svg+xml",
        originalUrl: "https://example.com/icon.svg",
      },
    },
    blocks: [
      {
        id: "b-heading",
        type: "heading",
        level: 1,
        anchorSlug: "intro",
        inlines: [
          { type: "text", text: "Introduction", marks: ["bold"] },
          { type: "badge", text: "Updated", tone: "accent" },
        ],
      },
      {
        id: "b-para",
        type: "paragraph",
        inlines: [
          { type: "text", text: "Read the " },
          {
            type: "link",
            href: "#b-code",
            targetKind: "internal",
            targetBlockId: "b-code",
            children: [{ type: "text", text: "code sample", marks: ["italic"] }],
          },
          { type: "footnote-ref", footnoteId: "fn1", label: "1" },
          { type: "text", text: " with " },
          { type: "inline-math", tex: "O(n)", fallbackText: "O(n)" },
          { type: "inline-image", assetId: "asset-inline", alt: "spark" },
        ],
      },
      {
        id: "b-quote",
        type: "blockquote",
        citation: "Author 2026",
        children: [
          {
            id: "b-quote-p",
            type: "paragraph",
            inlines: [{ type: "text", text: "Quoted insight." }],
          },
        ],
      },
      { id: "b-div", type: "divider" },
      {
        id: "b-list",
        type: "list",
        ordered: true,
        start: 2,
        items: [
          {
            id: "li-1",
            checked: true,
            inlines: [{ type: "text", text: "First task" }],
            children: [
              {
                id: "li-1-sub",
                type: "paragraph",
                inlines: [{ type: "text", text: "Nested item detail" }],
              },
            ],
          },
        ],
      },
      {
        id: "b-callout",
        type: "callout",
        tone: "warning",
        title: "Caveat",
        children: [
          {
            id: "b-callout-p",
            type: "paragraph",
            inlines: [{ type: "text", text: "Watch out for edge cases." }],
          },
        ],
      },
      {
        id: "b-cols",
        type: "columns",
        columns: [
          [
            {
              id: "b-col-1",
              type: "paragraph",
              inlines: [{ type: "text", text: "Left column" }],
            },
          ],
          [
            {
              id: "b-col-2",
              type: "paragraph",
              inlines: [{ type: "text", text: "Right column" }],
            },
          ],
        ],
      },
      {
        id: "b-table",
        type: "table",
        caption: "Summary metrics",
        headers: [[[{ type: "text", text: "Model" }], [{ type: "text", text: "Year" }]]],
        rows: [[[{ type: "text", text: "Alpha" }], [{ type: "text", text: "2026" }]]],
      },
      {
        id: "b-code",
        type: "code",
        language: "ts",
        caption: "Example snippet",
        code: "const x = 42;",
      },
      {
        id: "b-math",
        type: "math",
        tex: "E = mc^2",
        fallbackText: "E = mc^2",
      },
      {
        id: "b-img",
        type: "image",
        assetId: "asset-1",
        alt: "Timeline chart",
        caption: "Figure 1",
        naturalWidth: 640,
        naturalHeight: 360,
      },
      {
        id: "b-disc-outer",
        type: "disclosure",
        variant: "omission",
        summary: [{ type: "text", text: "[...]" }],
        defaultOpen: false,
        children: [
          {
            id: "b-disc-tabs",
            type: "tabs",
            defaultTabId: "tab-a",
            tabs: [
              {
                id: "tab-a",
                label: "Overview",
                children: [
                  {
                    id: "b-tab-a-p",
                    type: "paragraph",
                    inlines: [{ type: "text", text: "Overview tab body" }],
                  },
                ],
              },
              {
                id: "tab-b",
                label: "Deep Dive",
                children: [
                  {
                    id: "b-disc-inner",
                    type: "disclosure",
                    variant: "solution",
                    summary: [{ type: "text", text: "Show solution" }],
                    defaultOpen: false,
                    children: [
                      {
                        id: "b-disc-inner-p",
                        type: "paragraph",
                        inlines: [{ type: "text", text: "Hidden inner solution" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "b-svg",
        type: "svg-figure",
        svgMarkup: "<svg viewBox='0 0 100 100'><circle cx='50' cy='50' r='40'/></svg>",
        viewBox: "0 0 100 100",
        caption: "Vector diagram",
        fallbackText: "Circle diagram",
      },
      {
        id: "b-raw",
        type: "raw-fragment",
        html: "<div class='tweet-card'>Embedded tweet</div>",
        fallbackText: "Embedded tweet",
        intrinsicHeight: 180,
      },
    ],
  };
}

describe("Block IR Schema & Helpers", () => {
  it("validates all 15 block types, nested disclosures/tabs, and extended schema contracts", () => {
    const doc = makeFullTestDocument();
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);
    expect(parsed.blocks).toHaveLength(14); // 13 top-level + nested disclosure/tabs = all 15 block types covered
    expect(parsed.irVersion).toBe(1);

    const clipPayload = BlockClipPayloadSchema.parse({
      title: doc.title,
      sourceUrl: doc.sourceUrl,
      autoPaginate: true,
      blockDoc: doc,
    });
    expect(clipPayload.autoPaginate).toBe(true);

    const frame = PageFrameSchema.parse({
      id: "page-1",
      index: 0,
      x: 0,
      y: 0,
      width: 760,
      height: 1040,
      contentKind: "block-ir",
      blockIds: ["b-heading", "b-para"],
    });
    expect(frame.contentKind).toBe("block-ir");
    expect(frame.blockIds).toEqual(["b-heading", "b-para"]);

    const meta = DocumentMetaSchema.parse({
      id: "doc-1",
      title: "Test",
      source: "web",
      captureMode: "block-ir",
      pageCount: 1,
      createdAt: "2026-12-25T00:00:00Z",
      updatedAt: "2026-12-25T00:00:00Z",
    });
    expect(meta.captureMode).toBe("block-ir");

    const textRangeAnchor = {
      kind: "text-range" as const,
      pageId: "page-1",
      blockId: "b-para",
      charStart: 0,
      charEnd: 8,
      exactText: "Read the",
      commitOriginX: 40,
      commitOriginY: 120,
    };

    expect(
      InkStrokeSchema.parse({
        id: "s-1",
        space: "page",
        pageId: "page-1",
        tool: "pen",
        color: "#111111",
        size: 2,
        opacity: 1,
        points: [{ x: 40, y: 120, pressure: 0.5, t: 0 }],
        anchor: textRangeAnchor,
        createdAt: "2026-12-25T00:00:00Z",
      }).anchor?.kind,
    ).toBe("text-range");

    expect(
      TextHighlightSchema.parse({
        id: "h-1",
        pageId: "page-1",
        rects: [{ x: 40, y: 104, width: 64, height: 16 }],
        exactText: "Read the",
        source: "pen-underline",
        color: "#F2B84B",
        anchor: textRangeAnchor,
        createdAt: "2026-12-25T00:00:00Z",
      }).anchor?.kind,
    ).toBe("text-range");

    expect(
      StickyAnchorSchema.parse({
        id: "sa-1",
        pageId: "page-1",
        point: { x: 40, y: 112 },
        anchor: textRangeAnchor,
      }).anchor?.kind,
    ).toBe("text-range");

    expect(
      StickyNoteSchema.parse({
        id: "sn-1",
        space: "world",
        x: 800,
        y: 120,
        width: 220,
        height: 180,
        anchor: {
          kind: "block",
          pageId: "page-1",
          blockId: "b-para",
          edge: "right-margin",
          dx: 24,
          dy: 0,
          commitOriginX: 720,
          commitOriginY: 100,
        },
        createdAt: "2026-12-25T00:00:00Z",
        updatedAt: "2026-12-25T00:00:00Z",
      }).anchor?.kind,
    ).toBe("block");

    expect(
      TextBoxNoteSchema.parse({
        id: "tb-1",
        space: "page",
        pageId: "page-1",
        x: 80,
        y: 200,
        text: "Note",
        anchor: { kind: "page", pageId: "page-1" },
        createdAt: "2026-12-25T00:00:00Z",
        updatedAt: "2026-12-25T00:00:00Z",
      }).anchor?.kind,
    ).toBe("page");
  });

  it("extracts plain text across all blocks and footnotes and walks ancestors accurately", () => {
    const doc = makeFullTestDocument();
    const plain = extractDocumentPlainText(doc);
    expect(plain).toContain("IntroductionUpdated");
    expect(plain).toContain("Read the code sample with O(n)spark");
    expect(plain).toContain("Footnote explanation text.");
    expect(plain).toContain("Hidden inner solution");
    expect(plain).toContain("Summary metrics");
    expect(plain).toContain("Alpha | 2026");
    expect(plain).toContain("Embedded tweet");
    expect(extractBlockPlainText({ id: "d", type: "divider" })).toBe("");

    const visited: string[] = [];
    walkBlocks(doc.blocks, (b) => visited.push(b.id));
    expect(visited).toContain("b-disc-inner-p");
    expect(visited).toContain("b-col-2");

    expect(findAncestorDisclosureIds(doc.blocks, "b-disc-inner-p")).toEqual([
      "b-disc-outer",
      "b-disc-inner",
    ]);
    expect(findAncestorDisclosureIds(doc.blocks, "b-tab-a-p")).toEqual(["b-disc-outer"]);
    expect(findAncestorDisclosureIds(doc.blocks, "b-para")).toEqual([]);

    expect(findAncestorRevealPath(doc.blocks, "b-disc-inner-p")).toEqual({
      disclosureIds: ["b-disc-outer", "b-disc-inner"],
      tabSelections: [{ tabsBlockId: "b-disc-tabs", tabId: "tab-b" }],
    });
    expect(findAncestorRevealPath(doc.blocks, "missing-id")).toEqual({
      disclosureIds: [],
      tabSelections: [],
    });
  });
});

describe("AnchorResolver", () => {
  const frames: PageFrame[] = [
    { id: "p1", index: 0, x: 100, y: 200, width: 760, height: 1040, locked: true },
  ];
  const framesById = new Map(frames.map((f) => [f.id, f]));

  function createContext(
    boxes: Record<string, BlockBox | null>,
    ranges: Record<string, Rect[] | null>,
  ): BlockLayoutContext {
    return {
      framesById,
      getBlockBox: (pageId, blockId) => boxes[`${pageId}:${blockId}`] ?? null,
      getTextRangeRects: (pageId, blockId, charStart, charEnd) =>
        ranges[`${pageId}:${blockId}:${charStart}:${charEnd}`] ?? null,
    };
  }

  it("passes through legacy/PDF anchors (undefined, page, world) unchanged", () => {
    const ctx = createContext({}, {});
    const pageStroke: InkStroke = {
      id: "s-page",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#000",
      size: 2,
      opacity: 1,
      points: [{ x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
      createdAt: "2026-12-25T00:00:00Z",
    };
    expect(resolveStrokeTransform(pageStroke, ctx)).toEqual({
      visible: true,
      ox: 100,
      oy: 200,
      dx: 0,
      dy: 0,
    });

    const worldStroke: InkStroke = {
      ...pageStroke,
      id: "s-world",
      space: "world",
      pageId: undefined,
      anchor: { kind: "world" },
    };
    expect(resolveStrokeTransform(worldStroke, ctx)).toEqual({
      visible: true,
      ox: 0,
      oy: 0,
      dx: 0,
      dy: 0,
    });

    const hl: TextHighlight = {
      id: "hl-legacy",
      pageId: "p1",
      rects: [{ x: 40, y: 50, width: 100, height: 18 }],
      exactText: "legacy",
      contextBefore: "",
      contextAfter: "",
      source: "mouse-highlight",
      linkedStrokeIds: [],
      color: "#F2B84B",
      createdAt: "2026-12-25T00:00:00Z",
    };
    expect(resolveHighlightRects(hl, ctx)).toEqual({
      visible: true,
      rects: hl.rects,
    });
  });

  it("computes text-range baseline reflow delta and keeps unmounted blocks visible", () => {
    const ctx = createContext(
      {
        "p1:b-below": { x: 48, y: 540, width: 660, height: 48, visible: true },
      },
      {
        "p1:b-below:10:22": [{ x: 64, y: 548, width: 92, height: 18 }],
      },
    );

    const anchor = {
      kind: "text-range" as const,
      pageId: "p1",
      blockId: "b-below",
      charStart: 10,
      charEnd: 22,
      exactText: "AI timelines",
      contextBefore: "",
      contextAfter: "",
      baselineOffsetY: 0,
      commitOriginX: 64,
      commitOriginY: 340, // was at y=322..340 before dropdown expanded by +226px
    };

    const stroke: InkStroke = {
      id: "s-ul",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 2.2,
      opacity: 1,
      points: [{ x: 64, y: 342, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 }],
      anchor,
      createdAt: "2026-12-25T00:00:00Z",
    };

    // liveOriginY = 548 + 18 = 566; dy = 566 - 340 = +226
    expect(resolveStrokeTransform(stroke, ctx)).toEqual({
      visible: true,
      ox: 100,
      oy: 200,
      dx: 0,
      dy: 226,
    });

    const hl: TextHighlight = {
      id: "hl-1",
      pageId: "p1",
      rects: [{ x: 64, y: 322, width: 92, height: 18 }],
      exactText: "AI timelines",
      contextBefore: "",
      contextAfter: "",
      source: "pen-underline",
      linkedStrokeIds: ["s-ul"],
      color: "#B84430",
      anchor,
      createdAt: "2026-12-25T00:00:00Z",
    };
    expect(resolveHighlightRects(hl, ctx)).toEqual({
      visible: true,
      rects: [{ x: 64, y: 548, width: 92, height: 18 }],
    });

    // Unmounted/offscreen page returns box === null -> stays visible with zero delta
    const unmountedCtx = createContext({}, {});
    expect(resolveStrokeTransform(stroke, unmountedCtx)).toEqual({
      visible: true,
      ox: 100,
      oy: 200,
      dx: 0,
      dy: 0,
    });
  });

  it("computes block deltas for body, left-margin, and right-margin edges", () => {
    const ctx = createContext(
      {
        "p1:b-2": { x: 60, y: 420, width: 640, height: 80, visible: true },
      },
      {},
    );

    const rightMarginAnchor = {
      kind: "block" as const,
      pageId: "p1",
      blockId: "b-2",
      edge: "right-margin" as const,
      dx: 28,
      dy: 12,
      commitOriginX: 700, // 60 + 640
      commitOriginY: 280,
    };

    const marginStroke: InkStroke = {
      id: "s-margin",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#1F2328",
      size: 2,
      opacity: 1,
      points: [{ x: 728, y: 292, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
      anchor: rightMarginAnchor,
      createdAt: "2026-12-25T00:00:00Z",
    };
    expect(resolveStrokeTransform(marginStroke, ctx)).toEqual({
      visible: true,
      ox: 100,
      oy: 200,
      dx: 0,
      dy: 140,
    });

    expect(
      resolvePointAnchor(rightMarginAnchor, undefined, { x: 828, y: 492 }, ctx),
    ).toEqual({
      visible: true,
      pageId: "p1",
      x: 728, // 60 + 640 + 28
      y: 432, // 420 + 12
    });

    const leftMarginAnchor = {
      kind: "block" as const,
      pageId: "p1",
      blockId: "b-2",
      edge: "left-margin" as const,
      dx: -44,
      dy: 8,
      commitOriginX: 60,
      commitOriginY: 280,
    };
    expect(resolvePointAnchor(leftMarginAnchor, "p1", { x: 16, y: 288 }, ctx)).toEqual({
      visible: true,
      pageId: "p1",
      x: 16,
      y: 428,
    });
  });

  it("stretches span-pair snapped arrows across an expanded disclosure", () => {
    const ctx = createContext(
      {
        "p1:b-above": { x: 48, y: 120, width: 660, height: 40, visible: true },
        "p1:b-below": { x: 48, y: 500, width: 660, height: 40, visible: true },
      },
      {},
    );

    const spanAnchor = {
      kind: "span-pair" as const,
      start: {
        kind: "block" as const,
        pageId: "p1",
        blockId: "b-above",
        edge: "body" as const,
        dx: 100,
        dy: 20,
        commitOriginX: 48,
        commitOriginY: 120,
      },
      end: {
        kind: "block" as const,
        pageId: "p1",
        blockId: "b-below",
        edge: "body" as const,
        dx: 120,
        dy: 10,
        commitOriginX: 48,
        commitOriginY: 220, // shifted down by +280px when dropdown opened
      },
      layoutMode: "arrow" as const,
    };

    const arrowStroke: InkStroke = {
      id: "s-arrow",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#B84430",
      size: 2.5,
      opacity: 1,
      points: [
        { x: 148, y: 140, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 168, y: 230, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
      ],
      snappedShape: { kind: "arrow", x1: 148, y1: 140, x2: 168, y2: 230 },
      anchor: spanAnchor,
      createdAt: "2026-12-25T00:00:00Z",
    };

    const resolved = resolveStrokeTransform(arrowStroke, ctx);
    expect(resolved.visible).toBe(true);
    expect(resolved.ox).toBe(0);
    expect(resolved.oy).toBe(0);
    expect(resolved.snappedShapeOverride).toEqual({
      kind: "arrow",
      x1: 248, // frame.x (100) + 148 + 0
      y1: 340, // frame.y (200) + 140 + 0
      x2: 268, // frame.x (100) + 168 + 0
      y2: 710, // frame.y (200) + 230 + 280
    });

    expect(resolveSpanPair(spanAnchor, ctx)).toEqual({
      visible: true,
      start: { x: 248, y: 340 },
      end: { x: 268, y: 710 },
    });

    const frozenRes = resolveStrokeTransform(
      { ...arrowStroke, anchor: { ...spanAnchor, layoutMode: "frozen" } },
      ctx,
    );
    expect(frozenRes.snappedShapeOverride).toBeUndefined();
    expect(frozenRes.ox).toBe(100);
    expect(frozenRes.oy).toBe(200);
  });

  it("hides strokes and highlights inside collapsed disclosures and falls back point anchors to summary host", () => {
    const ctx = createContext(
      {
        "p1:b-disc": { x: 48, y: 260, width: 660, height: 36, visible: true },
        "p1:b-inside": {
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          visible: false,
          collapsedHostBlockId: "b-disc",
        },
      },
      {},
    );

    const hiddenAnchor = {
      kind: "text-range" as const,
      pageId: "p1",
      blockId: "b-inside",
      charStart: 0,
      charEnd: 6,
      exactText: "secret",
      contextBefore: "",
      contextAfter: "",
      baselineOffsetY: 0,
      commitOriginX: 70,
      commitOriginY: 310,
    };

    const hiddenStroke: InkStroke = {
      id: "s-hidden",
      space: "page",
      pageId: "p1",
      tool: "pen",
      color: "#111",
      size: 2,
      opacity: 1,
      points: [{ x: 70, y: 310, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
      anchor: hiddenAnchor,
      createdAt: "2026-12-25T00:00:00Z",
    };

    const strokeRes = resolveStrokeTransform(hiddenStroke, ctx);
    expect(strokeRes.visible).toBe(false);
    expect(strokeRes.collapsedHostBlockId).toBe("b-disc");

    const hlRes = resolveHighlightRects(
      {
        id: "hl-hidden",
        pageId: "p1",
        rects: [{ x: 70, y: 294, width: 45, height: 16 }],
        exactText: "secret",
        contextBefore: "",
        contextAfter: "",
        source: "pen-underline",
        linkedStrokeIds: ["s-hidden"],
        color: "#F2B84B",
        anchor: hiddenAnchor,
        createdAt: "2026-12-25T00:00:00Z",
      },
      ctx,
    );
    expect(hlRes.visible).toBe(false);
    expect(hlRes.rects).toEqual([]);
    expect(hlRes.collapsedHostBlockId).toBe("b-disc");

    const pointRes = resolvePointAnchor(hiddenAnchor, "p1", { x: 92, y: 302 }, ctx);
    expect(pointRes).toEqual({
      visible: false,
      pageId: "p1",
      x: 48 + 660 * 0.5,
      y: 260 + 14,
      collapsedHostBlockId: "b-disc",
      isCollapsedFallback: true,
    });
  });

  it("tracks cross-page span-pair snapped arrows when target page shifts in Scroll mode or source page moves in Freeform", () => {
    const p1: PageFrame = {
      id: "p1",
      index: 0,
      x: 0,
      y: 0,
      width: 794,
      height: 1000,
      locked: true,
      contentKind: "block-ir",
    };
    const p2: PageFrame = {
      id: "p2",
      index: 1,
      x: 0,
      y: 1048,
      width: 794,
      height: 1000,
      locked: true,
      contentKind: "block-ir",
    };
    const dynamicFrames = new Map<string, PageFrame>([
      ["p1", p1],
      ["p2", p2],
    ]);
    const dynamicCtx: BlockLayoutContext = {
      framesById: dynamicFrames,
      getBlockBox: (pageId, blockId) => {
        if (pageId === "p1" && blockId === "b1") {
          return { x: 64, y: 200, width: 660, height: 40, visible: true };
        }
        if (pageId === "p2" && blockId === "b2") {
          return { x: 64, y: 150, width: 660, height: 40, visible: true };
        }
        return null;
      },
      getTextRangeRects: () => null,
    };

    const crossPageArrow: InkStroke = {
      id: "s-cross-arrow",
      space: "page",
      pageId: "p1",
      tool: "fine-pen",
      color: "#B84430",
      size: 2.5,
      opacity: 0.92,
      points: [
        { x: 300, y: 220, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 300, y: 1220, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
      ],
      snappedShape: { kind: "arrow", x1: 300, y1: 220, x2: 300, y2: 1220 },
      anchor: {
        kind: "span-pair",
        layoutMode: "arrow",
        start: {
          kind: "block",
          pageId: "p1",
          blockId: "b1",
          edge: "body",
          dx: 236,
          dy: 20,
          commitOriginX: 64,
          commitOriginY: 200,
        },
        end: {
          kind: "block",
          pageId: "p2",
          blockId: "b2",
          edge: "body",
          dx: 236,
          dy: 22,
          commitOriginX: 64,
          commitOriginY: 150,
        },
      },
      createdAt: "2026-12-25T00:00:00Z",
    };

    // Scroll mode: disclosure on p1 expands by +300px, pushing p2.y from 1048 to 1348
    dynamicFrames.set("p1", { ...p1, height: 1300 });
    dynamicFrames.set("p2", { ...p2, y: 1348 });
    const scrollRes = resolveStrokeTransform(crossPageArrow, dynamicCtx);
    expect(scrollRes.snappedShapeOverride?.y1).toBe(220);
    expect(scrollRes.snappedShapeOverride?.y2).toBe(1520); // 1348 + 150 + 22

    // Freeform mode: p1 is dragged to (500, 100) while p2 stays at (0, 1048)
    dynamicFrames.set("p1", { ...p1, x: 500, y: 100 });
    dynamicFrames.set("p2", p2);
    const freeformRes = resolveStrokeTransform(crossPageArrow, dynamicCtx);
    expect(freeformRes.snappedShapeOverride).toEqual({
      kind: "arrow",
      x1: 800,
      y1: 320,
      x2: 300,
      y2: 1220, // 1048 + 150 + 22
    });
  });

  it("preserves drawn arrow tip offsets when span-pair endpoints are text-range anchors", () => {
    const p1: PageFrame = {
      id: "p1",
      index: 0,
      x: 100,
      y: 200,
      width: 794,
      height: 1000,
      locked: true,
      contentKind: "block-ir",
    };
    const ctx: BlockLayoutContext = {
      framesById: new Map([[p1.id, p1]]),
      getBlockBox: (_pid, bid) => {
        if (bid === "b1") return { x: 64, y: 120, width: 660, height: 40, visible: true };
        if (bid === "b2") return { x: 64, y: 400, width: 660, height: 40, visible: true };
        return null;
      },
      getTextRangeRects: (_pid, bid) => {
        if (bid === "b1") return [{ x: 250, y: 120, width: 72, height: 18 }];
        if (bid === "b2") return [{ x: 80, y: 400, width: 140, height: 18 }];
        return null;
      },
    };

    // Drawn from middle of word 1 (310, 128) to right side of word 2 (180, 408)
    // as constructed by ReadingCanvas.buildSpanEndpointAtWorldPoint
    const textRangeArrow: InkStroke = {
      id: "s-tr-arrow",
      space: "page",
      pageId: "p1",
      tool: "fine-pen",
      color: "#B84430",
      size: 2.5,
      opacity: 0.92,
      points: [
        { x: 310, y: 128, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 180, y: 408, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
      ],
      snappedShape: { kind: "arrow", x1: 310, y1: 128, x2: 180, y2: 408 },
      anchor: {
        kind: "span-pair",
        layoutMode: "arrow",
        start: {
          kind: "text-range",
          pageId: "p1",
          blockId: "b1",
          charStart: 0,
          charEnd: 9,
          exactText: "timelines",
          contextBefore: "",
          contextAfter: "",
          baselineOffsetY: 0,
          commitOriginX: 250,
          commitOriginY: 138,
        },
        end: {
          kind: "text-range",
          pageId: "p1",
          blockId: "b2",
          charStart: 0,
          charEnd: 17,
          exactText: "superintelligence",
          contextBefore: "",
          contextAfter: "",
          baselineOffsetY: 0,
          commitOriginX: 80,
          commitOriginY: 418,
        },
      },
      createdAt: "2026-12-25T00:00:00Z",
    };

    const res = resolveStrokeTransform(textRangeArrow, ctx);
    expect(res.snappedShapeOverride).toEqual({
      kind: "arrow",
      x1: 410, // p1.x (100) + 310
      y1: 328, // p1.y (200) + 128
      x2: 280, // p1.x (100) + 180
      y2: 608, // p1.y (200) + 408
    });
  });

  it("preserves non-zero tipOffsetX/tipOffsetY for cross-page and world-space span-pair arrows", () => {
    const p1: PageFrame = {
      id: "p1",
      index: 0,
      x: 100,
      y: 0,
      width: 794,
      height: 1000,
      locked: true,
      contentKind: "block-ir",
    };
    const p2: PageFrame = {
      id: "p2",
      index: 1,
      x: 100,
      y: 1048,
      width: 794,
      height: 1000,
      locked: true,
      contentKind: "block-ir",
    };
    let word2Y = 200;
    const dynamicFrames = new Map<string, PageFrame>([
      [p1.id, p1],
      [p2.id, p2],
    ]);
    const ctx: BlockLayoutContext = {
      framesById: dynamicFrames,
      getBlockBox: (pid, bid) => {
        if (pid === "p1" && bid === "b1") return { x: 64, y: 120, width: 660, height: 40, visible: true };
        if (pid === "p2" && bid === "b2") return { x: 64, y: word2Y, width: 660, height: 40, visible: true };
        return null;
      },
      getTextRangeRects: (pid, bid) => {
        if (pid === "p1" && bid === "b1") return [{ x: 250, y: 120, width: 72, height: 18 }];
        if (pid === "p2" && bid === "b2") return [{ x: 180, y: word2Y, width: 120, height: 18 }];
        return null;
      },
    };

    // Cross-page arrow: starts on p1 (page-space), ends inside word on p2 with tipOffset (45, -8)
    const crossPageTextArrow: InkStroke = InkStrokeSchema.parse({
      id: "s-cross-tr-arrow",
      space: "page",
      pageId: "p1",
      tool: "fine-pen",
      color: "#B84430",
      size: 2.5,
      opacity: 0.92,
      points: [
        { x: 290, y: 130, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 225, y: 1258, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
      ],
      snappedShape: { kind: "arrow", x1: 290, y1: 130, x2: 225, y2: 1258 },
      anchor: {
        kind: "span-pair",
        layoutMode: "arrow",
        start: {
          kind: "text-range",
          pageId: "p1",
          blockId: "b1",
          charStart: 0,
          charEnd: 9,
          exactText: "timelines",
          commitOriginX: 250,
          commitOriginY: 138,
          tipOffsetX: 40,
          tipOffsetY: -8,
        },
        end: {
          kind: "text-range",
          pageId: "p2",
          blockId: "b2",
          charStart: 0,
          charEnd: 11,
          exactText: "forecasting",
          commitOriginX: 180,
          commitOriginY: 218,
          tipOffsetX: 45,
          tipOffsetY: -8,
        },
      },
      createdAt: "2026-12-25T00:00:00Z",
    });

    // Initial resolution: end tip = p2.x (100) + 180 + 45 = 325, p2.y (1048) + 218 - 8 = 1258
    const initialCross = resolveStrokeTransform(crossPageTextArrow, ctx);
    expect(initialCross.snappedShapeOverride).toEqual({
      kind: "arrow",
      x1: 390,
      y1: 130,
      x2: 325,
      y2: 1258,
    });

    // After p2 shifts down (+150) and b2 shifts down (+30):
    dynamicFrames.set("p2", { ...p2, x: 160, y: 1198 });
    word2Y = 230;
    const shiftedCross = resolveStrokeTransform(crossPageTextArrow, ctx);
    expect(shiftedCross.snappedShapeOverride).toEqual({
      kind: "arrow",
      x1: 390,
      y1: 130,
      x2: 385, // 160 + 180 + 45
      y2: 1438, // 1198 + (230 + 18) - 8
    });

    // World-space arrow (started outside page frame, targeting two text-range endpoints)
    const worldTextArrow: InkStroke = {
      ...crossPageTextArrow,
      id: "s-world-tr-arrow",
      space: "world",
      pageId: undefined,
      snappedShape: { kind: "arrow", x1: 390, y1: 130, x2: 325, y2: 1258 },
    };
    const worldRes = resolveStrokeTransform(worldTextArrow, ctx);
    expect(worldRes.snappedShapeOverride).toEqual({
      kind: "arrow",
      x1: 390, // p1.x (100) + 250 + 40
      y1: 130, // p1.y (0) + 138 - 8
      x2: 385, // p2.x (160) + 180 + 45
      y2: 1438, // p2.y (1198) + 248 - 8
    });
  });
});
