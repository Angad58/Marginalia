import type {
  Block,
  BlockBox,
  BlockLayoutContext,
  PageFrame,
  Rect,
} from "@marginalia/shared";
import { mergeWordRectsByLine, type TextWordSpan } from "../ink/UnderlineTextMatcher";

export interface BlockWordSpan extends TextWordSpan {
  blockId: string;
  charStart: number;
  charEnd: number;
}

interface TextSegment {
  node: Text;
  startOffset: number;
  endOffset: number;
  text: string;
}

interface PageVisibilityEntry {
  blocks: Block[];
  openDisclosures: Record<string, boolean>;
  activeTabs: Record<string, string>;
  hiddenHostByBlockId: Map<string, string>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function getOffsetRelativeToRoot(el: HTMLElement, rootEl: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cur: HTMLElement | null = el;

  while (cur && cur !== rootEl) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    const parent = cur.offsetParent as HTMLElement | null;
    if (!parent) break;
    if (parent === rootEl) break;
    if (typeof rootEl.contains === "function" && rootEl.contains(parent)) {
      cur = parent;
    } else {
      x -= rootEl.offsetLeft;
      y -= rootEl.offsetTop;
      break;
    }
  }

  return { x, y };
}

function findOutermostCollapsedHostInDom(
  el: HTMLElement,
  rootEl: HTMLElement,
): string | undefined {
  let outermost: string | undefined;
  let cur: HTMLElement | null = el.parentElement;

  while (cur && cur !== rootEl) {
    const hostId = cur.getAttribute("data-mg-collapsed-host");
    if (hostId) {
      outermost = hostId;
    }
    cur = cur.parentElement;
  }

  if (!outermost && el.hasAttribute("data-mg-collapsed-host")) {
    const selfHost = el.getAttribute("data-mg-collapsed-host");
    if (selfHost) outermost = selfHost;
  }

  return outermost;
}

function buildHiddenHostMap(
  blocks: Block[],
  openDisclosures: Record<string, boolean>,
  activeTabs: Record<string, string>,
): Map<string, string> {
  const hiddenHostByBlockId = new Map<string, string>();

  function walk(list: Block[], activeHostId?: string): void {
    for (let i = 0; i < list.length; i++) {
      const block = list[i]!;
      if (activeHostId) {
        hiddenHostByBlockId.set(block.id, activeHostId);
      }

      switch (block.type) {
        case "disclosure": {
          const isOpen = openDisclosures[block.id] ?? block.defaultOpen;
          const nextHost = activeHostId ?? (isOpen ? undefined : block.id);
          walk(block.children, nextHost);
          break;
        }
        case "tabs": {
          const activeTabId =
            activeTabs[block.id] ?? block.defaultTabId ?? block.tabs[0]?.id ?? "";
          for (const tab of block.tabs) {
            const nextHost =
              activeHostId ?? (tab.id === activeTabId ? undefined : block.id);
            walk(tab.children, nextHost);
          }
          break;
        }
        case "blockquote":
        case "callout":
          walk(block.children, activeHostId);
          break;
        case "list":
          for (const item of block.items) {
            walk(item.children, activeHostId);
          }
          break;
        case "columns":
          for (const col of block.columns) {
            walk(col, activeHostId);
          }
          break;
        case "heading":
        case "paragraph":
        case "divider":
        case "table":
        case "code":
        case "math":
        case "image":
        case "svg-figure":
        case "raw-fragment":
          break;
        default: {
          const _exhaustive: never = block;
          void _exhaustive;
        }
      }
    }
  }

  walk(blocks, undefined);
  return hiddenHostByBlockId;
}

function closestBlockElement(node: Node, stopAt: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null =
    node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
  while (cur) {
    if (cur.hasAttribute("data-mg-block-id")) return cur;
    if (cur === stopAt) break;
    cur = cur.parentElement;
  }
  return null;
}

function isIgnoredForTextExtraction(parent: HTMLElement, blockEl: HTMLElement): boolean {
  if (typeof parent.closest === "function") {
    if (parent.closest(".paper-drag-bar, style, script, noscript, [data-mg-ignore-text='true']")) {
      return true;
    }
  }
  const owningBlock = closestBlockElement(parent, blockEl);
  return owningBlock !== blockEl;
}

