import { describe, expect, it } from "vitest";
import {
  buildFullBackupObject,
  deserializeBundleFromBackup,
  parseAndValidateBackup,
  uint8ArrayToBase64,
  type BackupPreferences,
} from "./backupRestore";
import type { StoredDocumentBundle } from "./libraryBridge";

describe("100% Full Backup & Import Restore", () => {
  it("preserves 100% of PDF binary bytes, HTML snapshots, strokes, highlights, multi-anchor stickies with ink, viewState, and preferences", () => {
    // Full 0..255 binary payload to guarantee byte-for-byte lossless PDF backup
    const rawPdfBytes = new Uint8Array(256 * 12);
    for (let i = 0; i < rawPdfBytes.length; i++) {
      rawPdfBytes[i] = i % 256;
    }

    const pdfBundle: StoredDocumentBundle = {
      meta: {
        id: "pdf-100",
        title: "Deep Work & Margin Theory",
        source: "pdf",
        pageCount: 2,
        tags: ["philosophy", "focus"],
        createdAt: "2026-12-19T12:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [
        { id: "pdf-100-p1", index: 0, x: 0, y: 0, width: 820, height: 1060, locked: true },
        { id: "pdf-100-p2", index: 1, x: 0, y: 1110, width: 820, height: 1060, locked: true },
      ],
      strokes: [
        {
          id: "stroke-1",
          space: "page",
          pageId: "pdf-100-p1",
          tool: "pencil",
          color: "#8E44AD",
          size: 3.2,
          opacity: 0.56,
          points: [
            { x: 10, y: 20, pressure: 0.65, tiltX: 12, tiltY: -8, t: 0 },
            { x: 240, y: 21, pressure: 0.72, tiltX: 14, tiltY: -7, t: 42 },
          ],
          snappedShape: { kind: "line", x1: 10, y1: 20, x2: 240, y2: 20 },
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      highlights: [
        {
          id: "hl-1",
          pageId: "pdf-100-p1",
          rects: [{ x: 10, y: 4, width: 230, height: 16 }],
          exactText: "Attention is the rarest currency",
          contextBefore: "In a noisy era,",
          contextAfter: "and paper protects it.",
          source: "pen-underline",
          linkedStrokeIds: ["stroke-1"],
          color: "#8E44AD",
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      callouts: [],
      stickies: [
        {
          id: "sticky-1",
          space: "world",
          x: 860,
          y: 120,
          width: 224,
          height: 160,
          color: "sage",
          folded: false,
          typedText: "Connects to chapter 3 argument",
          inkStrokes: [
            {
              id: "mini-ink-1",
              space: "world",
              tool: "fine-pen",
              color: "#1B1B1D",
              size: 2.1,
              opacity: 0.9,
              createdAt: "2026-12-20T00:00:00.000Z",
              points: [
                { x: 10, y: 20, pressure: 0.6, tiltX: 0, tiltY: 0, t: 0 },
                { x: 95, y: 34, pressure: 0.65, tiltX: 0, tiltY: 0, t: 25 },
              ],
            },
          ],
          anchors: [
            { id: "anc-1", pageId: "pdf-100-p1", highlightId: "hl-1", point: { x: 125, y: 12 } },
            { id: "anc-2", pageId: "pdf-100-p2", point: { x: 200, y: 400 } },
          ],
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      bookmarks: [
        {
          id: "bm-auto",
          kind: "auto",
          pageIndex: 1,
          pageId: "pdf-100-p2",
          cameraX: -140,
          cameraY: -320,
          scale: 1.35,
          label: "Last read",
          note: "",
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
        {
          id: "bm-1",
          kind: "manual",
          pageIndex: 0,
          pageId: "pdf-100-p1",
          cameraX: 0,
          cameraY: -40,
          scale: 1.1,
          label: "Key Thesis",
          note: "Re-read before writing seminar memo",
          blockId: "b-1",
          lineY: 142,
          excerpt: "Attention is the rarest currency",
          scrollPercent: 18,
          anchor: {
            kind: "block",
            pageId: "pdf-100-p1",
            blockId: "b-1",
            edge: "body",
            dx: 0,
            dy: 14,
            commitOriginX: 0,
            commitOriginY: 128,
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      ],
      viewState: {
        deviceId: "dev-laptop-1",
        cameraX: -140,
        cameraY: -320,
        scale: 1.35,
        boardMode: "freeform",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      pdfBytes: rawPdfBytes,
    };

    const webBundle: StoredDocumentBundle = {
      meta: {
        id: "web-200",
        title: "Perspectives and Disagreements",
        source: "web",
        sourceUrl: "https://example.org/perspectives",
        captureMode: "exact",
        pageCount: 1,
        tags: ["ai"],
        createdAt: "2026-12-19T12:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [{ id: "web-200-p1", index: 0, x: 0, y: 0, width: 1120, height: 2400, locked: true }],
      strokes: [],
      highlights: [],
      callouts: [],
      stickies: [],
      snapshotHtml: "<!doctype html><html><body><h1>Perspectives</h1><p>Full frozen DOM.</p></body></html>",
    };

    const prefs: BackupPreferences = {
      themePrefs: { family: "harbor-persimmon", appearance: "dark", dockEdge: "left" },
      inkColors: { penColor: "#8E44AD", highlighterColor: "#80D8FF" },
      customColors: { pen: ["#8E44AD", "#FF5733"], highlighter: ["#B9F6CA"] },
      lastOpenedDocId: "pdf-100",
      deviceId: "dev-laptop-1",
    };

    const backupObj = buildFullBackupObject([pdfBundle, webBundle], prefs);
    const json = JSON.stringify(backupObj);
    const reparsed = parseAndValidateBackup(json);

    expect(reparsed.stats.documentCount).toBe(2);
    expect(reparsed.stats.pdfCount).toBe(1);
    expect(reparsed.stats.webCount).toBe(1);
    expect(reparsed.stats.highlightCount).toBe(1);
    expect(reparsed.stats.stickyCount).toBe(1);
    expect(reparsed.stats.strokeCount).toBe(1);
    expect(reparsed.preferences).toEqual(prefs);

    const restoredPdf = deserializeBundleFromBackup(reparsed.documents[0]!);
    const restoredWeb = deserializeBundleFromBackup(reparsed.documents[1]!);

    expect(restoredPdf.meta).toEqual(pdfBundle.meta);
    expect(restoredPdf.frames).toEqual(pdfBundle.frames);
    expect(restoredPdf.strokes).toEqual(pdfBundle.strokes);
    expect(restoredPdf.highlights).toEqual(pdfBundle.highlights);
    expect(restoredPdf.stickies).toEqual(pdfBundle.stickies);
    expect(restoredPdf.bookmarks).toEqual(pdfBundle.bookmarks);
    expect(restoredPdf.viewState).toEqual(pdfBundle.viewState);
    expect(restoredPdf.pdfBytes).toBeDefined();
    expect(Array.from(restoredPdf.pdfBytes!)).toEqual(Array.from(rawPdfBytes));

    expect(restoredWeb.snapshotHtml).toBe(webBundle.snapshotHtml);
    expect(restoredWeb.meta).toEqual(webBundle.meta);
  });

  it("rejects invalid or non-Marginalia JSON files cleanly", () => {
    expect(() => parseAndValidateBackup("not json")).toThrow(/not valid JSON/i);
    expect(() => parseAndValidateBackup(JSON.stringify({ hello: "world" }))).toThrow(
      /not a Marginalia backup/i,
    );
  });

  it("handles chunked Base64 encoding for large binary arrays", () => {
    const big = new Uint8Array(100_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) % 256;
    const b64 = uint8ArrayToBase64(big);
    expect(b64.length).toBeGreaterThan(130_000);
  });

  it("round-trips optional blockDoc cleanly while preserving compatibility with v1 backups without blockDoc", () => {
    const blockDocBundle: StoredDocumentBundle = {
      meta: {
        id: "block-ir-1",
        title: "AI Timelines Block IR",
        source: "web",
        sourceUrl: "https://lensacademy.org/ai-timelines",
        captureMode: "block-ir",
        pageCount: 1,
        tags: ["timelines"],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [
        {
          id: "blk-p1",
          index: 0,
          x: 0,
          y: 0,
          width: 820,
          height: 1060,
          locked: true,
          contentKind: "block-ir",
          blockIds: ["b-h1", "b-p1", "b-disc"],
        },
      ],
      strokes: [],
      highlights: [],
      callouts: [],
      stickies: [],
      blockDoc: {
        irVersion: 1,
        title: "AI Timelines Block IR",
        sourceUrl: "https://lensacademy.org/ai-timelines",
        capturedAt: "2026-12-20T00:00:00.000Z",
        outline: [{ id: "out-1", label: "Overview", level: 1, targetBlockId: "b-h1" }],
        footnotes: {
          "fn-1": [
            {
              id: "b-fn1",
              type: "paragraph",
              inlines: [{ type: "text", text: "Footnote detail." }],
            },
          ],
        },
        assets: {
          "img-1": {
            id: "img-1",
            mimeType: "image/png",
            originalUrl: "https://lensacademy.org/chart.png",
            dataUrl: "data:image/png;base64,AAAA",
          },
        },
        blocks: [
          {
            id: "b-h1",
            type: "heading",
            level: 1,
            inlines: [{ type: "text", text: "Overview" }],
          },
          {
            id: "b-p1",
            type: "paragraph",
            inlines: [{ type: "text", text: "Forecast horizon analysis." }],
          },
          {
            id: "b-disc",
            type: "disclosure",
            variant: "omission",
            summary: [{ type: "text", text: "Omitted section" }],
            defaultOpen: false,
            children: [
              {
                id: "b-nested",
                type: "paragraph",
                inlines: [{ type: "text", text: "Hidden proof step." }],
              },
            ],
          },
        ],
      },
    };

    const backupObj = buildFullBackupObject([blockDocBundle], {});
    const reparsed = parseAndValidateBackup(JSON.stringify(backupObj));
    const restored = deserializeBundleFromBackup(reparsed.documents[0]!);

    expect(restored.blockDoc).toEqual(blockDocBundle.blockDoc);
    expect(restored.frames[0]?.contentKind).toBe("block-ir");
    expect(restored.frames[0]?.blockIds).toEqual(["b-h1", "b-p1", "b-disc"]);

    // Legacy v1 backup without blockDoc field remains 100% valid
    const legacyV1Json = JSON.stringify({
      format: "marginalia-full-backup",
      version: 1,
      exportedAt: "2026-12-01T00:00:00.000Z",
      stats: {
        documentCount: 1,
        pdfCount: 0,
        webCount: 1,
        highlightCount: 0,
        stickyCount: 0,
        strokeCount: 0,
      },
      preferences: {},
      documents: [
        {
          meta: {
            id: "legacy-web-1",
            title: "Legacy Snapshot",
            source: "web",
            pageCount: 1,
            tags: [],
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
          frames: [{ id: "p1", index: 0, x: 0, y: 0, width: 820, height: 1060, locked: true }],
          strokes: [],
          highlights: [],
          callouts: [],
          stickies: [],
          snapshotHtml: "<html><body><p>Legacy</p></body></html>",
        },
      ],
    });
    const validatedLegacy = parseAndValidateBackup(legacyV1Json);
    const restoredLegacy = deserializeBundleFromBackup(validatedLegacy.documents[0]!);
    expect(restoredLegacy.blockDoc).toBeUndefined();
    expect(restoredLegacy.snapshotHtml).toBe("<html><body><p>Legacy</p></body></html>");
  });

  it("ignores malformed array blockDoc values during backup deserialization", () => {
    const malformed = {
      meta: {
        id: "bad-blockdoc-1",
        title: "Malformed BlockDoc",
        source: "web" as const,
        pageCount: 1,
        tags: [],
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frames: [],
      strokes: [],
      highlights: [],
      callouts: [],
      stickies: [],
      blockDoc: [] as unknown as NonNullable<StoredDocumentBundle["blockDoc"]>,
    };

    const restored = deserializeBundleFromBackup(malformed);
    expect(restored.blockDoc).toBeUndefined();
  });
});
