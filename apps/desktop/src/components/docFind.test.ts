import { describe, expect, it } from "vitest";
import type { MarginaliaBlockDocument } from "@marginalia/shared";
import { searchBlockDocument } from "./DocFindBar";

function makeSearchDoc(): MarginaliaBlockDocument {
  return {
    irVersion: 1,
    title: "AI Timelines Lesson",
    sourceUrl: "https://example.com/timelines",
    capturedAt: "2026-12-25T00:00:00Z",
    outline: [
      { id: "o-1", label: "Overview", level: 1, targetBlockId: "b-head" },
    ],
    footnotes: {
      fn1: [
        {
          id: "fn-1-p",
          type: "paragraph",
          inlines: [{ type: "text", text: "Footnote timeline note." }],
        },
      ],
    },
    assets: {},
    blocks: [
      {
        id: "b-head",
        type: "heading",
        level: 1,
        inlines: [{ type: "text", text: "AI Timelines Overview" }],
      },
      {
        id: "b-para",
        type: "paragraph",
        inlines: [
          { type: "text", text: "Compute scaling drives " },
          { type: "text", text: "timeline", marks: ["bold"] },
          { type: "text", text: " estimates and timeline debates." },
        ],
      },
      {
        id: "b-disc",
        type: "disclosure",
        variant: "omission",
        summary: [{ type: "text", text: "[Omitted timeline calculation]" }],
        defaultOpen: false,
        children: [
          {
            id: "b-disc-p",
            type: "paragraph",
            inlines: [
              { type: "text", text: "Hidden timeline projection inside omission." },
            ],
          },
          {
            id: "b-disc-code",
            type: "code",
            language: "ts",
            code: "const timelineHorizon = 2029;",
          },
        ],
      },
      {
        id: "b-tabs",
        type: "tabs",
        defaultTabId: "tab-summary",
        tabs: [
          {
            id: "tab-summary",
            label: "Summary",
            children: [
              {
                id: "b-tab1-p",
                type: "paragraph",
                inlines: [{ type: "text", text: "Active tab timeline summary." }],
              },
            ],
          },
          {
            id: "tab-details",
            label: "Details",
            children: [
              {
                id: "b-tab2-p",
                type: "paragraph",
                inlines: [{ type: "text", text: "Inactive tab timeline appendix." }],
              },
              {
                id: "b-tab2-disc",
                type: "disclosure",
                variant: "solution",
                summary: [{ type: "text", text: "Show solution" }],
                defaultOpen: false,
                children: [
                  {
                    id: "b-tab2-disc-p",
                    type: "paragraph",
                    inlines: [{ type: "text", text: "Double-hidden timeline proof." }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "b-table",
        type: "table",
        caption: "Timeline Benchmarks",
        headers: [[[{ type: "text", text: "Era" }], [{ type: "text", text: "Note" }]]],
        rows: [[[{ type: "text", text: "2026" }], [{ type: "text", text: "Baseline" }]]],
      },
    ],
  };
}

describe("searchBlockDocument", () => {
  it("returns empty array for empty or whitespace queries", () => {
    const doc = makeSearchDoc();
    expect(searchBlockDocument(doc, "")).toEqual([]);
    expect(searchBlockDocument(doc, "   ")).toEqual([]);
  });

  it("finds matches across visible blocks, collapsed disclosures, inactive tabs, tables, and footnotes", () => {
    const doc = makeSearchDoc();
    const matches = searchBlockDocument(doc, "timeline");

    // b-head(1), b-para(2), b-disc summary(1), b-disc-p(1), b-disc-code(1),
    // b-tab1-p(1), b-tab2-p(1), b-tab2-disc-p(1), b-table(1), fn-1-p(1) = 11 matches
    expect(matches).toHaveLength(11);

    const byBlock = new Map(matches.map((m) => [m.blockId, m]));

    // Visible heading & paragraph
    expect(byBlock.get("b-head")).toMatchObject({
      charStart: 3,
      charEnd: 11,
      matchedText: "Timeline",
      insideHiddenDisclosure: false,
      insideInactiveTab: false,
    });

    const paraMatches = matches.filter((m) => m.blockId === "b-para");
    expect(paraMatches).toHaveLength(2);
    expect(paraMatches[0]!.charStart).toBe(23);
    expect(paraMatches[1]!.charStart).toBe(46);

    // Disclosure summary itself is visible; children inside closed disclosure are marked hidden
    expect(byBlock.get("b-disc")?.insideHiddenDisclosure).toBe(false);
    expect(byBlock.get("b-disc-p")).toMatchObject({
      insideHiddenDisclosure: true,
      insideInactiveTab: false,
    });
    expect(byBlock.get("b-disc-code")).toMatchObject({
      insideHiddenDisclosure: true,
      insideInactiveTab: false,
    });

    // Active tab vs inactive tab vs collapsed disclosure inside inactive tab
    expect(byBlock.get("b-tab1-p")).toMatchObject({
      insideHiddenDisclosure: false,
      insideInactiveTab: false,
    });
    expect(byBlock.get("b-tab2-p")).toMatchObject({
      insideHiddenDisclosure: false,
      insideInactiveTab: true,
    });
    expect(byBlock.get("b-tab2-disc-p")).toMatchObject({
      insideHiddenDisclosure: true,
      insideInactiveTab: true,
    });

    // Footnote match
    expect(byBlock.get("fn-1-p")).toMatchObject({
      insideHiddenDisclosure: false,
      insideInactiveTab: false,
    });
  });

  it("respects dynamic openDisclosures and activeTabs state overrides", () => {
    const doc = makeSearchDoc();
    const matches = searchBlockDocument(doc, "timeline", {
      openDisclosures: { "b-disc": true },
      activeTabs: { "b-tabs": "tab-details" },
    });

    const byBlock = new Map(matches.map((m) => [m.blockId, m]));
    expect(byBlock.get("b-disc-p")?.insideHiddenDisclosure).toBe(false);
    expect(byBlock.get("b-tab1-p")?.insideInactiveTab).toBe(true);
    expect(byBlock.get("b-tab2-p")?.insideInactiveTab).toBe(false);
    expect(byBlock.get("b-tab2-disc-p")).toMatchObject({
      insideHiddenDisclosure: true,
      insideInactiveTab: false,
    });
  });

  it("walks nested blocks inside footnotes recursively and searches tab labels with active-tab status", () => {
    const doc = makeSearchDoc();
    doc.footnotes.fnNested = [
      {
        id: "fn-quote",
        type: "blockquote",
        children: [
          {
            id: "fn-quote-p",
            type: "paragraph",
            inlines: [{ type: "text", text: "Nested footnote quote match." }],
          },
        ],
      },
      {
        id: "fn-list",
        type: "list",
        ordered: false,
        items: [
          {
            id: "fn-li-1",
            inlines: [{ type: "text", text: "List item" }],
            children: [
              {
                id: "fn-li-nested-callout",
                type: "callout",
                tone: "note",
                children: [
                  {
                    id: "fn-callout-p",
                    type: "paragraph",
                    inlines: [{ type: "text", text: "Nested footnote callout match." }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "fn-disc",
        type: "disclosure",
        variant: "details",
        defaultOpen: false,
        summary: [{ type: "text", text: "Footnote details" }],
        children: [
          {
            id: "fn-disc-p",
            type: "paragraph",
            inlines: [{ type: "text", text: "Nested footnote disclosure match." }],
          },
        ],
      },
    ];

    const fnMatches = searchBlockDocument(doc, "match");
    const byBlock = new Map(fnMatches.map((m) => [m.blockId, m]));
    expect(byBlock.get("fn-quote-p")).toMatchObject({
      insideHiddenDisclosure: false,
      insideInactiveTab: false,
    });
    expect(byBlock.get("fn-callout-p")).toMatchObject({
      insideHiddenDisclosure: false,
      insideInactiveTab: false,
    });
    expect(byBlock.get("fn-disc-p")).toMatchObject({
      insideHiddenDisclosure: true,
      insideInactiveTab: false,
    });

    // Tab labels are searchable and report whether their tab is inactive
    const activeLabelMatches = searchBlockDocument(doc, "Summary");
    expect(activeLabelMatches.some((m) => m.blockId === "b-tabs" && !m.insideInactiveTab)).toBe(true);

    const inactiveLabelMatches = searchBlockDocument(doc, "Details");
    expect(inactiveLabelMatches.some((m) => m.blockId === "b-tabs" && m.insideInactiveTab)).toBe(true);

    const overriddenLabelMatches = searchBlockDocument(doc, "Details", {
      activeTabs: { "b-tabs": "tab-details" },
    });
    expect(overriddenLabelMatches.some((m) => m.blockId === "b-tabs" && !m.insideInactiveTab)).toBe(true);
  });
});