function collectBlockTextSegments(blockEl: HTMLElement): {
  segments: TextSegment[];
  fullText: string;
} {
  const ownerDoc = blockEl.ownerDocument;
  if (!ownerDoc || typeof ownerDoc.createTreeWalker !== "function") {
    return { segments: [], fullText: "" };
  }

  const segments: TextSegment[] = [];
  let fullText = "";
  const showText = typeof NodeFilter !== "undefined" ? NodeFilter.SHOW_TEXT : 4;
  const filterAccept = typeof NodeFilter !== "undefined" ? NodeFilter.FILTER_ACCEPT : 1;
  const filterReject = typeof NodeFilter !== "undefined" ? NodeFilter.FILTER_REJECT : 2;

  const walker = ownerDoc.createTreeWalker(blockEl, showText, {
    acceptNode(node) {
      const val = node.nodeValue;
      if (!val || val.length === 0) return filterReject;
      const parent = node.parentElement;
      if (!parent) return filterReject;
      if (isIgnoredForTextExtraction(parent, blockEl)) return filterReject;
      return filterAccept;
    },
  });

  let current: Node | null;
  while ((current = walker.nextNode())) {
    const textNode = current as Text;
    const text = textNode.nodeValue ?? "";
    if (text.length === 0) continue;
    const startOffset = fullText.length;
    fullText += text;
    segments.push({
      node: textNode,
      startOffset,
      endOffset: fullText.length,
      text,
    });
  }

  return { segments, fullText };
}

function findDomOffsetForChar(
  segments: TextSegment[],
  charIndex: number,
  isEnd: boolean,
): { node: Text; offset: number } | null {
  if (segments.length === 0) return null;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (isEnd) {
      if (charIndex <= seg.endOffset) {
        return {
          node: seg.node,
          offset: Math.max(0, Math.min(seg.text.length, charIndex - seg.startOffset)),
        };
      }
    } else if (charIndex < seg.endOffset) {
      return {
        node: seg.node,
        offset: Math.max(0, Math.min(seg.text.length, charIndex - seg.startOffset)),
      };
    }
  }

  const last = segments[segments.length - 1]!;
  return { node: last.node, offset: last.text.length };
}

function measureRangeRectsRelativeToRoot(
  range: Range,
  rootEl: HTMLElement,
): Rect[] {
  const rootRect = rootEl.getBoundingClientRect();
  const scale =
    rootEl.offsetWidth > 0 ? rootRect.width / rootEl.offsetWidth : 1;
  const safeScale = scale > 0.01 ? scale : 1;

  const rawRects =
    typeof range.getClientRects === "function"
      ? Array.from(range.getClientRects())
      : [];

  if (rawRects.length === 0 && typeof range.getBoundingClientRect === "function") {
    const fallback = range.getBoundingClientRect();
    if (fallback.width > 0.5 && fallback.height > 0.5) {
      rawRects.push(fallback);
    }
  }

  const rects: Rect[] = [];
  for (let i = 0; i < rawRects.length; i++) {
    const r = rawRects[i]!;
    if (r.width <= 0.5 || r.height <= 0.5) continue;
    rects.push({
      x: (r.left - rootRect.left) / safeScale,
      y: (r.top - rootRect.top) / safeScale,
      width: r.width / safeScale,
      height: r.height / safeScale,
    });
  }

  return rects;
}

function mergeLineRects(rects: Rect[]): Rect[] {
  if (rects.length <= 1) return rects;
  const spans: TextWordSpan[] = rects.map((rect, index) => ({
    text: "",
    rect,
    index,
  }));
  return mergeWordRectsByLine(spans);
}

