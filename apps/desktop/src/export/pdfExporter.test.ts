import { describe, expect, it } from "vitest";
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
  type PDFPage,
} from "pdf-lib";
import type { BlockLayoutContext } from "@marginalia/shared";
import { exportDocumentToPdf, toWinAnsiSafe } from "./pdfExporter";
import type { StoredDocumentBundle } from "../storage/libraryBridge";

function getPageContentText(doc: PDFDocument, page: PDFPage): string {
  const contents = page.node.get(PDFName.of("Contents"));
  if (!contents) return "";
  const streams: PDFRawStream[] = [];
  const resolved = doc.context.lookup(contents);
  if (resolved instanceof PDFRawStream) {
    streams.push(resolved);
  } else if (resolved instanceof PDFArray) {
    for (let i = 0; i < resolved.size(); i++) {
      const item = doc.context.lookup(resolved.get(i));
      if (item instanceof PDFRawStream) streams.push(item);
    }
  }
  return streams
    .map((st) => new TextDecoder("latin1").decode(decodePDFRawStream(st).decode()))
    .join("\n");
}

function extractDecodedStrings(contentStream: string): string[] {
  const out: string[] = [];
  const hexRegex = /<([0-9a-fA-F]+)>\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = hexRegex.exec(contentStream)) !== null) {
    const hex = m[1]!;
    let s = "";
    for (let i = 0; i + 1 < hex.length; i += 2) {
      s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    }
    out.push(s);
  }
  const litRegex = /\(([^)]*)\)\s*Tj/g;
  while ((m = litRegex.exec(contentStream)) !== null) {
    out.push(m[1]!);
  }
  return out;
}

function extractRects(contentStream: string): Array<{ x: number; y: number; w: number; h: number }> {
  const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
  const re =
    /1\s+0\s+0\s+1\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+cm[\s\S]*?0\s+0\s+m\s+0\s+(-?\d+(?:\.\d+)?)\s+l\s+(-?\d+(?:\.\d+)?)\s+\3\s+l\s+\4\s+0\s+l\s+h\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(contentStream)) !== null) {
    rects.push({
      x: parseFloat(m[1]!),
      y: parseFloat(m[2]!),
      w: parseFloat(m[4]!),
      h: parseFloat(m[3]!),
    });
  }
  return rects;
}

