import { describe, expect, it } from "vitest";
import type { StoredDocumentBundle } from "../storage/libraryBridge";
import { searchLibraryBundles } from "./librarySearch";

const sampleLibrary: StoredDocumentBundle[] = [
  {
    meta: {
      id: "book-1",
      title: "Perspectives and disagreements",
      source: "web",
      sourceUrl: "https://lensacademy.org/ai",
      pageCount: 1,
      tags: ["ai-safety", "reading"],
      createdAt: "2026-12-19T00:00:00Z",
      updatedAt: "2026-12-19T12:00:00Z",
    },
    frames: [{ id: "f1", index: 0, x: 0, y: 0, width: 760, height: 1200, locked: true }],
    strokes: [],
    highlights: [
      {
        id: "hl-1",
        pageId: "f1",
        rects: [{ x: 40, y: 120, width: 220, height: 18 }],
        exactText: "mitigating the risk of extinction",
        contextBefore: "statement declaring that",
        contextAfter: "from AI should be a global priority",
        source: "pen-underline",
        linkedStrokeIds: ["s1"],
        color: "#C9303E",
        createdAt: "2026-12-19T12:00:00Z",
      },
    ],
    stickies: [
      {
        id: "st-1",
        space: "world",
        x: 800,
        y: 120,
        width: 220,
        height: 150,
        color: "butter",
        folded: false,
        typedText: "Compare with Bostrom superintelligence chapter",
        inkStrokes: [],
        anchors: [{ id: "a1", pageId: "f1", highlightId: "hl-1", point: { x: 150, y: 129 } }],
        createdAt: "2026-12-19T12:00:00Z",
        updatedAt: "2026-12-19T12:00:00Z",
      },
    ],
  },
  {
    meta: {
      id: "pdf-2",
      title: "Designing Data-Intensive Applications",
      source: "pdf",
      pageCount: 12,
      tags: ["systems"],
      createdAt: "2026-12-18T00:00:00Z",
      updatedAt: "2026-12-18T12:00:00Z",
    },
    frames: [{ id: "p1", index: 0, x: 0, y: 0, width: 760, height: 1020, locked: true }],
    strokes: [],
    highlights: [],
    stickies: [],
  },
];

describe("Cross-Library Global Search", () => {
  it("finds underlined quotes, sticky notes, and matching document titles across books", () => {
    const quoteHits = searchLibraryBundles(sampleLibrary, "extinction");
    expect(quoteHits).toHaveLength(1);
    expect(quoteHits[0]).toMatchObject({
      docId: "book-1",
      kind: "underline",
      highlightId: "hl-1",
      pageNumber: 1,
    });

    const stickyHits = searchLibraryBundles(sampleLibrary, "Bostrom");
    expect(stickyHits).toHaveLength(1);
    expect(stickyHits[0]).toMatchObject({
      docId: "book-1",
      kind: "sticky",
      stickyId: "st-1",
    });

    const docHits = searchLibraryBundles(sampleLibrary, "Data-Intensive");
    expect(docHits).toHaveLength(1);
    expect(docHits[0]).toMatchObject({
      docId: "pdf-2",
      kind: "document",
    });
  });

  it("matches tags cleanly", () => {
    const tagHits = searchLibraryBundles(sampleLibrary, "ai-safety");
    expect(tagHits).toHaveLength(1);
    expect(tagHits[0]?.docId).toBe("book-1");
  });
});