function resolveRangeIndices(
  fullText: string,
  charStart: number,
  charEnd: number,
  exactText: string,
): { start: number; end: number } | null {
  if (fullText.length === 0) return null;

  if (charStart >= 0 && charEnd > charStart && charEnd <= fullText.length) {
    const slice = fullText.slice(charStart, charEnd);
    if (
      !exactText ||
      slice === exactText ||
      normalizeWhitespace(slice) === normalizeWhitespace(exactText)
    ) {
      return { start: charStart, end: charEnd };
    }
  }

  const trimmed = exactText.trim();
  if (!trimmed) return null;

  // Exact substring fallback (pick closest occurrence to charStart)
  let bestStart = -1;
  let bestEnd = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  let searchFrom = 0;

  while (searchFrom <= fullText.length) {
    const idx = fullText.indexOf(trimmed, searchFrom);
    if (idx === -1) break;
    const dist = Math.abs(idx - charStart);
    if (dist < bestDist) {
      bestDist = dist;
      bestStart = idx;
      bestEnd = idx + trimmed.length;
    }
    searchFrom = idx + 1;
  }

  if (bestStart !== -1) {
    return { start: bestStart, end: bestEnd };
  }

  // Whitespace-insensitive token match fallback across inline tag boundaries
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length > 0) {
    const pattern = new RegExp(tokens.map(escapeRegExp).join("\\s*"), "g");
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(fullText)) !== null) {
      const dist = Math.abs(match.index - charStart);
      if (dist < bestDist) {
        bestDist = dist;
        bestStart = match.index;
        bestEnd = match.index + match[0].length;
      }
      if (match[0].length === 0) {
        pattern.lastIndex += 1;
      }
    }
  }

  if (bestStart !== -1) {
    return { start: bestStart, end: bestEnd };
  }

  return null;
}

export class BlockLayoutRegistry {
  private pageRoots = new Map<string, HTMLElement>();
  private pageBoxes = new Map<string, Map<string, BlockBox>>();
  private blockElements = new Map<string, Map<string, HTMLElement>>();
  private blockOrderByPage = new Map<string, string[]>();
  /** Block-local word spans cached by (width, height); materialized with live (box.x, box.y) so dropdown expand/collapse NEVER drifts */
  private spanCache = new Map<
    string,
    {
      width: number;
      height: number;
      localSpans: BlockWordSpan[];
      lastX: number;
      lastY: number;
      materialized: BlockWordSpan[];
    }
  >();
  private pageVisibility = new Map<string, PageVisibilityEntry>();
  private observers = new Map<
    string,
    { ro: ResizeObserver | null; mo: MutationObserver | null; observedEls: Set<Element> }
  >();
  private listeners = new Set<(pageId: string) => void>();

  setPageVisibilityState(
    pageId: string,
    blocks: Block[],
    openDisclosures: Record<string, boolean>,
    activeTabs: Record<string, string>,
  ): void {
    const hiddenHostByBlockId = buildHiddenHostMap(blocks, openDisclosures, activeTabs);
    this.pageVisibility.set(pageId, {
      blocks,
      openDisclosures: { ...openDisclosures },
      activeTabs: { ...activeTabs },
      hiddenHostByBlockId,
    });
    if (this.pageRoots.has(pageId)) {
      this.measurePage(pageId, true);
    }
  }

