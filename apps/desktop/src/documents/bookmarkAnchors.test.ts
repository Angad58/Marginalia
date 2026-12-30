import { describe, expect, it } from "vitest";
import type { BlockLayoutContext, BookmarkEntry, PageFrame, TextHighlight } from "@marginalia/shared";
import {
  buildBookmarkFromHighlight,
  captureReadingLineSpot,
  computeDocumentScrollPercent,
  formatBookmarkLocation,
  resolveBookmarkWorldPosition,
  truncateLineExcerpt,
} from "./bookmarkAnchors";
import type { TextWordSpan } from "../ink/UnderlineTextMatcher";

const SINGLE_PAGE_FRAME: PageFrame = {
  id: "p-1",
  index: 0,
  x: 0,
  y: 0,
  width: 820,
  height: 4000,
  locked: true,
  contentKind: "block-ir",
};

const MULTI_PAGE_FRAMES: PageFrame[] = [
  { id: "pdf-1", index: 0, x: 0, y: 0, width: 820, height: 1060, locked: true },
  { id: "pdf-2", index: 1, x: 0, y: 1100, width: 820, height: 1060, locked: true },
];

describe("bookmarkAnchors — line-anchored bookmarks (#5)", () => {
  it("tracks reflowed Block IR text-range bookmarks cleanly after an upstream dropdown expands", () => {
    const bookmark: BookmarkEntry = {
      id: "bm-1",
      pageId: "p-1",
      pageIndex: 0,
      cameraX: 0,
      cameraY: -400,
      scale: 1,
      label: "The margin acts as a spatial index",
      note: "Core thesis",
      kind: "manual",
      blockId: "b-target",
      anchor: {
        kind: "text-range",
        pageId: "p-1",
        blockId: "b-target",
        charStart: 0,
        charEnd: 34,
        exactText: "The margin acts as a spatial index",
        contextBefore: "",
        contextAfter: "",
        baselineOffsetY: 0,
        commitOriginX: 80,
        commitOriginY: 420,
      },
      lineY: 420,
      excerpt: "The margin acts as a spatial index",
      scrollPercent: 11,
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:00.000Z",
    };

    const framesById = new Map<string, PageFrame>([["p-1", SINGLE_PAGE_FRAME]]);

    // Before dropdown expands: block sits at y = 420
    const ctxCollapsed: BlockLayoutContext = {
      framesById,
      getBlockBox: (_pid, bid) =>
        bid === "b-target" ? { x: 80, y: 420, width: 620, height: 48, visible: true } : null,
      getTextRangeRects: () => [{ x: 80, y: 420, width: 320, height: 20 }],
    };
    const posBefore = resolveBookmarkWorldPosition(bookmark, [SINGLE_PAGE_FRAME], ctxCollapsed);
    expect(posBefore.worldY).toBe(420);

    // After dropdown expands by +900px: block shifts down to y = 1320
    const ctxExpanded: BlockLayoutContext = {
      framesById,
      getBlockBox: (_pid, bid) =>
        bid === "b-target" ? { x: 80, y: 1320, width: 620, height: 48, visible: true } : null,
      getTextRangeRects: () => [{ x: 80, y: 1320, width: 320, height: 20 }],
    };
    const posAfter = resolveBookmarkWorldPosition(bookmark, [SINGLE_PAGE_FRAME], ctxExpanded);
    expect(posAfter.worldY).toBe(1320);
    expect(posAfter.hiddenByBlockId).toBeUndefined();
  });

  it("reports hiddenByBlockId when a line bookmark lives inside a collapsed disclosure", () => {
    const bookmark: BookmarkEntry = {
      id: "bm-hidden",
      pageId: "p-1",
      pageIndex: 0,
      cameraX: 0,
      cameraY: -500,
      scale: 1,
      label: "Hidden lemma",
      note: "",
      kind: "manual",
      blockId: "b-child",
      anchor: {
        kind: "block",
        pageId: "p-1",
        blockId: "b-child",
        edge: "body",
        dx: 0,
        dy: 12,
        commitOriginX: 0,
        commitOriginY: 500,
      },
      lineY: 512,
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:00.000Z",
    };

    const framesById = new Map<string, PageFrame>([["p-1", SINGLE_PAGE_FRAME]]);
    const ctxHidden: BlockLayoutContext = {
      framesById,
      getBlockBox: (_pid, bid) =>
        bid === "b-child"
          ? { x: 0, y: 0, width: 0, height: 0, visible: false, collapsedHostBlockId: "b-disc-1" }
          : null,
      getTextRangeRects: () => null,
    };

    const pos = resolveBookmarkWorldPosition(bookmark, [SINGLE_PAGE_FRAME], ctxHidden);
    expect(pos.hiddenByBlockId).toBe("b-disc-1");
  });

  it("captures page-local lineY and word-span excerpt on PDFs and continuous documents", () => {
    const spans = new Map<string, TextWordSpan[]>([
      [
        "pdf-2",
        [
          { text: "Attention", index: 0, rect: { x: 80, y: 310, width: 65, height: 16 } },
          { text: "layers", index: 1, rect: { x: 150, y: 310, width: 42, height: 16 } },
          { text: "scale", index: 2, rect: { x: 198, y: 310, width: 38, height: 16 } },
          { text: "smoothly.", index: 3, rect: { x: 242, y: 310, width: 66, height: 16 } },
        ],
      ],
    ]);

    // Viewport 900px, focal line = 22% (198px). For worldY = 1100 + 318 = 1418 at scale 1 -> camera.y = 198 - 1418 = -1220
    const spot = captureReadingLineSpot({
      frames: MULTI_PAGE_FRAMES,
      camera: { x: 0, y: -1220, scale: 1 },
      viewportHeight: 900,
      wordSpansByPage: spans,
    });

    expect(spot).not.toBeNull();
    expect(spot?.pageId).toBe("pdf-2");
    expect(spot?.pageIndex).toBe(1);
    expect(spot?.lineY).toBe(310);
    expect(spot?.excerpt).toBe("Attention layers scale smoothly.");
    expect(spot?.scrollPercent).toBeGreaterThan(60);
  });

  it("builds a pinpoint bookmark directly from a highlight and formats single-page vs multi-page locations", () => {
    const highlight: TextHighlight = {
      id: "hl-1",
      pageId: "p-1",
      rects: [{ x: 80, y: 1600, width: 280, height: 18 }],
      exactText: "Durable reading tools separate the read-only skeleton from ink",
      contextBefore: "",
      contextAfter: "",
      source: "pen-underline",
      linkedStrokeIds: [],
      color: "#fa9442",
      anchor: {
        kind: "text-range",
        pageId: "p-1",
        blockId: "b-9",
        charStart: 0,
        charEnd: 62,
        exactText: "Durable reading tools separate the read-only skeleton from ink",
        contextBefore: "",
        contextAfter: "",
        baselineOffsetY: 0,
        commitOriginX: 80,
        commitOriginY: 1600,
      },
      createdAt: "2026-12-29T00:00:00.000Z",
    };

    const bm = buildBookmarkFromHighlight({
      id: "bm-hl",
      highlight,
      frames: [SINGLE_PAGE_FRAME],
      camera: { x: 0, y: -1400, scale: 1 },
    });

    expect(bm).not.toBeNull();
    expect(bm?.blockId).toBe("b-9");
    expect(bm?.lineY).toBe(1600);
    expect(bm?.scrollPercent).toBe(40);
    expect(formatBookmarkLocation(bm!, 1)).toBe("40%");
    expect(formatBookmarkLocation(bm!, 5)).toBe("Page 1");
    expect(computeDocumentScrollPercent([SINGLE_PAGE_FRAME], 2000)).toBe(50);
    expect(truncateLineExcerpt("word ".repeat(30)).length).toBeLessThanOrEqual(72);
  });
});
