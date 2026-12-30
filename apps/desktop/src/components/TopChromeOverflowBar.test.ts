import { describe, expect, it } from "vitest";
import {
  DEFAULT_OVERFLOW_ITEM_WIDTH_PX,
  partitionOverflowItems,
  type PartitionableOverflowItem,
} from "./TopChromeOverflowBar";

interface TestAction extends PartitionableOverflowItem {
  label: string;
}

function makeItems(): TestAction[] {
  return [
    { id: "find", label: "Find", priority: 60 },
    { id: "export", label: "Export", priority: 40 },
    { id: "add", label: "Add", priority: 50 },
    { id: "notes", label: "Notes", priority: 90 },
    { id: "lock", label: "Vertical Lock", priority: 80 },
    { id: "theme", label: "Theme", priority: 100 },
  ];
}

const WIDTHS: Record<string, number> = {
  find: 72,
  export: 84,
  add: 66,
  notes: 82,
  lock: 94,
  theme: 36,
};

describe("partitionOverflowItems", () => {
  it("returns empty lists for an empty input", () => {
    expect(partitionOverflowItems([], 500, {}, 34)).toEqual({
      inlineItems: [],
      overflowItems: [],
    });
  });

  it("keeps all items inline without reserving trigger width when everything fits", () => {
    const items = makeItems();
    const exactTotal = Object.values(WIDTHS).reduce((acc, w) => acc + w, 0); // 434

    const result = partitionOverflowItems(items, exactTotal, WIDTHS, 34);
    expect(result.inlineItems.map((i) => i.id)).toEqual([
      "find",
      "export",
      "add",
      "notes",
      "lock",
      "theme",
    ]);
    expect(result.overflowItems).toEqual([]);
  });

  it("keeps highest-priority items inline and preserves original order in both inline and overflow lists", () => {
    const items = makeItems();
    // Available: 250px, trigger: 34px -> 216px remaining for inline items.
    // Ranked by priority DESC:
    //   theme (100, 36px) -> used 70
    //   notes (90, 82px)  -> used 152
    //   lock  (80, 94px)  -> 246 <= 250! Fits!
    //   find  (60, 72px)  -> 318 > 250 (overflow)
    //   add   (50, 66px)  -> 312 > 250 (overflow)
    //   export(40, 84px)  -> 330 > 250 (overflow)
    const result = partitionOverflowItems(items, 250, WIDTHS, 34);

    // Inline order matches original order (notes -> lock -> theme)
    expect(result.inlineItems.map((i) => i.id)).toEqual(["notes", "lock", "theme"]);
    // Overflow order matches original order (find -> export -> add)
    expect(result.overflowItems.map((i) => i.id)).toEqual(["find", "export", "add"]);
  });

  it("breaks priority ties in favor of earlier items", () => {
    const tied: TestAction[] = [
      { id: "first", label: "First", priority: 50 },
      { id: "second", label: "Second", priority: 50 },
      { id: "third", label: "Third", priority: 50 },
    ];
    const widths = { first: 80, second: 80, third: 80 };

    // 200px total with 34px trigger -> 166px remaining -> fits 2 items (160px)
    const result = partitionOverflowItems(tied, 200, widths, 34);
    expect(result.inlineItems.map((i) => i.id)).toEqual(["first", "second"]);
    expect(result.overflowItems.map((i) => i.id)).toEqual(["third"]);
  });

  it("accounts for inter-item gapPx when provided", () => {
    const items: TestAction[] = [
      { id: "a", label: "A", priority: 10 },
      { id: "b", label: "B", priority: 20 },
      { id: "c", label: "C", priority: 30 },
    ];
    const widths = { a: 60, b: 60, c: 60 };

    // Without gap: 180 fits all 3. With gap=6: 60*3 + 6*2 = 192 > 180 -> must overflow!
    // Trigger 34 + c(60+6) + b(60+6) = 166 <= 180 -> b & c inline, a overflows.
    const result = partitionOverflowItems(items, 180, widths, 34, 6);
    expect(result.inlineItems.map((i) => i.id)).toEqual(["b", "c"]);
    expect(result.overflowItems.map((i) => i.id)).toEqual(["a"]);

    // Exact total with gap (192) fits all 3 with zero overflow
    const exactFit = partitionOverflowItems(items, 192, widths, 34, 6);
    expect(exactFit.inlineItems.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(exactFit.overflowItems).toEqual([]);
  });

  it("moves every item to overflow on ultra-narrow or zero-width containers", () => {
    const items = makeItems();

    const narrow = partitionOverflowItems(items, 50, WIDTHS, 34);
    expect(narrow.inlineItems).toEqual([]);
    expect(narrow.overflowItems.map((i) => i.id)).toEqual(items.map((i) => i.id));

    const zero = partitionOverflowItems(items, 0, WIDTHS, 34);
    expect(zero.inlineItems).toEqual([]);
    expect(zero.overflowItems).toHaveLength(items.length);

    const negative = partitionOverflowItems(items, -20, WIDTHS, 34);
    expect(negative.inlineItems).toEqual([]);
    expect(negative.overflowItems).toHaveLength(items.length);
  });

  it("supports array widths and falls back gracefully when a width is missing", () => {
    const items: TestAction[] = [
      { id: "a", label: "A", priority: 10 },
      { id: "b", label: "B", priority: 90 },
      { id: "c", label: "C", priority: 50 },
    ];

    const fromArray = partitionOverflowItems(items, 140, [60, 60, 60], 34);
    // Remaining after trigger: 106 -> fits only highest priority 'b' (60)
    expect(fromArray.inlineItems.map((i) => i.id)).toEqual(["b"]);
    expect(fromArray.overflowItems.map((i) => i.id)).toEqual(["a", "c"]);

    // Missing widths fall back to DEFAULT_OVERFLOW_ITEM_WIDTH_PX
    const fallbackTotal = DEFAULT_OVERFLOW_ITEM_WIDTH_PX * 3;
    const fromPartialMap = partitionOverflowItems(items, fallbackTotal, {}, 34);
    expect(fromPartialMap.inlineItems).toHaveLength(3);
    expect(fromPartialMap.overflowItems).toEqual([]);
  });

  it("never wraps or loses items across a full sweep of portrait and desktop widths", () => {
    const items = makeItems();
    const gapPx = 6;
    const triggerPx = 34;

    for (let width = 0; width <= 600; width += 7) {
      const { inlineItems, overflowItems } = partitionOverflowItems(
        items,
        width,
        WIDTHS,
        triggerPx,
        gapPx,
      );

      // Partition completeness & uniqueness
      expect(inlineItems.length + overflowItems.length).toBe(items.length);
      const seen = new Set([...inlineItems, ...overflowItems].map((i) => i.id));
      expect(seen.size).toBe(items.length);

      // Original relative order preserved in both lists
      const originalIndex = new Map(items.map((item, idx) => [item.id, idx]));
      for (let i = 1; i < inlineItems.length; i += 1) {
        expect(originalIndex.get(inlineItems[i]!.id)!).toBeGreaterThan(
          originalIndex.get(inlineItems[i - 1]!.id)!,
        );
      }
      for (let i = 1; i < overflowItems.length; i += 1) {
        expect(originalIndex.get(overflowItems[i]!.id)!).toBeGreaterThan(
          originalIndex.get(overflowItems[i - 1]!.id)!,
        );
      }

      // Single-row budget strictly respected whenever any inline item is rendered
      if (inlineItems.length > 0) {
        const inlineWidth = inlineItems.reduce((sum, item) => sum + WIDTHS[item.id]!, 0);
        const totalRowWidth =
          overflowItems.length > 0
            ? inlineWidth + inlineItems.length * gapPx + triggerPx
            : inlineWidth + Math.max(0, inlineItems.length - 1) * gapPx;
        expect(totalRowWidth).toBeLessThanOrEqual(width);
      }
    }
  });

  it("always places alwaysOverflow settings items into overflowItems and reserves trigger width", () => {
    const items: TestAction[] = [
      { id: "find", label: "Find", priority: 95 },
      { id: "notes", label: "Notes", priority: 90 },
      { id: "pan-lock", label: "Y-Pan Lock", priority: 80, alwaysOverflow: true },
      { id: "pen-only", label: "Pencil-Only", priority: 65, alwaysOverflow: true },
    ];
    const widths = { find: 70, notes: 80, "pan-lock": 90, "pen-only": 90 };

    // Wide container: find & notes stay inline, pan-lock & pen-only stay inside Gear menu
    const wide = partitionOverflowItems(items, 500, widths, 34, 6);
    expect(wide.inlineItems.map((i) => i.id)).toEqual(["find", "notes"]);
    expect(wide.overflowItems.map((i) => i.id)).toEqual(["pan-lock", "pen-only"]);

    // Tight container (150px): trigger (34) + find (70+6=76) = 110 <= 150; notes (80+6) would exceed 150
    const tight = partitionOverflowItems(items, 150, widths, 34, 6);
    expect(tight.inlineItems.map((i) => i.id)).toEqual(["find"]);
    expect(tight.overflowItems.map((i) => i.id)).toEqual(["notes", "pan-lock", "pen-only"]);
  });
});
