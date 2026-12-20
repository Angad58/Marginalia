import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { exportDocumentToPdf, toWinAnsiSafe } from "./pdfExporter";
import type { StoredDocumentBundle } from "../storage/libraryBridge";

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
});