describe("PDF Exporter", () => {
  it("sanitizes smart quotes, em-dashes, arrows, and non-WinAnsi characters safely", () => {
    const clean = toWinAnsiSafe("“Tactile” — pen → margin • emoji ✒️");
    expect(clean).toContain('"Tactile"');
    expect(clean).toContain("--");
    expect(clean).toContain("->");
  });

  it("exports an annotated PDF with embedded source PDF, expanded margin stickies, ink, arrows, and notes summary", async () => {
    // Create a genuine 1-page source PDF in memory
    const srcPdf = await PDFDocument.create();
    const p = srcPdf.addPage([600, 800]);
    p.drawText("Source PDF page body", { x: 50, y: 720, size: 16 });
    const srcBytes = await srcPdf.save();

    const bundle: StoredDocumentBundle = {
      meta: {
        id: "pdf-export-test",
        title: "Marginalia Export “Test” — Vol. 1",
        source: "pdf",
        pageCount: 1,
        tags: ["research"],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [{ id: "pdf-p1", index: 0, x: 0, y: 0, width: 600, height: 800, locked: true }],
      strokes: [
        {
          id: "st-underline",
          space: "page",
          pageId: "pdf-p1",
          tool: "fine-pen",
          color: "#8E44AD",
          size: 2.5,
          opacity: 0.56,
          points: [
            { x: 50, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
            { x: 260, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100 },
          ],
          snappedShape: { kind: "line", x1: 50, y1: 100, x2: 260, y2: 100 },
          createdAt: "2026-12-20T00:00:00.000Z",
        },
        {
          id: "st-arrow",
          space: "world",
          tool: "fine-pen",
          color: "#B84430",
          size: 2.6,
          opacity: 0.92,
          points: [],
          snappedShape: { kind: "arrow", x1: 420, y1: 140, x2: 640, y2: 180 },
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      highlights: [
        {
          id: "hl-1",
          pageId: "pdf-p1",
          rects: [{ x: 50, y: 84, width: 210, height: 18 }],
          exactText: "Source PDF page body",
          contextBefore: "Before",
          contextAfter: "After",
          source: "mouse-highlight",
          linkedStrokeIds: [],
          color: "#F6D55C",
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      stickies: [
        {
          id: "sticky-1",
          space: "world",
          x: 640,
          y: 120,
          width: 220,
          height: 150,
          color: "butter",
          folded: false,
          typedText: "Margin sticky note — must stay unclipped!",
          inkStrokes: [
            {
              id: "mini-1",
              space: "world",
              tool: "fine-pen",
              color: "#1B1B1D",
              size: 2,
              opacity: 0.9,
              createdAt: "2026-12-20T00:00:00.000Z",
              points: [
                { x: 14, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
                { x: 80, y: 65, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
                { x: 140, y: 55, pressure: 0.5, tiltX: 0, tiltY: 0, t: 40 },
              ],
            },
          ],
          anchors: [{ id: "anc-1", pageId: "pdf-p1", highlightId: "hl-1", point: { x: 155, y: 93 } }],
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      pdfBytes: srcBytes,
    };

    const fullBytes = await exportDocumentToPdf(bundle, { mode: "annotated-with-notes" });
    expect(new TextDecoder().decode(fullBytes.slice(0, 5))).toBe("%PDF-");

    const parsedFull = await PDFDocument.load(fullBytes);
    // Page 1 = expanded annotated page, Page 2 = Notes & Highlights Summary
    expect(parsedFull.getPageCount()).toBe(2);
    // Page 1 width expanded to include right-margin sticky at x=640..860!
    expect(parsedFull.getPage(0).getWidth()).toBeGreaterThan(850);

    const summaryOnly = await exportDocumentToPdf(bundle, { mode: "notes-summary" });
    const parsedSummary = await PDFDocument.load(summaryOnly);
    expect(parsedSummary.getPageCount()).toBe(1);
  });

  it("renders a full blockDoc directly via pdf-lib with embedded images, all block types, and AnchorResolver positions", async () => {
    const png1x1Base64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    const bundle: StoredDocumentBundle = {
      meta: {
        id: "block-export-1",
        title: "AI Timelines — Block IR Export",
        source: "web",
        sourceUrl: "https://lensacademy.org/timelines",
        captureMode: "block-ir",
        pageCount: 1,
        tags: ["timelines"],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [
        {
          id: "ir-p1",
          index: 0,
          x: 0,
          y: 0,
          width: 820,
          height: 1200,
          locked: true,
          contentKind: "block-ir",
          blockIds: [
            "b-h1",
            "b-p1",
            "b-quote",
            "b-callout",
            "b-list",
            "b-code",
            "b-table",
            "b-disc",
            "b-tabs",
            "b-img",
            "b-math",
            "b-svg",
            "b-raw",
          ],
        },
      ],
      strokes: [
        {
          id: "st-anchored",
          space: "page",
          pageId: "ir-p1",
          tool: "fine-pen",
          color: "#B84430",
          size: 2.2,
          opacity: 0.9,
          points: [
            { x: 60, y: 140, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
            { x: 240, y: 140, pressure: 0.6, tiltX: 0, tiltY: 0, t: 40 },
          ],
          anchor: {
            kind: "block",
            pageId: "ir-p1",
            blockId: "b-p1",
            edge: "body",
            dx: 0,
            dy: 0,
            commitOriginX: 44,
            commitOriginY: 120,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
        },
        {
          id: "st-hidden-disc",
          space: "page",
          pageId: "ir-p1",
          tool: "fine-pen",
          color: "#2E6F95",
          size: 2.2,
          opacity: 0.9,
          points: [
            { x: 60, y: 400, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
            { x: 200, y: 400, pressure: 0.6, tiltX: 0, tiltY: 0, t: 40 },
          ],
          anchor: {
            kind: "block",
            pageId: "ir-p1",
            blockId: "b-disc-child",
            edge: "body",
            dx: 0,
            dy: 0,
            commitOriginX: 44,
            commitOriginY: 380,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      highlights: [
        {
          id: "hl-p1",
          pageId: "ir-p1",
          rects: [{ x: 60, y: 124, width: 180, height: 16 }],
          exactText: "Forecast horizon",
          contextBefore: "",
          contextAfter: "",
          source: "mouse-highlight",
          linkedStrokeIds: [],
          color: "#F6D55C",
          anchor: {
            kind: "text-range",
            pageId: "ir-p1",
            blockId: "b-p1",
            charStart: 0,
            charEnd: 16,
            exactText: "Forecast horizon",
            contextBefore: "",
            contextAfter: "",
            baselineOffsetY: 0,
            commitOriginX: 60,
            commitOriginY: 140,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      stickies: [
        {
          id: "st-margin",
          space: "world",
          x: 860,
          y: 160,
          width: 220,
          height: 130,
          color: "sage",
          folded: false,
          typedText: "Reflowed margin sticky",
          inkStrokes: [],
          anchors: [],
          anchor: {
            kind: "block",
            pageId: "ir-p1",
            blockId: "b-p1",
            edge: "right-margin",
            dx: 40,
            dy: 10,
            commitOriginX: 820,
            commitOriginY: 120,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      textBoxes: [
        {
          id: "tb-1",
          space: "page",
          pageId: "ir-p1",
          x: 640,
          y: 260,
          width: 160,
          text: "Inline block note",
          color: "#1F2328",
          fontSize: 14,
          anchor: {
            kind: "block",
            pageId: "ir-p1",
            blockId: "b-p1",
            edge: "body",
            dx: 596,
            dy: 140,
            commitOriginX: 44,
            commitOriginY: 120,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      blockDoc: {
        irVersion: 1,
        title: "AI Timelines — Block IR Export",
        sourceUrl: "https://lensacademy.org/timelines",
        capturedAt: "2026-12-20T00:00:00.000Z",
        outline: [{ id: "o1", label: "Forecasting", level: 1, targetBlockId: "b-h1" }],
        footnotes: {
          "1": [
            {
              id: "b-fn1",
              type: "paragraph",
              inlines: [{ type: "text", text: "Calibrated from empirical compute trends." }],
            },
          ],
        },
        assets: {
          "img-chart": {
            id: "img-chart",
            mimeType: "image/png",
            originalUrl: "https://lensacademy.org/chart.png",
            dataUrl: `data:image/png;base64,${png1x1Base64}`,
            width: 1,
            height: 1,
          },
        },
        blocks: [
          {
            id: "b-h1",
            type: "heading",
            level: 1,
            inlines: [{ type: "text", text: "Forecasting Compute Scaling" }],
          },
          {
            id: "b-p1",
            type: "paragraph",
            inlines: [
              { type: "text", text: "Forecast horizon estimates rely on scaling laws" },
              { type: "footnote-ref", footnoteId: "1", label: "1" },
              { type: "text", text: "." },
            ],
          },
          {
            id: "b-quote",
            type: "blockquote",
            citation: "Empirical Scaling Note",
            children: [
              {
                id: "b-q-p",
                type: "paragraph",
                inlines: [{ type: "text", text: "Predictability across orders of magnitude." }],
              },
            ],
          },
          {
            id: "b-callout",
            type: "callout",
            tone: "tip",
            title: "Key Insight",
            children: [
              {
                id: "b-c-p",
                type: "paragraph",
                inlines: [{ type: "text", text: "Check effective compute growth." }],
              },
            ],
          },
          {
            id: "b-list",
            type: "list",
            ordered: true,
            items: [
              {
                id: "li-1",
                inlines: [{ type: "text", text: "Training FLOPs" }],
                children: [],
              },
              {
                id: "li-2",
                checked: true,
                inlines: [{ type: "text", text: "Algorithmic efficiency" }],
                children: [],
              },
            ],
          },
          {
            id: "b-code",
            type: "code",
            language: "ts",
            code: "const flops = 1e26;",
          },
          {
            id: "b-table",
            type: "table",
            caption: "Milestones",
            headers: [[[{ type: "text", text: "Year" }], [{ type: "text", text: "FLOPs" }]]],
            rows: [[[{ type: "text", text: "2025" }], [{ type: "text", text: "10^26" }]]],
          },
          {
            id: "b-disc",
            type: "disclosure",
            variant: "omission",
            defaultOpen: false,
            summary: [{ type: "text", text: "Omitted derivation" }],
            children: [
              {
                id: "b-disc-child",
                type: "paragraph",
                inlines: [{ type: "text", text: "Hidden proof text." }],
              },
            ],
          },
          {
            id: "b-tabs",
            type: "tabs",
            defaultTabId: "tab-a",
            tabs: [
              {
                id: "tab-a",
                label: "Base",
                children: [
                  {
                    id: "b-tab-p",
                    type: "paragraph",
                    inlines: [{ type: "text", text: "Base scenario output." }],
                  },
                ],
              },
            ],
          },
          {
            id: "b-img",
            type: "image",
            assetId: "img-chart",
            alt: "Scaling chart",
            caption: "Figure 1",
          },
          {
            id: "b-math",
            type: "math",
            tex: "C \\propto N \\cdot D",
            fallbackText: "C ~ N * D",
          },
          {
            id: "b-svg",
            type: "svg-figure",
            svgMarkup: "<svg viewBox='0 0 10 10'></svg>",
            fallbackText: "SVG trajectory diagram",
          },
          {
            id: "b-raw",
            type: "raw-fragment",
            html: "<div>Tweet</div>",
            fallbackText: "Embedded tweet card summary",
          },
        ],
      },
    };

    const framesById = new Map(bundle.frames.map((f) => [f.id, f]));
    const layoutCtx: BlockLayoutContext = {
      framesById,
      getBlockBox(_pageId, blockId) {
        if (blockId === "b-p1") {
          return { x: 44, y: 200, width: 776, height: 32, visible: true };
        }
        if (blockId === "b-disc-child") {
          return {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            visible: false,
            collapsedHostBlockId: "b-disc",
          };
        }
        return null;
      },
      getTextRangeRects(_pageId, blockId) {
        if (blockId === "b-p1") {
          return [{ x: 60, y: 204, width: 180, height: 16 }];
        }
        return null;
      },
    };

    const pdfBytes = await exportDocumentToPdf(bundle, {
      mode: "annotated-with-notes",
      layoutCtx,
    });
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe("%PDF-");

    const parsed = await PDFDocument.load(pdfBytes);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(2);
    // Page 0 expanded width includes right-margin sticky positioned via BlockAnchor at 820 + 40 + 220 = 1080
    expect(parsed.getPage(0).getWidth()).toBeGreaterThan(1050);

    // Also verify headless export without layoutCtx succeeds cleanly
    const headlessBytes = await exportDocumentToPdf(bundle, {
      mode: "annotated-only",
    });
    expect(new TextDecoder().decode(headlessBytes.slice(0, 5))).toBe("%PDF-");
    const parsedHeadless = await PDFDocument.load(headlessBytes);
    expect(parsedHeadless.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it("renders table rows with zero vertical overlap so consecutive rows abut cleanly", async () => {
    const bundle: StoredDocumentBundle = {
      meta: {
        id: "table-abut-test",
        title: "Table Test",
        source: "web",
        captureMode: "block-ir",
        pageCount: 1,
        tags: [],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [
        {
          id: "t-p1",
          index: 0,
          x: 0,
          y: 0,
          width: 820,
          height: 1060,
          locked: true,
          contentKind: "block-ir",
          blockIds: ["b-table"],
        },
      ],
      strokes: [],
      highlights: [],
      callouts: [],
      stickies: [],
      blockDoc: {
        irVersion: 1,
        title: "Table Test",
        sourceUrl: "https://example.com/table",
        capturedAt: "2026-12-20T00:00:00.000Z",
        outline: [],
        footnotes: {},
        assets: {},
        blocks: [
          {
            id: "b-table",
            type: "table",
            headers: [[[{ type: "text", text: "Col A" }], [{ type: "text", text: "Col B" }]]],
            rows: [
              [[{ type: "text", text: "Row 1A" }], [{ type: "text", text: "Row 1B" }]],
              [[{ type: "text", text: "Row 2A" }], [{ type: "text", text: "Row 2B" }]],
              [[{ type: "text", text: "Row 3A" }], [{ type: "text", text: "Row 3B" }]],
            ],
          },
        ],
      },
    };

    const bytes = await exportDocumentToPdf(bundle, { mode: "annotated-only" });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const stream = getPageContentText(doc, doc.getPage(0));
    // Exclude the full-paper rectangle (w=820, h=1060) and collect the 4 table row boxes
    const rowRects = extractRects(stream).filter(
      (r) => Math.abs(r.w - (820 - 88)) < 2 && r.h < 100,
    );
    expect(rowRects).toHaveLength(4);

    for (let i = 1; i < rowRects.length; i++) {
      const prev = rowRects[i - 1]!;
      const curr = rowRects[i]!;
      const currTop = curr.y + curr.h;
      expect(currTop).toBeCloseTo(prev.y, 2);
      expect(currTop).toBeLessThanOrEqual(prev.y + 0.01);
    }
  });

  it("paginates tall code blocks across pages without truncating beyond 48 lines", async () => {
    const codeLines = Array.from({ length: 120 }, (_, i) => `const line_${String(i + 1).padStart(3, "0")} = ${i + 1};`);
    const bundle: StoredDocumentBundle = {
      meta: {
        id: "code-paginate-test",
        title: "Tall Code",
        source: "web",
        captureMode: "block-ir",
        pageCount: 1,
        tags: [],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [
        {
          id: "c-p1",
          index: 0,
          x: 0,
          y: 0,
          width: 820,
          height: 1060,
          locked: true,
          contentKind: "block-ir",
          blockIds: ["b-code"],
        },
      ],
      strokes: [],
      highlights: [],
      callouts: [],
      stickies: [],
      blockDoc: {
        irVersion: 1,
        title: "Tall Code",
        sourceUrl: "https://example.com/code",
        capturedAt: "2026-12-20T00:00:00.000Z",
        outline: [],
        footnotes: {},
        assets: {},
        blocks: [
          {
            id: "b-code",
            type: "code",
            language: "ts",
            caption: "120 lines",
            code: codeLines.join("\n"),
          },
        ],
      },
    };

    const bytes = await exportDocumentToPdf(bundle, { mode: "annotated-only" });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);

    const allDrawnText = doc
      .getPages()
      .flatMap((p) => extractDecodedStrings(getPageContentText(doc, p)))
      .join("\n");
    expect(allDrawnText).toContain("line_001");
    expect(allDrawnText).toContain("line_049");
    expect(allDrawnText).toContain("line_120");

    // Each page that holds a slice draws a code background box
    const page2Rects = extractRects(getPageContentText(doc, doc.getPage(1))).filter(
      (r) => Math.abs(r.w - (820 - 88)) < 2,
    );
    expect(page2Rects.length).toBeGreaterThanOrEqual(1);
  });

  it("avoids double-offsetting world stickies in fallbackPoint and keeps collapsed world stickies/textBoxes visible while hiding page ones", async () => {
    const bundle: StoredDocumentBundle = {
      meta: {
        id: "anchor-visibility-test",
        title: "Anchor Visibility",
        source: "web",
        captureMode: "block-ir",
        pageCount: 1,
        tags: [],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [
        {
          id: "f-1",
          index: 0,
          x: 300,
          y: 0,
          width: 600,
          height: 800,
          locked: true,
          contentKind: "block-ir",
          blockIds: ["b-disc"],
        },
      ],
      strokes: [],
      highlights: [],
      callouts: [],
      stickies: [
        {
          id: "st-world-fallback",
          space: "world",
          x: 940,
          y: 120,
          width: 200,
          height: 120,
          color: "butter",
          folded: false,
          typedText: "World fallback sticky",
          inkStrokes: [],
          anchors: [],
          anchor: {
            kind: "block",
            pageId: "f-1",
            blockId: "missing-block",
            edge: "right-margin",
            dx: 40,
            dy: 0,
            commitOriginX: 900,
            commitOriginY: 120,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
        {
          id: "st-world-collapsed",
          space: "world",
          x: 940,
          y: 300,
          width: 200,
          height: 120,
          color: "sage",
          folded: false,
          typedText: "World collapsed visible",
          inkStrokes: [],
          anchors: [],
          anchor: {
            kind: "block",
            pageId: "f-1",
            blockId: "b-disc-child",
            edge: "right-margin",
            dx: 40,
            dy: 0,
            commitOriginX: 900,
            commitOriginY: 300,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
        {
          id: "st-page-collapsed",
          space: "page",
          pageId: "f-1",
          x: 100,
          y: 300,
          width: 200,
          height: 120,
          color: "blush",
          folded: false,
          typedText: "Page collapsed hidden",
          inkStrokes: [],
          anchors: [],
          anchor: {
            kind: "block",
            pageId: "f-1",
            blockId: "b-disc-child",
            edge: "body",
            dx: 0,
            dy: 0,
            commitOriginX: 100,
            commitOriginY: 300,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      textBoxes: [
        {
          id: "tb-world-collapsed",
          space: "world",
          x: 940,
          y: 480,
          width: 160,
          text: "World textbox visible",
          color: "#1F2328",
          fontSize: 14,
          anchor: {
            kind: "block",
            pageId: "f-1",
            blockId: "b-disc-child",
            edge: "right-margin",
            dx: 40,
            dy: 0,
            commitOriginX: 900,
            commitOriginY: 480,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
        {
          id: "tb-page-collapsed",
          space: "page",
          pageId: "f-1",
          x: 120,
          y: 480,
          width: 160,
          text: "Page textbox hidden",
          color: "#1F2328",
          fontSize: 14,
          anchor: {
            kind: "block",
            pageId: "f-1",
            blockId: "b-disc-child",
            edge: "body",
            dx: 0,
            dy: 0,
            commitOriginX: 120,
            commitOriginY: 480,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      blockDoc: {
        irVersion: 1,
        title: "Anchor Visibility",
        sourceUrl: "https://example.com/anchors",
        capturedAt: "2026-12-20T00:00:00.000Z",
        outline: [],
        footnotes: {},
        assets: {},
        blocks: [
          {
            id: "b-disc",
            type: "disclosure",
            variant: "omission",
            defaultOpen: false,
            summary: [{ type: "text", text: "Collapsed" }],
            children: [
              {
                id: "b-disc-child",
                type: "paragraph",
                inlines: [{ type: "text", text: "Hidden child" }],
              },
            ],
          },
        ],
      },
    };

    const framesById = new Map(bundle.frames.map((f) => [f.id, f]));
    const layoutCtx: BlockLayoutContext = {
      framesById,
      getBlockBox(_pageId, blockId) {
        if (blockId === "b-disc-child") {
          return { x: 0, y: 0, width: 0, height: 0, visible: false, collapsedHostBlockId: "b-disc" };
        }
        return null;
      },
      getTextRangeRects() {
        return null;
      },
    };

    const bytes = await exportDocumentToPdf(bundle, { mode: "annotated-only", layoutCtx });
    const doc = await PDFDocument.load(bytes);
    // Frame is [300..900], sticky right edge is 940 + 200 = 1140 -> expanded width ~ 878pt (not 1178pt!)
    expect(doc.getPage(0).getWidth()).toBeLessThan(950);
    expect(doc.getPage(0).getWidth()).toBeGreaterThan(850);

    const text = extractDecodedStrings(getPageContentText(doc, doc.getPage(0))).join("\n");
    expect(text).toContain("World fallback sticky");
    expect(text).toContain("World collapsed visible");
    expect(text).not.toContain("Page collapsed hidden");
    expect(text).toContain("World textbox visible");
    expect(text).not.toContain("Page textbox hidden");
  });

  it("places trailing content after columns below the tallest column on the furthest overflow page", async () => {
    const longColLines = Array.from({ length: 95 }, (_, i) => `col0_line_${i + 1}`);
    const bundle: StoredDocumentBundle = {
      meta: {
        id: "columns-overflow-test",
        title: "Columns Overflow",
        source: "web",
        captureMode: "block-ir",
        pageCount: 1,
        tags: [],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [
        {
          id: "col-p1",
          index: 0,
          x: 0,
          y: 0,
          width: 820,
          height: 1060,
          locked: true,
          contentKind: "block-ir",
          blockIds: ["b-cols", "b-after"],
        },
      ],
      strokes: [],
      highlights: [],
      callouts: [],
      stickies: [],
      blockDoc: {
        irVersion: 1,
        title: "Columns Overflow",
        sourceUrl: "https://example.com/columns",
        capturedAt: "2026-12-20T00:00:00.000Z",
        outline: [],
        footnotes: {},
        assets: {},
        blocks: [
          {
            id: "b-cols",
            type: "columns",
            columns: [
              [
                {
                  id: "c0-code",
                  type: "code",
                  language: "txt",
                  code: longColLines.join("\n"),
                },
              ],
              [
                {
                  id: "c1-short",
                  type: "paragraph",
                  inlines: [{ type: "text", text: "Short right column." }],
                },
              ],
            ],
          },
          {
            id: "b-after",
            type: "paragraph",
            inlines: [{ type: "text", text: "TRAILING_AFTER_COLUMNS" }],
          },
        ],
      },
    };

    const bytes = await exportDocumentToPdf(bundle, { mode: "annotated-only" });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);

    const page0Text = extractDecodedStrings(getPageContentText(doc, doc.getPage(0))).join("\n");
    const page1Text = extractDecodedStrings(getPageContentText(doc, doc.getPage(1))).join("\n");

    expect(page0Text).toContain("Short right column.");
    expect(page0Text).not.toContain("TRAILING_AFTER_COLUMNS");
    expect(page1Text).toContain("col0_line_95");
    expect(page1Text).toContain("TRAILING_AFTER_COLUMNS");
  });
});