  observePage(pageId: string, rootEl: HTMLElement): () => void {
    this.cleanupPageObservers(pageId);
    this.pageRoots.set(pageId, rootEl);

    const observedEls = new Set<Element>();
    const syncObservedElements = (ro: ResizeObserver | null) => {
      if (!ro) return;
      const targets = new Set<Element>([rootEl]);
      rootEl.querySelectorAll<HTMLElement>("[data-mg-block-id]").forEach((el) => {
        targets.add(el);
      });

      for (const existing of Array.from(observedEls)) {
        if (!targets.has(existing)) {
          ro.unobserve(existing);
          observedEls.delete(existing);
        }
      }
      for (const next of targets) {
        if (!observedEls.has(next)) {
          ro.observe(next);
          observedEls.add(next);
        }
      }
    };

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            this.measurePage(pageId, true);
          })
        : null;

    syncObservedElements(ro);

    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            syncObservedElements(ro);
            this.measurePage(pageId, true);
          })
        : null;

    if (mo) {
      mo.observe(rootEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-mg-block-id", "data-mg-collapsed-host", "hidden"],
      });
    }

    this.observers.set(pageId, { ro, mo, observedEls });
    this.measurePage(pageId, false);

    return () => {
      this.cleanupPageObservers(pageId);
      if (this.pageRoots.get(pageId) === rootEl) {
        this.pageRoots.delete(pageId);
        this.pageBoxes.delete(pageId);
        this.blockElements.delete(pageId);
        this.blockOrderByPage.delete(pageId);
        this.pageVisibility.delete(pageId);
        this.clearPageSpanCache(pageId);
      }
    };
  }

  remeasurePage(pageId: string): void {
    const observerEntry = this.observers.get(pageId);
    const rootEl = this.pageRoots.get(pageId);
    if (observerEntry?.ro && rootEl) {
      const targets = new Set<Element>([rootEl]);
      rootEl.querySelectorAll<HTMLElement>("[data-mg-block-id]").forEach((el) => {
        targets.add(el);
      });
      for (const existing of Array.from(observerEntry.observedEls)) {
        if (!targets.has(existing)) {
          observerEntry.ro.unobserve(existing);
          observerEntry.observedEls.delete(existing);
        }
      }
      for (const next of targets) {
        if (!observerEntry.observedEls.has(next)) {
          observerEntry.ro.observe(next);
          observerEntry.observedEls.add(next);
        }
      }
    }
    this.measurePage(pageId, true);
  }

  private cleanupPageObservers(pageId: string): void {
    const entry = this.observers.get(pageId);
    if (!entry) return;
    entry.ro?.disconnect();
    entry.mo?.disconnect();
    this.observers.delete(pageId);
  }

  private clearPageSpanCache(pageId: string): void {
    const prefix = `${pageId}:`;
    for (const key of Array.from(this.spanCache.keys())) {
      if (key.startsWith(prefix)) {
        this.spanCache.delete(key);
      }
    }
  }

  private measurePage(pageId: string, notify: boolean): void {
    const rootEl = this.pageRoots.get(pageId);
    if (!rootEl) return;

    const prevBoxes = this.pageBoxes.get(pageId);
    const nextBoxes = new Map<string, BlockBox>();
    const nextElements = new Map<string, HTMLElement>();
    const nextOrder: string[] = [];
    const visEntry = this.pageVisibility.get(pageId);

    const blockEls = rootEl.querySelectorAll<HTMLElement>("[data-mg-block-id]");
    blockEls.forEach((el) => {
      const blockId = el.getAttribute("data-mg-block-id");
      if (!blockId) return;

      nextElements.set(blockId, el);
      nextOrder.push(blockId);

      const domCollapsedHost = findOutermostCollapsedHostInDom(el, rootEl);
      const treeCollapsedHost = visEntry?.hiddenHostByBlockId.get(blockId);
      const collapsedHostBlockId = domCollapsedHost ?? treeCollapsedHost;

      if (collapsedHostBlockId) {
        nextBoxes.set(blockId, {
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          visible: false,
          collapsedHostBlockId,
        });
        this.spanCache.delete(`${pageId}:${blockId}`);
        return;
      }

      const pos = getOffsetRelativeToRoot(el, rootEl);
      const width = el.offsetWidth;
      const height = el.offsetHeight;

      const box: BlockBox = {
        x: pos.x,
        y: pos.y,
        width,
        height,
        visible: true,
      };
      nextBoxes.set(blockId, box);

      const spanKey = `${pageId}:${blockId}`;
      const cached = this.spanCache.get(spanKey);
      if (
        cached &&
        (Math.abs(cached.width - width) >= 0.5 || Math.abs(cached.height - height) >= 0.5)
      ) {
        this.spanCache.delete(spanKey);
      }
    });

    // Ensure any block declared hidden by openDisclosures/activeTabs on this mounted page
    // deterministically resolves to { visible: false, collapsedHostBlockId } even before DOM mount.
    if (visEntry) {
      for (const [blockId, hostId] of visEntry.hiddenHostByBlockId) {
        if (!nextBoxes.has(blockId)) {
          nextBoxes.set(blockId, {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            visible: false,
            collapsedHostBlockId: hostId,
          });
        }
      }
    }

    this.pageBoxes.set(pageId, nextBoxes);
    this.blockElements.set(pageId, nextElements);
    this.blockOrderByPage.set(pageId, nextOrder);

    if (notify && this.boxesChanged(prevBoxes, nextBoxes)) {
      this.emit(pageId);
    }
  }

  private boxesChanged(
    prev: Map<string, BlockBox> | undefined,
    next: Map<string, BlockBox>,
  ): boolean {
    if (!prev) return next.size > 0;
    if (prev.size !== next.size) return true;
    for (const [id, box] of next) {
      const old = prev.get(id);
      if (!old) return true;
      if (
        old.visible !== box.visible ||
        old.collapsedHostBlockId !== box.collapsedHostBlockId ||
        Math.abs(old.x - box.x) >= 0.5 ||
        Math.abs(old.y - box.y) >= 0.5 ||
        Math.abs(old.width - box.width) >= 0.5 ||
        Math.abs(old.height - box.height) >= 0.5
      ) {
        return true;
      }
    }
    return false;
  }

  getBlockBox(pageId: string, blockId: string): BlockBox | null {
    const boxes = this.pageBoxes.get(pageId);
    const found = boxes?.get(blockId);
    if (found) return found;

    // Fallback to mounted page visibility state if block hasn't been measured yet
    const visEntry = this.pageVisibility.get(pageId);
    if (visEntry) {
      const collapsedHostBlockId = visEntry.hiddenHostByBlockId.get(blockId);
      if (collapsedHostBlockId) {
        return {
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          visible: false,
          collapsedHostBlockId,
        };
      }
    }
    return null;
  }

  getAllBlockBoxes(pageId: string): Map<string, BlockBox> {
    return new Map(this.pageBoxes.get(pageId) ?? []);
  }

  getBlockWordSpans(pageId: string, blockId: string): BlockWordSpan[] {
    const box = this.getBlockBox(pageId, blockId);
    if (!box || !box.visible) return [];

    const cacheKey = `${pageId}:${blockId}`;
    const cached = this.spanCache.get(cacheKey);
    if (
      cached &&
      Math.abs(cached.width - box.width) < 0.5 &&
      Math.abs(cached.height - box.height) < 0.5
    ) {
      if (
        Math.abs(cached.lastX - box.x) < 0.5 &&
        Math.abs(cached.lastY - box.y) < 0.5
      ) {
        return cached.materialized;
      }
      const rematerialized = cached.localSpans.map((s) => ({
        ...s,
        rect: {
          x: s.rect.x + box.x,
          y: s.rect.y + box.y,
          width: s.rect.width,
          height: s.rect.height,
        },
      }));
      cached.lastX = box.x;
      cached.lastY = box.y;
      cached.materialized = rematerialized;
      return rematerialized;
    }

    const rootEl = this.pageRoots.get(pageId);
    const blockEl = this.blockElements.get(pageId)?.get(blockId);
    if (!rootEl || !blockEl) return [];

    const ownerDoc = blockEl.ownerDocument;
    if (!ownerDoc || typeof ownerDoc.createRange !== "function") return [];

    const { segments } = collectBlockTextSegments(blockEl);
    if (segments.length === 0) {
      const empty: BlockWordSpan[] = [];
      this.spanCache.set(cacheKey, {
        width: box.width,
        height: box.height,
        localSpans: empty,
        lastX: box.x,
        lastY: box.y,
        materialized: empty,
      });
      return empty;
    }

    const range = ownerDoc.createRange();
    const localSpans: BlockWordSpan[] = [];
    const pageSpans: BlockWordSpan[] = [];
    let localIndex = 0;

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      const regex = /\S+/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(seg.text)) !== null) {
        const wordStartInNode = match.index;
        const wordEndInNode = match.index + match[0].length;
        range.setStart(seg.node, wordStartInNode);
        range.setEnd(seg.node, wordEndInNode);
        const rects = measureRangeRectsRelativeToRoot(range, rootEl);
        for (let r = 0; r < rects.length; r++) {
          const pageRect = rects[r]!;
          const idx = localIndex++;
          localSpans.push({
            blockId,
            charStart: seg.startOffset + wordStartInNode,
            charEnd: seg.startOffset + wordEndInNode,
            text: match[0],
            rect: {
              x: pageRect.x - box.x,
              y: pageRect.y - box.y,
              width: pageRect.width,
              height: pageRect.height,
            },
            index: idx,
          });
          pageSpans.push({
            blockId,
            charStart: seg.startOffset + wordStartInNode,
            charEnd: seg.startOffset + wordEndInNode,
            text: match[0],
            rect: pageRect,
            index: idx,
          });
        }
      }
    }

    this.spanCache.set(cacheKey, {
      width: box.width,
      height: box.height,
      localSpans,
      lastX: box.x,
      lastY: box.y,
      materialized: pageSpans,
    });
    return pageSpans;
  }

  getPageWordSpans(pageId: string): BlockWordSpan[] {
    const order = this.blockOrderByPage.get(pageId);
    if (!order || order.length === 0) return [];

    const allSpans: BlockWordSpan[] = [];
    let pageWordIndex = 0;

    for (let i = 0; i < order.length; i++) {
      const blockId = order[i]!;
      const blockSpans = this.getBlockWordSpans(pageId, blockId);
      for (let j = 0; j < blockSpans.length; j++) {
        const s = blockSpans[j]!;
        allSpans.push({
          ...s,
          index: pageWordIndex++,
        });
      }
    }

    return allSpans;
  }

  findBlockAtLocalPoint(
    pageId: string,
    lx: number,
    ly: number,
  ): { blockId: string; box: BlockBox } | null {
    const boxes = this.pageBoxes.get(pageId);
    if (!boxes) return null;

    let best: { blockId: string; box: BlockBox; area: number } | null = null;
    for (const [blockId, box] of boxes) {
      if (!box.visible) continue;
      if (
        lx >= box.x &&
        lx <= box.x + box.width &&
        ly >= box.y &&
        ly <= box.y + box.height
      ) {
        const area = box.width * box.height;
        if (!best || area <= best.area) {
          best = { blockId, box, area };
        }
      }
    }

    return best ? { blockId: best.blockId, box: best.box } : null;
  }

  getTextRangeRects(
    pageId: string,
    blockId: string,
    charStart: number,
    charEnd: number,
    exactText: string,
  ): Rect[] | null {
    const box = this.getBlockBox(pageId, blockId);
    if (box && !box.visible) return null;

    const rootEl = this.pageRoots.get(pageId);
    const blockEl = this.blockElements.get(pageId)?.get(blockId);
    if (!rootEl || !blockEl) return null;

    const ownerDoc = blockEl.ownerDocument;
    if (!ownerDoc || typeof ownerDoc.createRange !== "function") return null;

    const { segments, fullText } = collectBlockTextSegments(blockEl);
    if (segments.length === 0) return null;

    const resolved = resolveRangeIndices(fullText, charStart, charEnd, exactText);
    if (!resolved) return null;

    const startPos = findDomOffsetForChar(segments, resolved.start, false);
    const endPos = findDomOffsetForChar(segments, resolved.end, true);
    if (!startPos || !endPos) return null;

    const range = ownerDoc.createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);

    const rawRects = measureRangeRectsRelativeToRoot(range, rootEl);
    if (rawRects.length === 0) return null;

    return mergeLineRects(rawRects);
  }

  toBlockLayoutContext(framesById: Map<string, PageFrame>): BlockLayoutContext {
    return {
      framesById,
      getBlockBox: (pageId, blockId) => this.getBlockBox(pageId, blockId),
      getTextRangeRects: (pageId, blockId, charStart, charEnd, exactText) =>
        this.getTextRangeRects(pageId, blockId, charStart, charEnd, exactText),
    };
  }

  subscribe(listener: (pageId: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(pageId: string): void {
    for (const listener of this.listeners) {
      listener(pageId);
    }
  }
}
