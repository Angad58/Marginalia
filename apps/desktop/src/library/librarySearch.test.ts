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

  it("searches blockDoc body blocks, nested disclosures/tabs, and footnotes while ignoring hidden-chrome/markup noise", () => {
    const blockLibrary: StoredDocumentBundle[] = [
      {
        meta: {
          id: "ir-doc-1",
          title: "AI Timelines Module",
          source: "web",
          sourceUrl: "https://lensacademy.org/timelines",
          captureMode: "block-ir",
          pageCount: 2,
          tags: [],
          createdAt: "2026-12-20T00:00:00Z",
          updatedAt: "2026-12-20T00:00:00Z",
        },
        frames: [
          {
            id: "f-p1",
            index: 0,
            x: 0,
            y: 0,
            width: 820,
            height: 1040,
            locked: true,
            contentKind: "block-ir",
            blockIds: ["b-h1", "b-disc"],
          },
          {
            id: "f-p2",
            index: 1,
            x: 0,
            y: 1080,
            width: 820,
            height: 1040,
            locked: true,
            contentKind: "block-ir",
            blockIds: ["b-tabs", "b-raw", "b-svg"],
          },
        ],
        strokes: [],
        highlights: [],
        stickies: [],
        blockDoc: {
          irVersion: 1,
          title: "AI Timelines Module",
          sourceUrl: "https://lensacademy.org/timelines",
          capturedAt: "2026-12-20T00:00:00Z",
          outline: [],
          assets: {},
          footnotes: {
            "fn-1": [
              {
                id: "b-fn1",
                type: "paragraph",
                inlines: [{ type: "text", text: "Calibration footnote on algorithmic efficiency." }],
              },
            ],
          },
          blocks: [
            {
              id: "b-h1",
              type: "heading",
              level: 1,
              inlines: [{ type: "text", text: "Compute Scaling Trajectories" }],
            },
            {
              id: "b-disc",
              type: "disclosure",
              variant: "omission",
              defaultOpen: false,
              summary: [{ type: "text", text: "Omitted derivation" }],
              children: [
                {
                  id: "b-disc-p",
                  type: "paragraph",
                  inlines: [
                    {
                      type: "text",
                      text: "Chinchilla optimal allocation balances parameters and tokens.",
                    },
                  ],
                },
                {
                  id: "b-disc-noise",
                  type: "paragraph",
                  inlines: [{ type: "text", text: "— End of omitted text —" }],
                },
              ],
            },
            {
              id: "b-tabs",
              type: "tabs",
              defaultTabId: "t1",
              tabs: [
                {
                  id: "t1",
                  label: "Optimistic",
                  children: [
                    {
                      id: "b-tab-p",
                      type: "paragraph",
                      inlines: [{ type: "text", text: "Rapid recursive self-improvement scenario." }],
                    },
                  ],
                },
              ],
            },
            {
              id: "b-raw",
              type: "raw-fragment",
              html: "<div class='tweet-chrome-secret'>css-noise-class</div>",
              css: ".hidden-chrome-token { display: none; }",
              fallbackText: "Tweet card discussing frontier benchmarks",
            },
            {
              id: "b-svg",
              type: "svg-figure",
              svgMarkup: "<svg><g id='svg-internal-id-noise'/></svg>",
              fallbackText: "Trajectory chart comparing FLOPs",
            },
          ],
        },
      },
    ];

    const discHits = searchLibraryBundles(blockLibrary, "chinchilla");
    expect(discHits).toHaveLength(1);
    expect(discHits[0]).toMatchObject({
      docId: "ir-doc-1",
      kind: "body",
      blockId: "b-disc-p",
      pageNumber: 1,
    });
    expect(discHits[0]?.snippet).toContain("Chinchilla optimal allocation");

    const tabHits = searchLibraryBundles(blockLibrary, "recursive self-improvement");
    expect(tabHits).toHaveLength(1);
    expect(tabHits[0]).toMatchObject({
      docId: "ir-doc-1",
      kind: "body",
      blockId: "b-tab-p",
      pageNumber: 2,
    });

    const fnHits = searchLibraryBundles(blockLibrary, "algorithmic efficiency");
    expect(fnHits).toHaveLength(1);
    expect(fnHits[0]).toMatchObject({
      docId: "ir-doc-1",
      kind: "body",
      blockId: "b-fn1",
      pageNumber: 2,
    });

    // Fallback text is searchable, while raw HTML/CSS/SVG/omission-footer chrome is ignored
    expect(searchLibraryBundles(blockLibrary, "frontier benchmarks")).toHaveLength(1);
    expect(searchLibraryBundles(blockLibrary, "tweet-chrome-secret")).toHaveLength(0);
    expect(searchLibraryBundles(blockLibrary, "hidden-chrome-token")).toHaveLength(0);
    expect(searchLibraryBundles(blockLibrary, "svg-internal-id-noise")).toHaveLength(0);
    expect(searchLibraryBundles(blockLibrary, "End of omitted text")).toHaveLength(0);
  });
});
