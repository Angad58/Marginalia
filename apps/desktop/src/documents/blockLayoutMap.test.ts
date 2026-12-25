import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveHighlightRects,
  resolvePointAnchor,
  resolveStrokeTransform,
  type Block,
  type PageFrame,
} from "@marginalia/shared";
import { BlockLayoutRegistry } from "./blockLayoutMap";

interface MockRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

class MockTextNode {
  nodeType = 3;
  parentElement: MockElement | null = null;
  constructor(public nodeValue: string) {}
}

class MockElement {
  nodeType = 1;
  parentElement: MockElement | null = null;
  offsetParent: MockElement | null = null;
  offsetLeft = 0;
  offsetTop = 0;
  offsetWidth = 0;
  offsetHeight = 0;
  children: Array<MockElement | MockTextNode> = [];
  attrs = new Map<string, string>();
  ownerDocument!: MockDocument;
  private clientRect: MockRect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };

  constructor(
    public tagName: string,
    ownerDocument?: MockDocument,
  ) {
    if (ownerDocument) this.ownerDocument = ownerDocument;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  appendChild<T extends MockElement | MockTextNode>(child: T): T {
    child.parentElement = this;
    if (child instanceof MockElement && !child.ownerDocument) {
      child.ownerDocument = this.ownerDocument;
    }
    this.children.push(child);
    return child;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    for (const c of this.children) {
      if (c === other) return true;
      if (c instanceof MockElement && c.contains(other)) return true;
    }
    return false;
  }

  closest(selector: string): MockElement | null {
    const selectors = selector.split(",").map((s) => s.trim());
    let cur: MockElement | null = this;
    while (cur) {
      for (const sel of selectors) {
        if (sel.startsWith("[") && sel.endsWith("]")) {
          const inner = sel.slice(1, -1);
          const eqIdx = inner.indexOf("=");
          if (eqIdx === -1) {
            if (cur.hasAttribute(inner)) return cur;
          } else {
            const attrName = inner.slice(0, eqIdx);
            const attrVal = inner.slice(eqIdx + 1).replace(/^['"]|['"]$/g, "");
            if (cur.getAttribute(attrName) === attrVal) return cur;
          }
        } else if (sel.startsWith(".")) {
          // Unused in mock unless needed
        } else if (cur.tagName.toLowerCase() === sel.toLowerCase()) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const attrName =
      selector.startsWith("[") && selector.endsWith("]")
        ? selector.slice(1, -1)
        : null;
    const visit = (node: MockElement) => {
      for (const c of node.children) {
        if (c instanceof MockElement) {
          if (attrName && c.hasAttribute(attrName)) {
            out.push(c);
          }
          visit(c);
        }
      }
    };
    visit(this);
    return out;
  }

  setClientRect(rect: { left: number; top: number; width: number; height: number }): void {
    this.clientRect = {
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    };
  }

  getBoundingClientRect(): MockRect {
    return this.clientRect;
  }
}

class MockRange {
  startNode: MockTextNode | null = null;
  startOffset = 0;
  endNode: MockTextNode | null = null;
  endOffset = 0;
  getClientRectsCallCount = 0;

  constructor(private doc: MockDocument) {}

  setStart(node: MockTextNode, offset: number): void {
    this.startNode = node;
    this.startOffset = offset;
  }

  setEnd(node: MockTextNode, offset: number): void {
    this.endNode = node;
    this.endOffset = offset;
  }

  getClientRects(): MockRect[] {
    this.getClientRectsCallCount++;
    if (!this.startNode || !this.endNode) return [];
    const startBlock = this.startNode.parentElement?.closest("[data-mg-block-id]") ?? null;
    const endBlock = this.endNode.parentElement?.closest("[data-mg-block-id]") ?? null;
    const scale = this.doc.zoomScale;
    const rootRect = this.doc.rootEl.getBoundingClientRect();

    // Compute simple deterministic per-char geometry (8px wide, 18px tall per character)
    const charW = 8;
    const lineH = 18;
    const startBlockTop = startBlock ? startBlock.offsetTop : 0;
    const startBlockLeft = startBlock ? startBlock.offsetLeft : 0;

    // Find char index within startBlock
    const startIdx = this.computeOffsetInBlock(startBlock, this.startNode, this.startOffset);
    const endIdx = this.computeOffsetInBlock(
      endBlock ?? startBlock,
      this.endNode,
      this.endOffset,
    );
    const len = Math.max(1, endIdx - startIdx);

    const localX = startBlockLeft + startIdx * charW;
    const localY = startBlockTop + 4;
    const localW = len * charW;

    const left = rootRect.left + localX * scale;
    const top = rootRect.top + localY * scale;
    return [
      {
        left,
        top,
        width: localW * scale,
        height: lineH * scale,
        right: left + localW * scale,
        bottom: top + lineH * scale,
      },
    ];
  }

  getBoundingClientRect(): MockRect {
    return (
      this.getClientRects()[0] ?? {
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        right: 0,
        bottom: 0,
      }
    );
  }

  private computeOffsetInBlock(
    block: MockElement | null,
    target: MockTextNode,
    offset: number,
  ): number {
    if (!block) return offset;
    let total = 0;
    let found = false;
    const visit = (el: MockElement) => {
      for (const c of el.children) {
        if (found) return;
        if (c instanceof MockTextNode) {
          if (c === target) {
            total += offset;
            found = true;
            return;
          }
          total += c.nodeValue.length;
        } else if (c instanceof MockElement && !c.hasAttribute("data-mg-block-id")) {
          visit(c);
        }
      }
    };
    visit(block);
    return total;
  }
}

class MockDocument {
  zoomScale = 1;
  rootEl!: MockElement;
  createdRange!: MockRange;

  createTreeWalker(
    root: MockElement,
    _whatToShow: number,
    filter: { acceptNode(node: MockTextNode): number },
  ) {
    const nodes: MockTextNode[] = [];
    const collect = (el: MockElement) => {
      for (const c of el.children) {
        if (c instanceof MockTextNode) {
          if (filter.acceptNode(c) === 1) nodes.push(c);
        } else if (c instanceof MockElement) {
          collect(c);
        }
      }
    };
    collect(root);
    let idx = 0;
    return {
      nextNode: () => (idx < nodes.length ? nodes[idx++]! : null),
    };
  }

  createRange(): MockRange {
    this.createdRange = new MockRange(this);
    return this.createdRange;
  }
}

let resizeCallbacks: Array<() => void> = [];

class MockResizeObserver {
  observed = new Set<Element>();
  constructor(cb: () => void) {
    resizeCallbacks.push(cb);
  }
  observe(el: Element): void {
    this.observed.add(el);
  }
  unobserve(el: Element): void {
    this.observed.delete(el);
  }
  disconnect(): void {
    this.observed.clear();
  }
}

describe("BlockLayoutRegistry", () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalNodeFilter = globalThis.NodeFilter;

  beforeEach(() => {
    resizeCallbacks = [];
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    globalThis.NodeFilter = {
      SHOW_TEXT: 4,
      FILTER_ACCEPT: 1,
      FILTER_REJECT: 2,
    } as unknown as typeof NodeFilter;
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    globalThis.NodeFilter = originalNodeFilter;
  });

  function buildFixtureDom(zoomScale = 1) {
    const doc = new MockDocument();
    doc.zoomScale = zoomScale;

    const root = new MockElement("div", doc);
    doc.rootEl = root;
    root.offsetWidth = 760;
    root.offsetHeight = 1040;
    root.setClientRect({
      left: 120,
      top: 80,
      width: 760 * zoomScale,
      height: 1040 * zoomScale,
    });

    const b1 = new MockElement("div", doc);
    b1.setAttribute("data-mg-block-id", "b-intro");
    b1.offsetParent = root;
    b1.offsetLeft = 72;
    b1.offsetTop = 64;
    b1.offsetWidth = 616;
    b1.offsetHeight = 40;
    const p1 = new MockElement("p", doc);
    p1.appendChild(new MockTextNode("Hello "));
    const strong = new MockElement("strong", doc);
    strong.appendChild(new MockTextNode("world"));
    p1.appendChild(strong);
    p1.appendChild(new MockTextNode(" timelines"));
    b1.appendChild(p1);
    root.appendChild(b1);

    // Disclosure block containing a collapsed body with child block b-secret
    const disc = new MockElement("div", doc);
    disc.setAttribute("data-mg-block-id", "b-disc");
    disc.offsetParent = root;
    disc.offsetLeft = 72;
    disc.offsetTop = 120;
    disc.offsetWidth = 616;
    disc.offsetHeight = 42;
    const discSummary = new MockElement("button", doc);
    discSummary.appendChild(new MockTextNode("Omitted section"));
    disc.appendChild(discSummary);

    const discBody = new MockElement("div", doc);
    discBody.setAttribute("data-mg-collapsed-host", "b-disc");
    discBody.setAttribute("hidden", "");

    const secret = new MockElement("div", doc);
    secret.setAttribute("data-mg-block-id", "b-secret");
    secret.offsetParent = root;
    secret.offsetLeft = 88;
    secret.offsetTop = 176;
    secret.offsetWidth = 584;
    secret.offsetHeight = 36;
    const secretP = new MockElement("p", doc);
    secretP.appendChild(new MockTextNode("Hidden insight"));
    secret.appendChild(secretP);

    discBody.appendChild(secret);
    disc.appendChild(discBody);
    root.appendChild(disc);

    // Tabs block with active tab-a and inactive tab-b
    const tabs = new MockElement("div", doc);
    tabs.setAttribute("data-mg-block-id", "b-tabs");
    tabs.offsetParent = root;
    tabs.offsetLeft = 72;
    tabs.offsetTop = 180;
    tabs.offsetWidth = 616;
    tabs.offsetHeight = 90;

    const panelA = new MockElement("div", doc);
    const tabABlock = new MockElement("div", doc);
    tabABlock.setAttribute("data-mg-block-id", "b-tab-a-child");
    tabABlock.offsetParent = tabs;
    tabABlock.offsetLeft = 16;
    tabABlock.offsetTop = 44;
    tabABlock.offsetWidth = 580;
    tabABlock.offsetHeight = 32;
    tabABlock.appendChild(new MockTextNode("Visible tab A"));
    panelA.appendChild(tabABlock);
    tabs.appendChild(panelA);

    const panelB = new MockElement("div", doc);
    panelB.setAttribute("data-mg-collapsed-host", "b-tabs");
    panelB.setAttribute("hidden", "");
    const tabBBlock = new MockElement("div", doc);
    tabBBlock.setAttribute("data-mg-block-id", "b-tab-b-child");
    tabBBlock.offsetParent = tabs;
    tabBBlock.offsetLeft = 16;
    tabBBlock.offsetTop = 44;
    tabBBlock.offsetWidth = 580;
    tabBBlock.offsetHeight = 32;
    tabBBlock.appendChild(new MockTextNode("Hidden tab B"));
    panelB.appendChild(tabBBlock);
    tabs.appendChild(panelB);

    root.appendChild(tabs);

    // Paragraph below disclosure & tabs
    const below = new MockElement("div", doc);
    below.setAttribute("data-mg-block-id", "b-below");
    below.offsetParent = root;
    below.offsetLeft = 72;
    below.offsetTop = 290;
    below.offsetWidth = 616;
    below.offsetHeight = 44;
    below.appendChild(new MockTextNode("AI timelines shift cleanly"));
    root.appendChild(below);

    const blocks: Block[] = [
      { id: "b-intro", type: "paragraph", inlines: [{ type: "text", text: "Hello world timelines" }] },
      {
        id: "b-disc",
        type: "disclosure",
        variant: "omission",
        summary: [{ type: "text", text: "Omitted section" }],
        defaultOpen: false,
        children: [
          { id: "b-secret", type: "paragraph", inlines: [{ type: "text", text: "Hidden insight" }] },
        ],
      },
      {
        id: "b-tabs",
        type: "tabs",
        defaultTabId: "tab-a",
        tabs: [
          {
            id: "tab-a",
            label: "Tab A",
            children: [
              { id: "b-tab-a-child", type: "paragraph", inlines: [{ type: "text", text: "Visible tab A" }] },
            ],
          },
          {
            id: "tab-b",
            label: "Tab B",
            children: [
              { id: "b-tab-b-child", type: "paragraph", inlines: [{ type: "text", text: "Hidden tab B" }] },
            ],
          },
        ],
      },
      { id: "b-below", type: "paragraph", inlines: [{ type: "text", text: "AI timelines shift cleanly" }] },
    ];

    return { doc, root, b1, disc, discBody, secret, tabs, panelA, panelB, below, blocks };
  }

  it("computes unscaled block boxes, marks collapsed disclosures & inactive tabs as visible=false, and toggles visibility cleanly", () => {
    const { root, discBody, below, blocks } = buildFixtureDom(2.0);
    const registry = new BlockLayoutRegistry();
    const notifications: string[] = [];
    const unsubSub = registry.subscribe((pageId) => notifications.push(pageId));

    registry.setPageVisibilityState("p1", blocks, { "b-disc": false }, { "b-tabs": "tab-a" });
    const unobserve = registry.observePage("p1", root as unknown as HTMLElement);

    expect(registry.getBlockBox("p1", "b-intro")).toEqual({
      x: 72,
      y: 64,
      width: 616,
      height: 40,
      visible: true,
    });

    // Nested offsetParent inside b-tabs accumulates offsetLeft/offsetTop up to rootEl
    expect(registry.getBlockBox("p1", "b-tab-a-child")).toEqual({
      x: 88,
      y: 224,
      width: 580,
      height: 32,
      visible: true,
    });

    // Hidden disclosure child & inactive tab child NEVER return null on a mounted page
    expect(registry.getBlockBox("p1", "b-secret")).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false,
      collapsedHostBlockId: "b-disc",
    });
    expect(registry.getBlockBox("p1", "b-tab-b-child")).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false,
      collapsedHostBlockId: "b-tabs",
    });

    // Expand disclosure and shift b-below down by +120px
    discBody.removeAttribute("data-mg-collapsed-host");
    discBody.removeAttribute("hidden");
    below.offsetTop = 410;
    registry.setPageVisibilityState("p1", blocks, { "b-disc": true }, { "b-tabs": "tab-a" });

    expect(registry.getBlockBox("p1", "b-secret")?.visible).toBe(true);
    expect(registry.getBlockBox("p1", "b-below")?.y).toBe(410);
    expect(notifications).toContain("p1");

    unsubSub();
    unobserve();
    expect(registry.getBlockBox("p1", "b-intro")).toBeNull();
  });

  it("caches word spans by (blockId, width), normalizes Range.getClientRects by camera scale, and falls back to exactText", () => {
    const { doc, root, b1, blocks } = buildFixtureDom(2.0);
    const registry = new BlockLayoutRegistry();
    registry.setPageVisibilityState("p1", blocks, { "b-disc": false }, { "b-tabs": "tab-a" });
    registry.observePage("p1", root as unknown as HTMLElement);

    const spans1 = registry.getBlockWordSpans("p1", "b-intro");
    expect(spans1.map((s) => s.text)).toEqual(["Hello", "world", "timelines"]);
    expect(spans1[0]).toMatchObject({
      blockId: "b-intro",
      charStart: 0,
      charEnd: 5,
      rect: { x: 72, y: 68, width: 40, height: 18 },
    });
    expect(spans1[1]).toMatchObject({
      blockId: "b-intro",
      charStart: 6,
      charEnd: 11,
      rect: { x: 120, y: 68, width: 40, height: 18 },
    });

    // Cached reference stays identical while block width is unchanged
    const spans2 = registry.getBlockWordSpans("p1", "b-intro");
    expect(spans2).toBe(spans1);

    // Changing block width invalidates span cache
    b1.offsetWidth = 520;
    resizeCallbacks.forEach((cb) => cb());
    const spans3 = registry.getBlockWordSpans("p1", "b-intro");
    expect(spans3).not.toBe(spans1);

    // getPageWordSpans returns sequential page-level word indices and omits hidden disclosure/tab blocks
    const pageSpans = registry.getPageWordSpans("p1");
    expect(pageSpans.map((s) => s.text)).toEqual([
      "Hello",
      "world",
      "timelines",
      "Omitted",
      "section",
      "Visible",
      "tab",
      "A",
      "AI",
      "timelines",
      "shift",
      "cleanly",
    ]);
    expect(pageSpans.map((s) => s.index)).toEqual(
      pageSpans.map((_, i) => i),
    );

    // Exact range rects (unscaled back from 2.0x viewport)
    const exactRects = registry.getTextRangeRects("p1", "b-intro", 6, 11, "world");
    expect(exactRects).toEqual([{ x: 120, y: 68, width: 40, height: 18 }]);

    // Drifted charStart/charEnd falls back cleanly via exactText
    const fallbackRects = registry.getTextRangeRects("p1", "b-intro", 99, 108, "timelines");
    expect(fallbackRects).toEqual([{ x: 168, y: 68, width: 72, height: 18 }]);

    // Hidden block returns null from getTextRangeRects
    expect(registry.getTextRangeRects("p1", "b-secret", 0, 6, "Hidden")).toBeNull();
    void doc;
  });

  it("finds innermost visible block at local point and integrates with AnchorResolver", () => {
    const { root, discBody, below, blocks } = buildFixtureDom(1.5);
    const registry = new BlockLayoutRegistry();
    registry.setPageVisibilityState("p1", blocks, { "b-disc": false }, { "b-tabs": "tab-a" });
    registry.observePage("p1", root as unknown as HTMLElement);

    // Inside b-tab-a-child (nested inside b-tabs) -> picks smaller innermost b-tab-a-child
    expect(registry.findBlockAtLocalPoint("p1", 120, 236)?.blockId).toBe("b-tab-a-child");
    // Point inside hidden block's old coords does NOT match hidden block
    expect(registry.findBlockAtLocalPoint("p1", 120, 190)?.blockId).toBe("b-tabs");

    const frame: PageFrame = {
      id: "p1",
      index: 0,
      x: 50,
      y: 100,
      width: 760,
      height: 1040,
      locked: true,
      contentKind: "block-ir",
    };
    const ctx = registry.toBlockLayoutContext(new Map([[frame.id, frame]]));

    // Collapsed child anchor suppresses stroke/highlight and falls back sticky anchor to summary host
    const hiddenAnchor = {
      kind: "text-range" as const,
      pageId: "p1",
      blockId: "b-secret",
      charStart: 0,
      charEnd: 6,
      exactText: "Hidden",
      contextBefore: "",
      contextAfter: "",
      baselineOffsetY: 0,
      commitOriginX: 88,
      commitOriginY: 200,
    };

    const pointFallback = resolvePointAnchor(hiddenAnchor, "p1", { x: 88, y: 200 }, ctx);
    expect(pointFallback).toEqual({
      visible: false,
      pageId: "p1",
      x: 72 + 616 * 0.5,
      y: 120 + 14,
      collapsedHostBlockId: "b-disc",
      isCollapsedFallback: true,
    });

    // Anchor on b-below shifts cleanly when disclosure expands
    const belowAnchor = {
      kind: "text-range" as const,
      pageId: "p1",
      blockId: "b-below",
      charStart: 0,
      charEnd: 12,
      exactText: "AI timelines",
      contextBefore: "",
      contextAfter: "",
      baselineOffsetY: 0,
      commitOriginX: 72,
      commitOriginY: 312, // 290 + 4 + 18 before expand
    };

    discBody.removeAttribute("data-mg-collapsed-host");
    below.offsetTop = 440;
    registry.setPageVisibilityState("p1", blocks, { "b-disc": true }, { "b-tabs": "tab-a" });

    const strokeRes = resolveStrokeTransform(
      {
        id: "s-1",
        space: "page",
        pageId: "p1",
        tool: "pen",
        color: "#b84430",
        size: 2,
        opacity: 1,
        points: [{ x: 72, y: 314, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }],
        anchor: belowAnchor,
        createdAt: "2026-12-25T00:00:00Z",
      },
      ctx,
    );
    expect(strokeRes).toEqual({
      visible: true,
      ox: 50,
      oy: 100,
      dx: 0,
      dy: 150, // 440 + 4 + 18 - 312 = +150
    });

    const hlRes = resolveHighlightRects(
      {
        id: "h-1",
        pageId: "p1",
        rects: [{ x: 72, y: 294, width: 96, height: 18 }],
        exactText: "AI timelines",
        contextBefore: "",
        contextAfter: "",
        source: "pen-underline",
        linkedStrokeIds: ["s-1"],
        color: "#b84430",
        anchor: belowAnchor,
        createdAt: "2026-12-25T00:00:00Z",
      },
      ctx,
    );
    expect(hlRes).toEqual({
      visible: true,
      rects: [{ x: 72, y: 444, width: 96, height: 18 }],
    });
  });

  it("uses outermost collapsed host when nested disclosures are collapsed", () => {
    const doc = new MockDocument();
    const root = new MockElement("div", doc);
    doc.rootEl = root;
    root.offsetWidth = 760;
    root.offsetHeight = 1040;
    root.setClientRect({ left: 0, top: 0, width: 760, height: 1040 });

    const outer = new MockElement("div", doc);
    outer.setAttribute("data-mg-block-id", "d-outer");
    outer.offsetParent = root;
    outer.offsetLeft = 40;
    outer.offsetTop = 40;
    outer.offsetWidth = 600;
    outer.offsetHeight = 36;

    const outerBody = new MockElement("div", doc);
    outerBody.setAttribute("data-mg-collapsed-host", "d-outer");

    const inner = new MockElement("div", doc);
    inner.setAttribute("data-mg-block-id", "d-inner");
    const innerBody = new MockElement("div", doc);
    innerBody.setAttribute("data-mg-collapsed-host", "d-inner");

    const leaf = new MockElement("div", doc);
    leaf.setAttribute("data-mg-block-id", "p-leaf");
    leaf.appendChild(new MockTextNode("Deep hidden"));

    innerBody.appendChild(leaf);
    inner.appendChild(innerBody);
    outerBody.appendChild(inner);
    outer.appendChild(outerBody);
    root.appendChild(outer);

    const registry = new BlockLayoutRegistry();
    registry.observePage("p1", root as unknown as HTMLElement);

    expect(registry.getBlockBox("p1", "p-leaf")).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false,
      collapsedHostBlockId: "d-outer",
    });
  });

  it("resets cached word spans to exact y after expanding and collapsing a disclosure (zero downward drift)", () => {
    const doc = new MockDocument();
    const root = new MockElement("div", doc);
    doc.rootEl = root;
    root.offsetWidth = 760;
    root.offsetHeight = 900;
    root.setClientRect({ left: 0, top: 0, width: 760, height: 900 });

    const disc = new MockElement("div", doc);
    disc.setAttribute("data-mg-block-id", "d-1");
    disc.offsetParent = root;
    disc.offsetLeft = 60;
    disc.offsetTop = 80;
    disc.offsetWidth = 640;
    disc.offsetHeight = 40;

    const pBelow = new MockElement("div", doc);
    pBelow.setAttribute("data-mg-block-id", "p-below");
    pBelow.offsetParent = root;
    pBelow.offsetLeft = 60;
    pBelow.offsetTop = 140;
    pBelow.offsetWidth = 640;
    pBelow.offsetHeight = 32;
    const textNode = new MockTextNode("Highlight target phrase");
    pBelow.appendChild(textNode);

    root.appendChild(disc);
    root.appendChild(pBelow);

    const registry = new BlockLayoutRegistry();
    registry.observePage("p1", root as unknown as HTMLElement);

    // 1. Initial collapsed measurement (localY = offsetTop + 4 = 144)
    const before = registry.getBlockWordSpans("p1", "p-below");
    expect(before.length).toBe(3);
    expect(before[0]!.rect.y).toBe(144);

    // 2. Expand disclosure -> p-below shifts down +240px at identical width
    disc.offsetHeight = 280;
    pBelow.offsetTop = 380;
    registry.remeasurePage("p1");
    const expanded = registry.getBlockWordSpans("p1", "p-below");
    expect(expanded[0]!.rect.y).toBe(384);

    // 3. Collapse disclosure -> p-below returns to 140px at identical width (must NOT stay stuck at 384!)
    disc.offsetHeight = 40;
    pBelow.offsetTop = 140;
    registry.remeasurePage("p1");
    const collapsed = registry.getBlockWordSpans("p1", "p-below");
    expect(collapsed[0]!.rect.y).toBe(144);
  });
});
