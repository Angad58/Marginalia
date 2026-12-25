import DOMPurify from "dompurify";
import type {
  Block,
  BlockAsset,
  BlockOutlineItem,
  HeadingLevel,
  InlineMark,
  InlineNode,
  ListItem,
  MarginaliaBlockDocument,
  TabItem,
} from "@marginalia/shared";
import {
  ALREADY_OPEN_OR_ACTION_RE,
  CONSERVATIVE_CLUTTER_SELECTORS,
  DISCLOSURE_TEXT_RE,
  FLOATING_POPOVER_SELECTOR,
  absolutizeUrl,
  extractVisibleTitle,
  findActiveVisibleArticleRoot,
  isLiveElementVisible,
} from "./capture";

// Keep [role="tablist"] extractable inside the article (unlike capture.ts's strip selector).
const IR_NAV_CHROME_SELECTOR =
  "nav, aside, header[role='banner'], footer[role='contentinfo'], [role='navigation'], [role='complementary'], [role='menubar'], [role='toolbar'], [role='tree'], [data-mg-overlay]";

const OMITTED_END_FOOTER_RE = /^—?\s*End of omitted text\s*—?$/i;

const INLINE_TAGS = new Set([
  "A",
  "ABBR",
  "B",
  "BDI",
  "BDO",
  "BR",
  "CITE",
  "CODE",
  "DATA",
  "DEL",
  "DFN",
  "EM",
  "FONT",
  "I",
  "INS",
  "KBD",
  "LABEL",
  "MARK",
  "Q",
  "S",
  "SAMP",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "TIME",
  "U",
  "VAR",
  "WBR",
]);

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ");
}

function hasUsableLayout(doc: Document, win: Window): boolean {
  const proseSamples = Array.from(doc.querySelectorAll("p, h1, h2, h3, h4, article, main"));
  for (let i = 0; i < Math.min(proseSamples.length, 6); i++) {
    const sr = proseSamples[i]!.getBoundingClientRect();
    if (sr.width > 0 || sr.height > 0) return true;
  }
  void win;
  return false;
}

function isStyleOrLayoutVisible(
  el: Element,
  win: Window,
  useLayout: boolean,
  ignoreZeroRect = false,
): boolean {
  if (el.hasAttribute("hidden")) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  if (el instanceof HTMLElement || el instanceof SVGElement) {
    const cls = typeof el.className === "string" ? el.className : el.getAttribute("class") || "";
    if (/\b(?:sr-only|visually-hidden)\b/.test(cls)) return false;
    const style = win.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      (style.opacity !== "" && Number(style.opacity) === 0)
    ) {
      return false;
    }
    if (useLayout && !ignoreZeroRect) {
      return isLiveElementVisible(el, win);
    }
  }
  return true;
}

function isAudioOrDialogControl(el: Element): boolean {
  if (el.getAttribute("aria-haspopup") === "dialog") return true;
  if (el.closest("[aria-haspopup='dialog']")) return true;
  if (el.matches("[data-immersion-header-entry], [data-immersion-dock], [data-testid='mark-complete-controls']")) {
    return true;
  }
  if (el.matches("[data-attr='feedback-open']")) return true;
  if (el.tagName === "P" && el.querySelector("[data-attr='feedback-open']") && (el.textContent || "").length < 140) {
    return true;
  }
  if (el.matches(".excerpt-source-bar")) return true;
  return false;
}

function isOmittedEndFooterButton(el: Element): boolean {
  if (el.tagName !== "BUTTON" && el.tagName !== "SPAN") return false;
  const txt = (el.textContent || "").trim();
  return OMITTED_END_FOOTER_RE.test(txt);
}

function isClutterNode(el: Element): boolean {
  for (const sel of CONSERVATIVE_CLUTTER_SELECTORS) {
    try {
      if (el.matches(sel)) return true;
    } catch {
      // ignore invalid selector
    }
  }
  return false;
}

function shouldIgnoreElement(
  el: Element,
  win: Window,
  useLayout: boolean,
  insideCollapsedPanel = false,
  ignoreZeroRect = false,
): boolean {
  const tag = el.tagName;
  if (
    tag === "SCRIPT" ||
    tag === "STYLE" ||
    tag === "NOSCRIPT" ||
    tag === "TEMPLATE" ||
    tag === "LINK" ||
    tag === "META"
  ) {
    return true;
  }
  if (isAudioOrDialogControl(el)) return true;
  if (isOmittedEndFooterButton(el)) return true;
  if (el.matches(FLOATING_POPOVER_SELECTOR)) return true;
  if (isClutterNode(el)) return true;

  // Never drop the root or a container that holds substantial non-link prose unless it's explicitly nav/aside chrome
  if (el.matches(IR_NAV_CHROME_SELECTOR)) {
    const pCount = el.querySelectorAll("p").length;
    if (pCount >= 4) {
      const total = (el.textContent || "").trim().length;
      let linkLen = 0;
      for (const a of Array.from(el.querySelectorAll("a"))) {
        linkLen += (a.textContent || "").trim().length;
      }
      if (total - linkLen >= 500 && tag !== "NAV" && tag !== "ASIDE") {
        return false;
      }
    }
    return true;
  }

  // Allow explicitly collapsed disclosure/tab panels to be walked by their specialized extractors;
  // inside a collapsed panel (or for activeRoot itself), skip bounding-rect 0x0 checks.
  if (!isStyleOrLayoutVisible(el, win, useLayout, insideCollapsedPanel || ignoreZeroRect)) {
    return true;
  }
  return false;
}

/**
 * Selects the active reading container while preferring Lens Academy's outer lesson scope
 * (`[data-lens-anchor-scope="true"]`, `module-content-fade`, or parent of sibling `<article class="excerpt-body">`)
 * so tightest-section refinement never isolates just one excerpt out of a multi-excerpt lesson.
 */
export function findActiveBlockRoot(doc: Document, win: Window): HTMLElement {
  const body = doc.body ?? doc.documentElement;
  const useLayout = hasUsableLayout(doc, win);

  // 1. Prefer Lens Academy outer lesson scope when visible
  const lensScope = doc.querySelector<HTMLElement>("[data-lens-anchor-scope='true']");
  if (lensScope && !lensScope.closest(IR_NAV_CHROME_SELECTOR) && isStyleOrLayoutVisible(lensScope, win, useLayout)) {
    return lensScope;
  }

  const moduleFade = doc.querySelector<HTMLElement>(
    "main > div.viewer-balanced-content > div[data-testid='module-content-fade']",
  );
  if (moduleFade && !moduleFade.closest(IR_NAV_CHROME_SELECTOR) && isStyleOrLayoutVisible(moduleFade, win, useLayout)) {
    return moduleFade;
  }

  // 2. Fallback to capture.ts's geometry-aware selector when layout is available
  let root: HTMLElement = useLayout ? findActiveVisibleArticleRoot(doc, win) : body;

  if (!useLayout) {
    // Without layout (e.g. unit test DOM), pick semantic <main> or <article> when unambiguous
    const main = doc.querySelector<HTMLElement>("main, [role='main']");
    if (main && !main.closest(IR_NAV_CHROME_SELECTOR) && isStyleOrLayoutVisible(main, win, false)) {
      root = main;
    } else {
      const visibleArticles = Array.from(doc.querySelectorAll<HTMLElement>("article")).filter(
        (a) => !a.closest(IR_NAV_CHROME_SELECTOR) && isStyleOrLayoutVisible(a, win, false),
      );
      if (visibleArticles.length === 1) {
        root = visibleArticles[0]!;
      } else if (visibleArticles.length > 1) {
        // Find lowest common ancestor of visible sibling <article>s inside body
        let lca: HTMLElement | null = visibleArticles[0]!.parentElement;
        while (lca && lca !== body) {
          if (visibleArticles.every((a) => lca!.contains(a))) {
            root = lca;
            break;
          }
          lca = lca.parentElement;
        }
      }
    }
  }

  // 3. If tightest-section refinement picked a single `<article class="excerpt-body">`,
  // promote to the outer wrapper containing all sibling `<article class="excerpt-body">` elements.
  if (root.matches("article.excerpt-body") || root.closest("article.excerpt-body")) {
    let curr: HTMLElement | null = root.parentElement;
    while (curr && curr !== body && curr !== doc.documentElement) {
      if (curr.matches("[data-lens-anchor-scope='true']") || curr.matches("[data-testid='module-content-fade']")) {
        return curr;
      }
      const excerptCount = curr.querySelectorAll("article.excerpt-body").length;
      if (excerptCount > 1 && !curr.querySelector(IR_NAV_CHROME_SELECTOR)) {
        root = curr;
      }
      if (curr.tagName === "MAIN") break;
      curr = curr.parentElement;
    }
  }

  return root;
}

function guessMimeType(url: string): string {
  const lower = url.toLowerCase();
  if (lower.startsWith("data:")) {
    const m = /^data:([^;,]+)/i.exec(url);
    return m?.[1] || "image/png";
  }
  if (/\.png(\?|#|$)/.test(lower)) return "image/png";
  if (/\.jpe?g(\?|#|$)/.test(lower)) return "image/jpeg";
  if (/\.webp(\?|#|$)/.test(lower)) return "image/webp";
  if (/\.gif(\?|#|$)/.test(lower)) return "image/gif";
  if (/\.svg(\?|#|$)/.test(lower)) return "image/svg+xml";
  if (/\.avif(\?|#|$)/.test(lower)) return "image/avif";
  return "image/png";
}

function extractImageUrl(img: HTMLImageElement, baseHref: string): string | null {
  const raw =
    img.getAttribute("src") ||
    img.getAttribute("data-src") ||
    img.getAttribute("data-original") ||
    (() => {
      const srcset = img.getAttribute("srcset");
      if (!srcset) return null;
      const first = srcset.split(",")[0]?.trim().split(/\s+/)[0];
      return first || null;
    })();
  if (!raw || !raw.trim()) return null;
  if (raw.trim().startsWith("data:")) return raw.trim();
  return absolutizeUrl(raw.trim(), baseHref);
}

function getPositiveDimension(val: number | string | null | undefined): number | undefined {
  if (val == null) return undefined;
  const n = typeof val === "number" ? val : parseFloat(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

interface ExtractorCtx {
  doc: Document;
  win: Window;
  activeRoot: HTMLElement;
  baseHref: string;
  useLayout: boolean;
  insideCollapsedPanel: boolean;
  blockCounter: number;
  assetCounter: number;
  assets: Record<string, BlockAsset>;
  assetIdByUrl: Map<string, string>;
  outline: BlockOutlineItem[];
  footnotes: Record<string, Block[]>;
  footnoteKeys: Set<string>;
  anchorIndex: Map<string, string>;
  consumedElements: Set<Element>;
}

function nextBlockId(ctx: ExtractorCtx): string {
  ctx.blockCounter += 1;
  return `blk-${ctx.blockCounter}`;
}

function registerAnchorsForElement(
  ctx: ExtractorCtx,
  el: Element,
  blockId: string,
  includeDescendants = false,
): void {
  const id = el.getAttribute("id");
  if (id && id.trim()) {
    ctx.anchorIndex.set(id.trim(), blockId);
  }
  const lensAnchor = el.getAttribute("data-lens-block-anchor");
  if (lensAnchor && lensAnchor.trim()) {
    ctx.anchorIndex.set(lensAnchor.trim(), blockId);
  }
  if (includeDescendants) {
    for (const desc of Array.from(el.querySelectorAll("[id], [data-lens-block-anchor]"))) {
      const dId = desc.getAttribute("id");
      if (dId && dId.trim() && !ctx.anchorIndex.has(dId.trim())) {
        ctx.anchorIndex.set(dId.trim(), blockId);
      }
      const dLens = desc.getAttribute("data-lens-block-anchor");
      if (dLens && dLens.trim() && !ctx.anchorIndex.has(dLens.trim())) {
        ctx.anchorIndex.set(dLens.trim(), blockId);
      }
    }
  }
}

function registerAsset(ctx: ExtractorCtx, img: HTMLImageElement): BlockAsset | null {
  const url = extractImageUrl(img, ctx.baseHref);
  if (!url) return null;

  const wAttr = getPositiveDimension(img.getAttribute("width")) ?? getPositiveDimension(img.naturalWidth);
  const hAttr = getPositiveDimension(img.getAttribute("height")) ?? getPositiveDimension(img.naturalHeight);
  // Skip 1x1 tracking pixels
  if (wAttr === 1 && hAttr === 1) return null;

  const existingId = ctx.assetIdByUrl.get(url);
  if (existingId && ctx.assets[existingId]) {
    return ctx.assets[existingId]!;
  }

  ctx.assetCounter += 1;
  const id = `asset-${ctx.assetCounter}`;
  const asset: BlockAsset = {
    id,
    mimeType: guessMimeType(url),
    ...(url.startsWith("data:") ? { dataUrl: url } : {}),
    originalUrl: url,
    ...(wAttr ? { width: wAttr } : {}),
    ...(hAttr ? { height: hAttr } : {}),
  };
  ctx.assets[id] = asset;
  ctx.assetIdByUrl.set(url, id);
  return asset;
}

function isMathElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === "math" || tag === "mjx-container") return true;
  if (el.classList.contains("katex") || el.classList.contains("katex-display") || el.classList.contains("MathJax")) {
    return true;
  }
  return false;
}

function isDisplayMathElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (el.classList.contains("katex-display") || el.classList.contains("math-display")) return true;
  if (tag === "mjx-container" && el.getAttribute("display") === "true") return true;
  if (tag === "math" && el.getAttribute("display") === "block") return true;
  return false;
}

function extractMathData(el: Element): { tex?: string; mathml?: string; fallbackText: string } {
  const texAnnotation = el.querySelector("annotation[encoding='application/x-tex'], annotation[encoding='TeX']");
  const rawTex =
    texAnnotation?.textContent?.trim() ||
    el.getAttribute("data-tex")?.trim() ||
    el.getAttribute("alttext")?.trim() ||
    undefined;

  const mathEl = el.tagName.toLowerCase() === "math" ? el : el.querySelector("math");
  const mathml = mathEl
    ? DOMPurify.sanitize(mathEl.outerHTML, { USE_PROFILES: { mathMl: true } })
    : undefined;

  const katexHtml = el.querySelector(".katex-html");
  const visibleText = normalizeText((katexHtml?.textContent ?? el.textContent ?? "")).trim();
  const fallbackText = rawTex || visibleText || "math";
  return {
    ...(rawTex ? { tex: rawTex } : {}),
    ...(mathml ? { mathml } : {}),
    fallbackText,
  };
}

function normalizeFootnoteId(raw: string): string {
  return raw.replace(/^#/, "").trim();
}

function isFootnoteHref(rawHref: string, a: Element, ctx: ExtractorCtx): string | null {
  if (!rawHref) return null;
  const isNoteRefAttr =
    a.getAttribute("role") === "doc-noteref" ||
    a.classList.contains("footnote-ref") ||
    a.classList.contains("footnote-anchor") ||
    a.hasAttribute("data-footnote-id") ||
    a.closest("sup.reference, sup[id^='cite_ref']") !== null;

  let hashSlug = "";
  if (rawHref.startsWith("#")) {
    hashSlug = rawHref.slice(1);
  } else {
    try {
      const parsed = new URL(rawHref, ctx.baseHref);
      const loc = new URL(ctx.baseHref);
      if (parsed.origin === loc.origin && parsed.pathname === loc.pathname && parsed.hash) {
        hashSlug = parsed.hash.slice(1);
      }
    } catch {
      // ignore
    }
  }

  if (!hashSlug) return null;
  const norm = normalizeFootnoteId(hashSlug);
  if (ctx.footnoteKeys.has(norm)) return norm;

  // Common patterns: fn1, fn-1, fn:1, footnote-1, cite_note-1
  if (
    isNoteRefAttr ||
    /^(?:fn[-:_]?\d+|footnote[-:_]?\d+|cite_note[-:_]?\w+|user-content-fn[-:_]?\w+)$/i.test(norm)
  ) {
    if (ctx.footnoteKeys.has(norm)) return norm;
    // Try stripping "footnote-" or matching suffix digit
    const stripped = norm.replace(/^footnote-/, "fn-");
    if (ctx.footnoteKeys.has(stripped)) return stripped;
    return norm;
  }
  return null;
}

function mergeTextNodes(nodes: InlineNode[]): InlineNode[] {
  const out: InlineNode[] = [];
  for (const node of nodes) {
    if (node.type === "text") {
      if (node.text.length === 0) continue;
      const prev = out[out.length - 1];
      const prevMarks = (prev?.type === "text" ? prev.marks ?? [] : []).join(",");
      const curMarks = (node.marks ?? []).join(",");
      if (prev && prev.type === "text" && prevMarks === curMarks) {
        prev.text += node.text;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

function trimInlinesWhitespace(nodes: InlineNode[]): InlineNode[] {
  const merged = mergeTextNodes(nodes);
  if (merged.length > 0 && merged[0]!.type === "text") {
    merged[0] = { ...merged[0]!, text: merged[0]!.text.replace(/^\s+/, "") };
  }
  if (merged.length > 0 && merged[merged.length - 1]!.type === "text") {
    const last = merged[merged.length - 1]!;
    if (last.type === "text") {
      merged[merged.length - 1] = { ...last, text: last.text.replace(/\s+$/, "") };
    }
  }
  return merged.filter((n) => !(n.type === "text" && n.text.length === 0));
}

function addMark(marks: InlineMark[], mark: InlineMark): InlineMark[] {
  return marks.includes(mark) ? marks : [...marks, mark];
}

function isAllowedHrefScheme(
  rawHref: string,
  baseHref: string,
): { allowed: boolean; absHref?: string } {
  const trimmed = rawHref.trim();
  if (!trimmed) return { allowed: false };
  // Strip ASCII whitespace/control characters browsers ignore when parsing URI schemes (e.g. "java\tscript:")
  const compact = trimmed.replace(/[\u0000-\u0020\u007f]+/g, "");
  if (!compact) return { allowed: false };

  if (/^anchor:block:/i.test(compact) || compact.startsWith("#")) {
    return { allowed: true };
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(compact);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme !== "http" && scheme !== "https" && scheme !== "mailto") {
      return { allowed: false };
    }
    return {
      allowed: true,
      absHref: scheme === "mailto" ? trimmed : absolutizeUrl(trimmed, baseHref),
    };
  }

  const abs = absolutizeUrl(trimmed, baseHref);
  const absScheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(abs.trim())?.[1]?.toLowerCase();
  if (absScheme && absScheme !== "http" && absScheme !== "https") {
    return { allowed: false };
  }
  return { allowed: true, absHref: abs };
}

function parseInlineNode(
  child: Node,
  ctx: ExtractorCtx,
  marks: InlineMark[] = [],
): InlineNode[] {
  if (child.nodeType === 3 /* TEXT_NODE */) {
    const raw = child.textContent ?? "";
    const norm = normalizeText(raw);
    return norm
      ? [
          {
            type: "text",
            text: norm,
            ...(marks.length > 0 ? { marks } : {}),
          },
        ]
      : [];
  }

  if (child.nodeType !== 1 /* ELEMENT_NODE */) return [];
  const el = child as Element;
  const tag = el.tagName;

  if (tag === "BR") {
    return [{ type: "text", text: "\n", ...(marks.length > 0 ? { marks } : {}) }];
  }

  if (shouldIgnoreElement(el, ctx.win, ctx.useLayout, ctx.insideCollapsedPanel)) {
    return [];
  }

  if (isMathElement(el)) {
    const m = extractMathData(el);
    return [
      {
        type: "inline-math",
        ...(m.tex ? { tex: m.tex } : {}),
        ...(m.mathml ? { mathml: m.mathml } : {}),
        fallbackText: m.fallbackText,
      },
    ];
  }

  if (tag === "IMG") {
    const asset = registerAsset(ctx, el as HTMLImageElement);
    if (!asset) return [];
    return [
      {
        type: "inline-image",
        assetId: asset.id,
        alt: (el.getAttribute("alt") || "").trim(),
        ...(asset.width ? { width: asset.width } : {}),
        ...(asset.height ? { height: asset.height } : {}),
      },
    ];
  }

  if (tag === "SVG") {
    // Inline icon SVGs inside text: skip decorative SVGs unless they have explicit alt/aria-label
    const label = el.getAttribute("aria-label");
    if (label && el.getAttribute("aria-hidden") !== "true") {
      return [{ type: "text", text: label.trim(), ...(marks.length > 0 ? { marks } : {}) }];
    }
    return [];
  }

  if (tag === "A") {
    const rawHref = (el.getAttribute("href") || "").trim();
    const fnId = isFootnoteHref(rawHref, el, ctx);
    if (fnId) {
      const label = normalizeText(el.textContent || "").trim() || fnId;
      return [
        {
          type: "footnote-ref",
          footnoteId: fnId,
          label,
        },
      ];
    }

    const linkChildren = trimInlinesWhitespace(parseInlineChildren(el, ctx, marks));
    if (linkChildren.length === 0) return [];

    const schemeCheck = isAllowedHrefScheme(rawHref, ctx.baseHref);
    if (!schemeCheck.allowed) {
      // Reject unsafe/non-web schemes (javascript:, data:, vbscript:, file:, etc.) by unwrapping inline children
      return linkChildren;
    }

    if (/^anchor:block:/i.test(rawHref)) {
      const slug = rawHref.replace(/^anchor:block:/i, "").trim();
      return [
        {
          type: "link",
          href: `anchor:block:${slug}`,
          targetKind: "internal",
          ...(ctx.anchorIndex.get(slug) ? { targetBlockId: ctx.anchorIndex.get(slug) } : {}),
          children: linkChildren,
        },
      ];
    }

    if (rawHref.startsWith("#")) {
      const slug = rawHref.slice(1).trim();
      return [
        {
          type: "link",
          href: rawHref,
          targetKind: "internal",
          ...(ctx.anchorIndex.get(slug) ? { targetBlockId: ctx.anchorIndex.get(slug) } : {}),
          children: linkChildren,
        },
      ];
    }

    // Check same-document hash link
    let isSamePageHash = false;
    let samePageSlug = "";
    try {
      const parsed = new URL(rawHref, ctx.baseHref);
      const loc = new URL(ctx.baseHref);
      if (parsed.origin === loc.origin && parsed.pathname === loc.pathname && parsed.hash) {
        isSamePageHash = true;
        samePageSlug = parsed.hash.slice(1).trim();
      }
    } catch {
      // ignore
    }

    if (isSamePageHash && samePageSlug) {
      return [
        {
          type: "link",
          href: `#${samePageSlug}`,
          targetKind: "internal",
          ...(ctx.anchorIndex.get(samePageSlug) ? { targetBlockId: ctx.anchorIndex.get(samePageSlug) } : {}),
          children: linkChildren,
        },
      ];
    }

    const absHref = schemeCheck.absHref ?? absolutizeUrl(rawHref, ctx.baseHref);
    return [
      {
        type: "link",
        href: absHref,
        targetKind: /^(?:https?|mailto):/i.test(absHref) ? "external" : "internal",
        children: linkChildren,
      },
    ];
  }

  // Badge elements
  const cls = typeof el.className === "string" ? el.className : "";
  if (tag === "SPAN" && /\bbadge\b|\bpill\b/i.test(cls) && !el.querySelector("a, img")) {
    const badgeText = normalizeText(el.textContent || "").trim();
    if (badgeText && badgeText.length <= 40) {
      const tone = /accent|primary|info/i.test(cls)
        ? "accent"
        : /muted|secondary|gray/i.test(cls)
          ? "muted"
          : "neutral";
      return [{ type: "badge", text: badgeText, tone }];
    }
  }

  let nextMarks = marks;
  if (tag === "STRONG" || tag === "B") nextMarks = addMark(nextMarks, "bold");
  else if (tag === "EM" || tag === "I" || tag === "CITE") nextMarks = addMark(nextMarks, "italic");
  else if (tag === "U" || tag === "INS") nextMarks = addMark(nextMarks, "underline");
  else if (tag === "S" || tag === "DEL") nextMarks = addMark(nextMarks, "strike");
  else if (tag === "CODE" || tag === "SAMP") nextMarks = addMark(nextMarks, "code");
  else if (tag === "SUP") nextMarks = addMark(nextMarks, "sup");
  else if (tag === "SUB") nextMarks = addMark(nextMarks, "sub");
  else if (tag === "MARK") nextMarks = addMark(nextMarks, "highlight");
  else if (tag === "KBD") nextMarks = addMark(nextMarks, "kbd");
  else if (tag === "SMALL" && /small-?caps/i.test(cls)) nextMarks = addMark(nextMarks, "smallcaps");

  return parseInlineChildren(el, ctx, nextMarks);
}

function parseInlineChildren(
  parent: Node,
  ctx: ExtractorCtx,
  marks: InlineMark[] = [],
): InlineNode[] {
  const out: InlineNode[] = [];
  for (const child of Array.from(parent.childNodes)) {
    out.push(...parseInlineNode(child, ctx, marks));
  }
  return mergeTextNodes(out);
}

function getSvgDimensions(svg: SVGSVGElement, useLayout: boolean): { width: number; height: number } {
  if (useLayout) {
    const r = svg.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return { width: r.width, height: r.height };
    }
  }
  const wAttr = parseFloat(svg.getAttribute("width") || "");
  const hAttr = parseFloat(svg.getAttribute("height") || "");
  if (Number.isFinite(wAttr) && Number.isFinite(hAttr) && wAttr > 0 && hAttr > 0) {
    return { width: wAttr, height: hAttr };
  }
  const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && Number.isFinite(vb[2]) && Number.isFinite(vb[3]) && vb[2]! > 0 && vb[3]! > 0) {
    return { width: vb[2]!, height: vb[3]! };
  }
  return { width: 0, height: 0 };
}

function isSubstantialSvgFigure(el: Element, useLayout: boolean): boolean {
  if (el.tagName.toLowerCase() !== "svg") return false;
  if (el.closest("button, a, [role='button'], [aria-haspopup]")) return false;
  const cls = el.getAttribute("class") || "";
  if (/\blucide\b/.test(cls)) return false;
  const { width, height } = getSvgDimensions(el as SVGSVGElement, useLayout);
  return width >= 48 && height >= 48;
}

function inlineSvgCssVariables(liveSvg: SVGSVGElement, win: Window): string {
  const clone = liveSvg.cloneNode(true) as SVGSVGElement;
  const liveNodes = [liveSvg, ...Array.from(liveSvg.querySelectorAll("*"))];
  const cloneNodes = [clone, ...Array.from(clone.querySelectorAll("*"))];

  for (let i = 0; i < liveNodes.length && i < cloneNodes.length; i++) {
    const live = liveNodes[i]!;
    const target = cloneNodes[i]!;
    const computed = win.getComputedStyle(live);
    const hasStyle = target instanceof SVGElement || target instanceof HTMLElement;

    for (const prop of ["color", "fill", "stroke", "stop-color", "flood-color"] as const) {
      const attrVal = target.getAttribute(prop);
      const inlineVal = hasStyle ? target.style.getPropertyValue(prop) : "";
      const hasAttrVar = Boolean(attrVal && attrVal.includes("var("));
      const hasInlineVar = Boolean(inlineVal && inlineVal.includes("var("));
      if (hasAttrVar || hasInlineVar) {
        const resolvedRaw = computed.getPropertyValue(prop).trim();
        const resolved = resolvedRaw && !resolvedRaw.includes("var(") ? resolvedRaw : "";
        if (resolved) {
          target.setAttribute(prop, resolved);
          if (hasStyle && hasInlineVar) {
            target.style.setProperty(prop, resolved);
          }
        } else if (prop === "color" || prop === "stroke") {
          target.setAttribute(prop, "currentColor");
          if (hasStyle && hasInlineVar) {
            target.style.setProperty(prop, "currentColor");
          }
        } else if (hasStyle && hasInlineVar) {
          target.style.removeProperty(prop);
        }
      }
    }
  }

  return DOMPurify.sanitize(clone.outerHTML, {
    USE_PROFILES: { svg: true, svgFilters: true },
  });
}

function isTweetOrEmbedCard(el: Element): boolean {
  const cls = typeof el.className === "string" ? el.className : "";
  if (el.tagName === "IFRAME") return true;
  if (el.hasAttribute("data-tweet-id") || el.hasAttribute("data-embed-card")) return true;
  if (/\b(?:twitter-tweet|tweet-card|embed-card|social-embed)\b/i.test(cls)) return true;
  return false;
}

function buildRawFragmentBlock(el: Element, ctx: ExtractorCtx): Block {
  const id = nextBlockId(ctx);
  registerAnchorsForElement(ctx, el, id);

  let html = "";
  let fallbackText = "";
  let intrinsicHeight: number | undefined;

  if (el.tagName === "IFRAME") {
    const rawSrc = el.getAttribute("src") || "";
    const check = isAllowedHrefScheme(rawSrc, ctx.baseHref);
    const safeSrc =
      check.allowed && check.absHref && /^https?:/i.test(check.absHref) ? check.absHref : "";
    const title = (el.getAttribute("title") || safeSrc || "Embedded widget").trim();
    const h = getPositiveDimension(el.getAttribute("height")) ?? (ctx.useLayout ? getPositiveDimension(el.getBoundingClientRect().height) : undefined);
    intrinsicHeight = h;
    fallbackText = title;
    const inner = safeSrc
      ? `<div class="mg-embed-link"><a href="${safeSrc.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">${title.replace(/</g, "&lt;")}</a></div>`
      : `<div class="mg-embed-link"><span>${title.replace(/</g, "&lt;")}</span></div>`;
    html = DOMPurify.sanitize(inner, { USE_PROFILES: { html: true } });
  } else {
    const cloned = el.cloneNode(true) as Element;
    for (const s of Array.from(cloned.querySelectorAll("script, noscript, style"))) {
      s.remove();
    }
    html = DOMPurify.sanitize(cloned.outerHTML, {
      USE_PROFILES: { html: true, svg: true },
    });
    fallbackText = normalizeText(el.textContent || "").trim() || "Embedded card";
    if (ctx.useLayout) {
      intrinsicHeight = getPositiveDimension(el.getBoundingClientRect().height);
    }
  }

  return {
    id,
    type: "raw-fragment",
    html,
    fallbackText,
    ...(intrinsicHeight ? { intrinsicHeight } : {}),
  };
}

function inferCalloutTone(el: Element): "note" | "tip" | "warning" | "quote" | "info" {
  const attr = [
    el.className,
    el.getAttribute("data-callout") || "",
    el.getAttribute("data-admonition") || "",
    el.getAttribute("aria-label") || "",
  ]
    .join(" ")
    .toLowerCase();
  if (/\b(?:warn|warning|caution|danger|alert-warning)\b/.test(attr)) return "warning";
  if (/\b(?:tip|hint|success)\b/.test(attr)) return "tip";
  if (/\b(?:quote)\b/.test(attr)) return "quote";
  if (/\b(?:info)\b/.test(attr)) return "info";
  return "note";
}

function isCalloutElement(el: Element): boolean {
  if (el.getAttribute("role") === "note" || el.getAttribute("role") === "alert") return true;
  if (el.hasAttribute("data-callout") || el.hasAttribute("data-admonition")) return true;
  const cls = typeof el.className === "string" ? el.className : "";
  if (/\b(?:callout|admonition|markdown-alert|note-box|info-box|warning-box)\b/i.test(cls)) {
    return true;
  }
  return false;
}

function findLensDisclosureParts(
  el: Element,
): { trigger: HTMLElement; panel: HTMLElement; defaultOpen: boolean; variant: "omission" | "accordion" | "solution" } | null {
  // Lens Academy `[data-lens-collapsible="true"]`
  if (el.hasAttribute("data-lens-collapsible")) {
    const trigger = el.querySelector<HTMLElement>("button[aria-expanded], [role='button']");
    const panel = el.querySelector<HTMLElement>("[data-collapsible]");
    if (trigger && panel) {
      const triggerText = normalizeText(trigger.textContent || "").trim();
      const defaultOpen =
        panel.getAttribute("data-collapsible") === "open" ||
        trigger.getAttribute("aria-expanded") === "true";
      const variant = /\[\s*(?:\.\.\.|…)\s*\]|omitted/i.test(triggerText)
        ? "omission"
        : /solution|answer|proof|hint/i.test(triggerText)
          ? "solution"
          : "accordion";
      return { trigger, panel, defaultOpen, variant };
    }
  }

  // Generic 2-child wrapper: [trigger, panel] where trigger is disclosure button
  if (el.tagName === "DIV" || el.tagName === "SECTION") {
    const children = Array.from(el.children).filter(
      (c) => !isOmittedEndFooterButton(c) && !isAudioOrDialogControl(c),
    );
    if (children.length === 2) {
      const first = children[0]!;
      const second = children[1]!;
      const btn =
        first.tagName === "BUTTON" || first.getAttribute("role") === "button" || first.hasAttribute("aria-expanded")
          ? (first as HTMLElement)
          : first.children.length === 1 &&
              (first.firstElementChild?.tagName === "BUTTON" ||
                first.firstElementChild?.hasAttribute("aria-expanded") ||
                first.firstElementChild?.getAttribute("role") === "button")
            ? (first.firstElementChild as HTMLElement)
            : null;
      if (btn && !isAudioOrDialogControl(btn) && !isOmittedEndFooterButton(btn)) {
        const text = normalizeText(btn.textContent || "").trim();
        const hasDisclosureAttrs =
          btn.hasAttribute("aria-expanded") ||
          btn.hasAttribute("data-state") ||
          second.hasAttribute("data-collapsible") ||
          second.hasAttribute("data-state");
        const isTextDisclosure = text.length > 0 && text.length <= 120 && DISCLOSURE_TEXT_RE.test(text);
        if ((hasDisclosureAttrs || isTextDisclosure) && !ALREADY_OPEN_OR_ACTION_RE.test(text)) {
          const isClosed =
            btn.getAttribute("aria-expanded") === "false" ||
            btn.getAttribute("data-state") === "closed" ||
            second.getAttribute("data-collapsible") === "closed" ||
            second.getAttribute("data-state") === "closed" ||
            (second instanceof HTMLElement && second.style.display === "none") ||
            second.hasAttribute("hidden");
          const variant = /\[\s*(?:\.\.\.|…)\s*\]|omitted/i.test(text)
            ? "omission"
            : /solution|answer|proof|hint/i.test(text)
              ? "solution"
              : "accordion";
          return {
            trigger: btn,
            panel: second as HTMLElement,
            defaultOpen: !isClosed,
            variant,
          };
        }
      }
    }
  }

  return null;
}

function findTabsContainer(el: Element): { tablist: Element; panels: Element[] } | null {
  if (el.getAttribute("role") === "tablist") {
    // Standalone tablist whose panels are siblings in parent
    const parent = el.parentElement;
    if (!parent) return null;
    const panels = Array.from(parent.children).filter((c) => c.getAttribute("role") === "tabpanel");
    if (panels.length > 0) return { tablist: el, panels };
    return null;
  }

  if (el.tagName !== "DIV" && el.tagName !== "SECTION") return null;
  const directChildren = Array.from(el.children);
  const directTablist = directChildren.find(
    (c) => c.getAttribute("role") === "tablist" || c.querySelector(":scope > [role='tablist']"),
  );
  if (!directTablist) return null;
  const tablist =
    directTablist.getAttribute("role") === "tablist"
      ? directTablist
      : directTablist.querySelector(":scope > [role='tablist']")!;
  // Ensure this element is the tightest tabs root (not an outer wrapper containing lots of other article paragraphs)
  const tabs = Array.from(tablist.querySelectorAll("[role='tab']"));
  if (tabs.length === 0) return null;

  const panels: Element[] = [];
  for (const tab of tabs) {
    const ctrl = tab.getAttribute("aria-controls");
    if (ctrl) {
      const p = el.ownerDocument.getElementById(ctrl);
      if (p && el.contains(p)) panels.push(p);
    }
  }
  if (panels.length === 0) {
    for (const child of Array.from(el.querySelectorAll("[role='tabpanel']"))) {
      if (child.closest("[role='tablist']") === null) {
        panels.push(child);
      }
    }
  }
  // Only claim this wrapper as a `tabs` block if direct non-tab/non-panel prose siblings are absent
  const nonTabNonPanelChildren = directChildren.filter(
    (c) =>
      c !== directTablist &&
      c.getAttribute("role") !== "tabpanel" &&
      !panels.includes(c) &&
      !panels.some((p) => c.contains(p)),
  );
  if (nonTabNonPanelChildren.length > 1) return null;

  return panels.length > 0 ? { tablist, panels } : null;
}

function isColumnsContainer(el: Element, ctx: ExtractorCtx): boolean {
  if (el.tagName !== "DIV" && el.tagName !== "SECTION") return false;
  const cls = typeof el.className === "string" ? el.className : "";
  const explicitColumns = el.hasAttribute("data-columns") || /\b(?:wp-block-columns|mg-columns|columns-2|columns-3)\b/.test(cls);

  const children = Array.from(el.children).filter(
    (c) => !shouldIgnoreElement(c, ctx.win, ctx.useLayout, ctx.insideCollapsedPanel),
  );
  if (children.length < 2 || children.length > 3) return false;

  if (!explicitColumns) {
    const style = ctx.win.getComputedStyle(el);
    const isGrid = style.display === "grid" || style.display === "inline-grid";
    const isRowFlex =
      (style.display === "flex" || style.display === "inline-flex") &&
      (style.flexDirection === "row" || style.flexDirection === "");
    if (!isGrid && !isRowFlex) return false;

    if (ctx.useLayout) {
      // Confirm children sit side-by-side horizontally
      const rects = children.map((c) => c.getBoundingClientRect());
      if (rects.some((r) => r.width < 120 || r.height < 24)) return false;
      const distinctLefts = rects.every((r, idx) => idx === 0 || r.left >= rects[idx - 1]!.left + 60);
      if (!distinctLefts) return false;
    } else if (isGrid) {
      const cols = style.gridTemplateColumns.trim().split(/\s+/).filter(Boolean);
      if (cols.length < 2 || cols.length > 3) return false;
    } else {
      return false;
    }
  }

  // Must actually hold prose/media inside columns (not a tiny button toolbar or heading decorator)
  const hasProseInEach = children.every((c) => (c.textContent || "").trim().length >= 15);
  return hasProseInEach;
}

function extractTableBlock(table: HTMLTableElement, ctx: ExtractorCtx): Block | null {
  if (table.getAttribute("role") === "presentation" || table.getAttribute("role") === "none") {
    return null;
  }

  const id = nextBlockId(ctx);
  registerAnchorsForElement(ctx, table, id);

  const captionText = normalizeText(table.querySelector("caption")?.textContent || "").trim() || undefined;
  const headers: InlineNode[][][] = [];
  const rows: InlineNode[][][] = [];

  const theadRows = Array.from(table.querySelectorAll(":scope > thead > tr"));
  const allRows = Array.from(table.querySelectorAll("tr")).filter((tr) => tr.closest("table") === table);

  const headerRowSet = new Set<Element>(theadRows);
  if (theadRows.length === 0 && allRows.length > 0) {
    const first = allRows[0]!;
    const cells = Array.from(first.children).filter((c) => c.tagName === "TH" || c.tagName === "TD");
    if (cells.length > 0 && cells.every((c) => c.tagName === "TH")) {
      headerRowSet.add(first);
    }
  }

  const parseRow = (tr: Element): InlineNode[][] => {
    const cells = Array.from(tr.children).filter((c) => c.tagName === "TH" || c.tagName === "TD");
    return cells.map((cell) => trimInlinesWhitespace(parseInlineChildren(cell, ctx)));
  };

  for (const tr of allRows) {
    const parsed = parseRow(tr);
    if (parsed.length === 0) continue;
    if (headerRowSet.has(tr)) {
      headers.push(parsed);
    } else {
      rows.push(parsed);
    }
  }

  if (headers.length === 0 && rows.length === 0) return null;

  return {
    id,
    type: "table",
    ...(captionText ? { caption: captionText } : {}),
    headers,
    rows,
  };
}

function extractListBlock(listEl: HTMLOListElement | HTMLUListElement, ctx: ExtractorCtx): Block {
  const id = nextBlockId(ctx);
  registerAnchorsForElement(ctx, listEl, id);

  const ordered = listEl.tagName === "OL";
  const startRaw = ordered ? parseInt(listEl.getAttribute("start") || "", 10) : NaN;
  const start = Number.isFinite(startRaw) ? startRaw : undefined;

  const items: ListItem[] = [];
  let liIndex = 0;

  for (const li of Array.from(listEl.children)) {
    if (li.tagName !== "LI") continue;
    if (shouldIgnoreElement(li, ctx.win, ctx.useLayout, ctx.insideCollapsedPanel)) continue;
    liIndex += 1;
    const itemId = `${id}-li-${liIndex}`;

    let checked: boolean | undefined;
    const checkbox = li.querySelector<HTMLInputElement>("input[type='checkbox']");
    if (checkbox && checkbox.closest("li") === li) {
      checked = Boolean(checkbox.checked);
    }

    // Separate leading inline content from nested block elements (sublists, blockquotes, code, etc.)
    const hasBlockChildren = Array.from(li.children).some((c) => !INLINE_TAGS.has(c.tagName) && c.tagName !== "INPUT");
    let itemInlines: InlineNode[] | undefined;
    const itemChildren: Block[] = [];

    if (!hasBlockChildren) {
      const inlines = trimInlinesWhitespace(parseInlineChildren(li, ctx));
      if (inlines.length > 0) itemInlines = inlines;
    } else {
      // Collect inline nodes before first block, or flatten first <p> as inlines and rest as children
      const leadingNodes: Node[] = [];
      let consumedFirstP = false;
      for (const child of Array.from(li.childNodes)) {
        if (child.nodeType === 3) {
          leadingNodes.push(child);
        } else if (child.nodeType === 1) {
          const cel = child as Element;
          if (cel.tagName === "INPUT") continue;
          if (INLINE_TAGS.has(cel.tagName) || isMathElement(cel)) {
            leadingNodes.push(cel);
          } else if (!consumedFirstP && cel.tagName === "P" && leadingNodes.every((n) => (n.textContent || "").trim() === "")) {
            consumedFirstP = true;
            itemInlines = trimInlinesWhitespace(parseInlineChildren(cel, ctx));
          } else {
            itemChildren.push(...extractBlocksFromElement(cel, ctx));
          }
        }
      }
      if (!itemInlines && leadingNodes.length > 0) {
        const parsed = leadingNodes.flatMap((n) => parseInlineNode(n, ctx, []));
        const trimmed = trimInlinesWhitespace(parsed);
        if (trimmed.length > 0) itemInlines = trimmed;
      }
    }

    if ((itemInlines && itemInlines.length > 0) || itemChildren.length > 0) {
      items.push({
        id: itemId,
        ...(checked !== undefined ? { checked } : {}),
        ...(itemInlines ? { inlines: itemInlines } : {}),
        children: itemChildren,
      });
    }
  }

  return {
    id,
    type: "list",
    ordered,
    ...(start !== undefined ? { start } : {}),
    items,
  };
}

function extractImageBlockFromFigureOrImg(
  el: Element,
  img: HTMLImageElement,
  ctx: ExtractorCtx,
): Block | null {
  const asset = registerAsset(ctx, img);
  if (!asset) return null;

  const id = nextBlockId(ctx);
  registerAnchorsForElement(ctx, el, id);
  if (el !== img) registerAnchorsForElement(ctx, img, id);

  const figcaption = el.tagName === "FIGURE" ? el.querySelector("figcaption") : null;
  const caption = figcaption ? normalizeText(figcaption.textContent || "").trim() || undefined : undefined;
  const alt = (img.getAttribute("alt") || "").trim();

  return {
    id,
    type: "image",
    assetId: asset.id,
    alt,
    ...(caption ? { caption } : {}),
    ...(asset.width ? { naturalWidth: asset.width } : {}),
    ...(asset.height ? { naturalHeight: asset.height } : {}),
  };
}

function extractBlocksFromContainerChildren(container: Element, ctx: ExtractorCtx): Block[] {
  const blocks: Block[] = [];
  let inlineBuffer: Node[] = [];

  const flushInlineBuffer = () => {
    if (inlineBuffer.length === 0) return;
    const parsed = inlineBuffer.flatMap((n) => parseInlineNode(n, ctx, []));
    inlineBuffer = [];
    const trimmed = trimInlinesWhitespace(parsed);
    if (trimmed.length > 0) {
      blocks.push({
        id: nextBlockId(ctx),
        type: "paragraph",
        inlines: trimmed,
      });
    }
  };

  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === 3) {
      if ((child.textContent || "").trim().length > 0 || inlineBuffer.length > 0) {
        inlineBuffer.push(child);
      }
      continue;
    }
    if (child.nodeType !== 1) continue;
    const cel = child as Element;
    if (ctx.consumedElements.has(cel)) continue;
    if (shouldIgnoreElement(cel, ctx.win, ctx.useLayout, ctx.insideCollapsedPanel)) continue;

    if (
      !isDisplayMathElement(cel) &&
      (INLINE_TAGS.has(cel.tagName) || isMathElement(cel)) &&
      !cel.querySelector("p, div, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, table")
    ) {
      inlineBuffer.push(cel);
      continue;
    }

    flushInlineBuffer();
    blocks.push(...extractBlocksFromElement(cel, ctx));
  }

  flushInlineBuffer();
  return blocks;
}

const SEMANTIC_DISCLOSURE_PANEL_TAGS = new Set([
  "UL",
  "OL",
  "BLOCKQUOTE",
  "PRE",
  "TABLE",
  "FIGURE",
  "DETAILS",
]);

function extractBlocksFromElement(
  el: Element,
  ctx: ExtractorCtx,
  skipSelfVisibility = false,
): Block[] {
  if (ctx.consumedElements.has(el)) return [];

  // Allow explicitly closed disclosure panels to be extracted by findLensDisclosureParts/details,
  // and do not reject activeRoot solely for having a 0x0 bounding rect.
  if (
    !skipSelfVisibility &&
    shouldIgnoreElement(
      el,
      ctx.win,
      ctx.useLayout,
      ctx.insideCollapsedPanel,
      el === ctx.activeRoot,
    )
  ) {
    return [];
  }

  const tag = el.tagName;

  // 1. Heading
  if (/^H[1-6]$/.test(tag) || el.getAttribute("role") === "heading") {
    const rawLevel = /^H([1-6])$/.test(tag)
      ? parseInt(tag.slice(1), 10)
      : parseInt(el.getAttribute("aria-level") || "2", 10);
    const level = Math.min(6, Math.max(1, Number.isFinite(rawLevel) ? rawLevel : 2)) as HeadingLevel;
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id, true);

    const inlines = trimInlinesWhitespace(parseInlineChildren(el, ctx));
    const plain = normalizeText(el.textContent || "").trim();
    if (inlines.length === 0 && !plain) return [];

    const anchorSlug =
      el.getAttribute("data-lens-block-anchor")?.trim() ||
      el.getAttribute("id")?.trim() ||
      undefined;

    if (plain) {
      ctx.outline.push({
        id: `out-${ctx.outline.length + 1}`,
        label: plain,
        level,
        targetBlockId: id,
      });
    }

    return [
      {
        id,
        type: "heading",
        level,
        inlines,
        ...(anchorSlug ? { anchorSlug } : {}),
      },
    ];
  }

  // 2. Divider
  if (tag === "HR") {
    return [{ id: nextBlockId(ctx), type: "divider" }];
  }

  // 3. Display Math
  if (isDisplayMathElement(el) || (isMathElement(el) && el.parentElement?.tagName !== "P")) {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id, true);
    const m = extractMathData(el);
    return [
      {
        id,
        type: "math",
        ...(m.tex ? { tex: m.tex } : {}),
        ...(m.mathml ? { mathml: m.mathml } : {}),
        fallbackText: m.fallbackText,
      },
    ];
  }

  // 4. SVG Figure
  if (isSubstantialSvgFigure(el, ctx.useLayout)) {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id, true);
    const svgEl = el as SVGSVGElement;
    const viewBox = svgEl.getAttribute("viewBox") || undefined;
    const svgMarkup = inlineSvgCssVariables(svgEl, ctx.win);
    const fallbackText =
      svgEl.getAttribute("aria-label")?.trim() ||
      svgEl.querySelector("title")?.textContent?.trim() ||
      normalizeText(svgEl.textContent || "").trim() ||
      "SVG diagram";
    return [
      {
        id,
        type: "svg-figure",
        svgMarkup,
        ...(viewBox ? { viewBox } : {}),
        fallbackText,
      },
    ];
  }

  // 5. Figure (image, svg-figure, code, blockquote)
  if (tag === "FIGURE") {
    const caption = normalizeText(el.querySelector("figcaption")?.textContent || "").trim() || undefined;
    const svgChild = Array.from(el.querySelectorAll("svg")).find((s) => isSubstantialSvgFigure(s, ctx.useLayout));
    if (svgChild) {
      const id = nextBlockId(ctx);
      registerAnchorsForElement(ctx, el, id);
      const viewBox = svgChild.getAttribute("viewBox") || undefined;
      const svgMarkup = inlineSvgCssVariables(svgChild, ctx.win);
      const fallbackText =
        caption ||
        svgChild.getAttribute("aria-label")?.trim() ||
        svgChild.querySelector("title")?.textContent?.trim() ||
        "SVG figure";
      return [
        {
          id,
          type: "svg-figure",
          svgMarkup,
          ...(viewBox ? { viewBox } : {}),
          ...(caption ? { caption } : {}),
          fallbackText,
        },
      ];
    }

    const preChild = el.querySelector("pre");
    if (preChild) {
      const codeBlocks = extractBlocksFromElement(preChild, ctx);
      if (codeBlocks[0]?.type === "code" && caption) {
        codeBlocks[0].caption = caption;
      }
      return codeBlocks;
    }

    const img = el.querySelector("img");
    if (img) {
      const imgBlk = extractImageBlockFromFigureOrImg(el, img, ctx);
      return imgBlk ? [imgBlk] : [];
    }
  }

  // 6. Standalone IMG
  if (tag === "IMG") {
    const imgBlk = extractImageBlockFromFigureOrImg(el, el as HTMLImageElement, ctx);
    return imgBlk ? [imgBlk] : [];
  }

  // 7. Code block (<pre>)
  if (tag === "PRE") {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id, true);
    const codeEl = el.querySelector("code");
    const code = (codeEl?.textContent ?? el.textContent ?? "").replace(/\r\n/g, "\n");
    if (!code.trim()) return [];
    const cls = `${el.className || ""} ${codeEl?.className || ""}`;
    const langMatch = /\b(?:language-|lang-)([a-z0-9_+-]+)/i.exec(cls);
    const language =
      langMatch?.[1] ||
      el.getAttribute("data-language") ||
      el.getAttribute("data-lang") ||
      undefined;
    return [
      {
        id,
        type: "code",
        ...(language ? { language } : {}),
        code,
      },
    ];
  }

  // 8. Complex embedded widgets / tweet cards / iframes -> raw-fragment
  if (isTweetOrEmbedCard(el)) {
    return [buildRawFragmentBlock(el, ctx)];
  }

  // 9. Native <details> disclosure
  if (tag === "DETAILS") {
    const det = el as HTMLDetailsElement;
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, det, id);
    const summaryEl = det.querySelector(":scope > summary");
    const summary = summaryEl
      ? trimInlinesWhitespace(parseInlineChildren(summaryEl, ctx))
      : [{ type: "text" as const, text: "Details" }];
    if (summaryEl) ctx.consumedElements.add(summaryEl);

    const prevInside = ctx.insideCollapsedPanel;
    if (!det.open) ctx.insideCollapsedPanel = true;
    let children: Block[] = [];
    try {
      children = extractBlocksFromContainerChildren(det, ctx);
    } finally {
      ctx.insideCollapsedPanel = prevInside;
    }
    return [
      {
        id,
        type: "disclosure",
        variant: "details",
        summary: summary.length > 0 ? summary : [{ type: "text", text: "Details" }],
        defaultOpen: Boolean(det.open),
        children,
      },
    ];
  }

  // 10. Custom / Lens Academy / ARIA / Radix disclosure
  const disc = findLensDisclosureParts(el);
  if (disc) {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id);
    const summary = trimInlinesWhitespace(parseInlineChildren(disc.trigger, ctx));
    // Extract panel children EVEN IF panel is currently hidden/collapsed (`data-collapsible="closed"` / `grid-rows-[0fr]` / `display:none`)
    const prevInside = ctx.insideCollapsedPanel;
    if (!disc.defaultOpen) ctx.insideCollapsedPanel = true;
    let children: Block[] = [];
    try {
      children = SEMANTIC_DISCLOSURE_PANEL_TAGS.has(disc.panel.tagName)
        ? extractBlocksFromElement(disc.panel, ctx, true)
        : extractBlocksFromContainerChildren(disc.panel, ctx);
    } finally {
      ctx.insideCollapsedPanel = prevInside;
    }
    return [
      {
        id,
        type: "disclosure",
        variant: disc.variant,
        summary: summary.length > 0 ? summary : [{ type: "text", text: "[...]" }],
        defaultOpen: disc.defaultOpen,
        children,
      },
    ];
  }

  // 11. ARIA Tabs
  const tabsMatch = findTabsContainer(el);
  if (tabsMatch) {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id);
    const tabEls = Array.from(tabsMatch.tablist.querySelectorAll("[role='tab']"));
    const tabItems: TabItem[] = [];
    let defaultTabId = "";

    for (let i = 0; i < tabEls.length; i++) {
      const tab = tabEls[i]!;
      const tabId = tab.getAttribute("id") || tab.getAttribute("data-value") || `${id}-tab-${i + 1}`;
      const label = normalizeText(tab.textContent || "").trim() || `Tab ${i + 1}`;
      if (tab.getAttribute("aria-selected") === "true" || tab.getAttribute("data-state") === "active") {
        defaultTabId = tabId;
      }

      const ctrl = tab.getAttribute("aria-controls");
      let panel: Element | undefined = ctrl ? el.ownerDocument.getElementById(ctrl) ?? undefined : undefined;
      if (!panel) {
        panel = tabsMatch.panels[i];
      }
      const prevInside = ctx.insideCollapsedPanel;
      ctx.insideCollapsedPanel = true;
      let children: Block[] = [];
      try {
        children = panel ? extractBlocksFromContainerChildren(panel, ctx) : [];
      } finally {
        ctx.insideCollapsedPanel = prevInside;
      }
      if (panel) ctx.consumedElements.add(panel);

      tabItems.push({
        id: tabId,
        label,
        children,
      });
    }

    if (tabItems.length > 0) {
      return [
        {
          id,
          type: "tabs",
          defaultTabId: defaultTabId || tabItems[0]!.id,
          tabs: tabItems,
        },
      ];
    }
  }

  // 12. Callout
  if (isCalloutElement(el)) {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id);
    const titleEl = el.querySelector(":scope > .callout-title, :scope > .admonition-title, :scope > .markdown-alert-title");
    const title = titleEl ? normalizeText(titleEl.textContent || "").trim() || undefined : undefined;
    if (titleEl) ctx.consumedElements.add(titleEl);
    const children = extractBlocksFromContainerChildren(el, ctx);
    if (children.length === 0 && !title) return [];
    return [
      {
        id,
        type: "callout",
        tone: inferCalloutTone(el),
        ...(title ? { title } : {}),
        children,
      },
    ];
  }

  // 13. Blockquote
  if (tag === "BLOCKQUOTE") {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id);
    const citeEl = el.querySelector(":scope > cite, :scope > footer, :scope > figcaption");
    const citation = citeEl ? normalizeText(citeEl.textContent || "").trim() || undefined : undefined;
    if (citeEl) ctx.consumedElements.add(citeEl);
    const children = extractBlocksFromContainerChildren(el, ctx);
    if (children.length === 0 && !citation) return [];
    return [
      {
        id,
        type: "blockquote",
        children,
        ...(citation ? { citation } : {}),
      },
    ];
  }

  // 14. List
  if (tag === "UL" || tag === "OL") {
    const listBlk = extractListBlock(el as HTMLOListElement | HTMLUListElement, ctx);
    if (listBlk.type === "list" && listBlk.items.length === 0) return [];
    return [listBlk];
  }

  // 15. Table
  if (tag === "TABLE") {
    const tbl = extractTableBlock(el as HTMLTableElement, ctx);
    return tbl ? [tbl] : [];
  }

  // 16. Paragraph
  if (tag === "P") {
    // Standalone image or display math inside <p>
    const nonWhitespaceNodes = Array.from(el.childNodes).filter(
      (n) =>
        !(n.nodeType === 3 && (n.textContent || "").trim() === "") &&
        !(n.nodeType === 1 && shouldIgnoreElement(n as Element, ctx.win, ctx.useLayout, ctx.insideCollapsedPanel)),
    );
    if (nonWhitespaceNodes.length === 1 && nonWhitespaceNodes[0]!.nodeType === 1) {
      const sole = nonWhitespaceNodes[0] as Element;
      if (sole.tagName === "IMG") {
        const imgBlk = extractImageBlockFromFigureOrImg(el, sole as HTMLImageElement, ctx);
        return imgBlk ? [imgBlk] : [];
      }
      if (sole.tagName === "A" && sole.children.length === 1 && sole.firstElementChild?.tagName === "IMG" && (sole.textContent || "").trim() === "") {
        const imgBlk = extractImageBlockFromFigureOrImg(el, sole.firstElementChild as HTMLImageElement, ctx);
        return imgBlk ? [imgBlk] : [];
      }
      if (isMathElement(sole)) {
        const id = nextBlockId(ctx);
        registerAnchorsForElement(ctx, el, id);
        const m = extractMathData(sole);
        return [
          {
            id,
            type: "math",
            ...(m.tex ? { tex: m.tex } : {}),
            ...(m.mathml ? { mathml: m.mathml } : {}),
            fallbackText: m.fallbackText,
          },
        ];
      }
      if (isSubstantialSvgFigure(sole, ctx.useLayout)) {
        const id = nextBlockId(ctx);
        registerAnchorsForElement(ctx, el, id, true);
        const svgEl = sole as SVGSVGElement;
        const viewBox = svgEl.getAttribute("viewBox") || undefined;
        const svgMarkup = inlineSvgCssVariables(svgEl, ctx.win);
        const fallbackText =
          svgEl.getAttribute("aria-label")?.trim() ||
          svgEl.querySelector("title")?.textContent?.trim() ||
          normalizeText(svgEl.textContent || "").trim() ||
          "SVG diagram";
        return [
          {
            id,
            type: "svg-figure",
            svgMarkup,
            ...(viewBox ? { viewBox } : {}),
            fallbackText,
          },
        ];
      }
    }

    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id, true);
    const inlines = trimInlinesWhitespace(parseInlineChildren(el, ctx));
    if (inlines.length === 0) return [];
    return [{ id, type: "paragraph", inlines }];
  }

  // 17. Columns container (2-3 side-by-side columns)
  if (isColumnsContainer(el, ctx)) {
    const id = nextBlockId(ctx);
    registerAnchorsForElement(ctx, el, id);
    const colEls = Array.from(el.children)
      .filter((c) => !shouldIgnoreElement(c, ctx.win, ctx.useLayout, ctx.insideCollapsedPanel))
      .slice(0, 3);
    const columns = colEls.map((col) => extractBlocksFromContainerChildren(col, ctx)).filter((c) => c.length > 0);
    if (columns.length >= 2) {
      return [{ id, type: "columns", columns }];
    }
  }

  // 18. Generic container (DIV, SECTION, ARTICLE, MAIN, HEADER, etc.): flatten into child blocks
  return extractBlocksFromContainerChildren(el, ctx);
}

function harvestFootnotes(activeRoot: HTMLElement, ctx: ExtractorCtx): void {
  const mainOutline = ctx.outline;
  ctx.outline = [];
  try {
    // 1. Standard HTML/Markdown/Wikipedia footnote lists (`section.footnotes`, `[role="doc-endnotes"]`, `ol.references`)
    const containerSelectors = [
      "section.footnotes",
      "div.footnotes",
      "[role='doc-endnotes']",
      "ol.references",
    ];
    for (const sel of containerSelectors) {
      for (const container of Array.from(activeRoot.querySelectorAll(sel))) {
        if (ctx.consumedElements.has(container)) continue;
        ctx.consumedElements.add(container);

        const items = Array.from(container.querySelectorAll("li[id], div[id^='fn'], [role='doc-endnote']"));
        for (const item of items) {
          const rawId = item.getAttribute("id");
          if (!rawId) continue;
          const key = normalizeFootnoteId(rawId);
          // Strip backlinks before extracting
          const clone = item.cloneNode(true) as Element;
          for (const back of Array.from(clone.querySelectorAll("a.footnote-backref, a[role='doc-backlink'], .mw-cite-backlink"))) {
            back.remove();
          }
          const blocks = extractBlocksFromContainerChildren(clone, ctx);
          if (blocks.length > 0) {
            ctx.footnotes[key] = blocks;
            ctx.footnoteKeys.add(key);
          }
        }
      }
    }

    // 2. Substack `.footnote` blocks
    for (const fnDiv of Array.from(activeRoot.querySelectorAll(".footnote[data-component-name='FootnoteToDOM'], div.footnote"))) {
      if (ctx.consumedElements.has(fnDiv)) continue;
      const anchor = fnDiv.querySelector("a.footnote-number[href], a[id^='footnote-']");
      const hrefOrId = anchor?.getAttribute("id") || anchor?.getAttribute("href") || fnDiv.getAttribute("id") || "";
      const contentEl = fnDiv.querySelector(".footnote-content") || fnDiv;
      // Derive footnote ID matching Substack `href="#footnote-1"` or `id="footnote-1"`
      const numMatch = /(?:footnote-(?:anchor-)?)(\d+)/i.exec(hrefOrId);
      const key = numMatch ? `footnote-${numMatch[1]}` : normalizeFootnoteId(hrefOrId || `fn-${ctx.footnoteKeys.size + 1}`);
      ctx.consumedElements.add(fnDiv);

      const clone = contentEl.cloneNode(true) as Element;
      for (const numLink of Array.from(clone.querySelectorAll("a.footnote-number"))) {
        numLink.remove();
      }
      const blocks = extractBlocksFromContainerChildren(clone, ctx);
      if (blocks.length > 0) {
        ctx.footnotes[key] = blocks;
        ctx.footnoteKeys.add(key);
      }
    }
  } finally {
    ctx.outline = mainOutline;
  }
}

async function expandLazyInteractiveNodes(
  activeRoot: HTMLElement,
  win: Window,
  useLayout: boolean,
): Promise<() => void> {
  const restoreActions: Array<() => void> = [];
  const clicked = new Set<Element>();

  // 1. Expand ONLY lazy Radix/React disclosures whose panel is missing or empty
  const triggers = Array.from(
    activeRoot.querySelectorAll<HTMLElement>(
      "[aria-expanded='false'], [data-state='closed'], button, [role='button']",
    ),
  );
  let clickedCount = 0;

  for (const trigger of triggers) {
    if (clickedCount >= 30) break;
    if (clicked.has(trigger)) continue;
    const hasPopup = trigger.getAttribute("aria-haspopup");
    if ((hasPopup && hasPopup !== "false") || trigger.closest("[aria-haspopup]:not([aria-haspopup='false'])")) {
      continue;
    }
    if (isAudioOrDialogControl(trigger) || isOmittedEndFooterButton(trigger)) continue;
    if (trigger.closest(IR_NAV_CHROME_SELECTOR) || trigger.closest(FLOATING_POPOVER_SELECTOR)) continue;
    if (trigger.closest("[role='tablist']")) continue;
    if (!isStyleOrLayoutVisible(trigger, win, useLayout)) continue;

    // If it already lives inside a Lens collapsible with populated `[data-collapsible]` panel, no click needed!
    const lensParent = trigger.closest("[data-lens-collapsible]");
    if (lensParent) {
      const existingPanel = lensParent.querySelector("[data-collapsible]");
      if (existingPanel && (existingPanel.textContent || "").trim().length > 0) {
        continue;
      }
    }

    const controlsId = trigger.getAttribute("aria-controls");
    const controlledPanel = controlsId ? activeRoot.ownerDocument.getElementById(controlsId) : null;
    if (controlledPanel && (controlledPanel.textContent || "").trim().length > 0) {
      continue;
    }

    const sibling = trigger.nextElementSibling;
    if (sibling && (sibling.textContent || "").trim().length > 0 && !sibling.matches("button")) {
      continue;
    }

    const text = normalizeText(trigger.textContent || "").trim();
    const isAttrTrigger =
      trigger.getAttribute("aria-expanded") === "false" || trigger.getAttribute("data-state") === "closed";
    if (!isAttrTrigger && (!text || text.length > 120 || !DISCLOSURE_TEXT_RE.test(text))) {
      continue;
    }
    if (ALREADY_OPEN_OR_ACTION_RE.test(text) && !DISCLOSURE_TEXT_RE.test(text)) continue;

    try {
      trigger.click();
      clicked.add(trigger);
      clickedCount += 1;
      restoreActions.push(() => {
        try {
          trigger.click();
        } catch {
          // ignore
        }
      });
    } catch {
      // ignore
    }
  }

  if (clickedCount > 0) {
    await new Promise((r) => win.setTimeout(r, 120));
  }

  return () => {
    for (let i = restoreActions.length - 1; i >= 0; i--) {
      restoreActions[i]!();
    }
  };
}

function resolveInternalLinksPass(blocks: Block[], anchorIndex: Map<string, string>): void {
  const resolveInlines = (inlines: InlineNode[]) => {
    for (const node of inlines) {
      if (node.type === "link") {
        if (node.targetKind === "internal") {
          const slug = node.href.replace(/^anchor:block:/, "").replace(/^#/, "").trim();
          const targetId = anchorIndex.get(slug);
          if (targetId) {
            node.targetBlockId = targetId;
          }
        }
        resolveInlines(node.children);
      }
    }
  };

  const walk = (list: Block[]) => {
    for (const block of list) {
      switch (block.type) {
        case "heading":
        case "paragraph":
          resolveInlines(block.inlines);
          break;
        case "blockquote":
        case "callout":
          walk(block.children);
          break;
        case "list":
          for (const item of block.items) {
            if (item.inlines) resolveInlines(item.inlines);
            walk(item.children);
          }
          break;
        case "columns":
          for (const col of block.columns) walk(col);
          break;
        case "table":
          for (const row of block.headers) for (const cell of row) resolveInlines(cell);
          for (const row of block.rows) for (const cell of row) resolveInlines(cell);
          break;
        case "disclosure":
          resolveInlines(block.summary);
          walk(block.children);
          break;
        case "tabs":
          for (const tab of block.tabs) walk(tab.children);
          break;
        case "divider":
        case "code":
        case "math":
        case "image":
        case "svg-figure":
        case "raw-fragment":
          break;
      }
    }
  };

  walk(blocks);
}

function extractByline(doc: Document, activeRoot: HTMLElement): string | undefined {
  const metaAuthor = doc.querySelector("meta[name='author'], meta[property='article:author']")?.getAttribute("content");
  if (metaAuthor && metaAuthor.trim()) return metaAuthor.trim();

  const barAuthor = activeRoot.querySelector("[data-bar-author='true']")?.textContent?.trim();
  if (barAuthor) return barAuthor;

  const bylineEl = activeRoot.querySelector("[rel='author'], .byline, [class*='author-name' i]");
  const text = normalizeText(bylineEl?.textContent || "").trim();
  return text && text.length <= 80 ? text : undefined;
}

function extractSiteName(doc: Document, sourceUrl: string): string | undefined {
  const ogSite = doc.querySelector("meta[property='og:site_name']")?.getAttribute("content")?.trim();
  if (ogSite) return ogSite;
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./, "") || undefined;
  } catch {
    return undefined;
  }
}

function extractBlockTitle(
  root: HTMLElement,
  doc: Document,
  win: Window,
  useLayout: boolean,
): string {
  for (const tag of ["h1", "h2", "[role='heading']"]) {
    for (const heading of Array.from(root.querySelectorAll<HTMLElement>(tag))) {
      if (!isStyleOrLayoutVisible(heading, win, useLayout)) continue;
      if (heading.closest(IR_NAV_CHROME_SELECTOR)) continue;
      const text = normalizeText(heading.textContent || "").trim();
      if (text.length >= 2 && text.length <= 160) {
        return text;
      }
    }
  }
  return extractVisibleTitle(root, doc, win);
}

export async function extractBlockDocument(
  doc: Document,
  win: Window,
): Promise<MarginaliaBlockDocument> {
  const useLayout = hasUsableLayout(doc, win);
  const activeRoot = findActiveBlockRoot(doc, win);
  const title = extractBlockTitle(activeRoot, doc, win, useLayout);
  const sourceUrl = doc.location?.href || "https://example.com/";

  const ctx: ExtractorCtx = {
    doc,
    win,
    activeRoot,
    baseHref: sourceUrl,
    useLayout,
    insideCollapsedPanel: false,
    blockCounter: 0,
    assetCounter: 0,
    assets: {},
    assetIdByUrl: new Map(),
    outline: [],
    footnotes: {},
    footnoteKeys: new Set(),
    anchorIndex: new Map(),
    consumedElements: new Set(),
  };

  const restoreLazy = await expandLazyInteractiveNodes(activeRoot, win, useLayout);
  let blocks: Block[] = [];
  try {
    harvestFootnotes(activeRoot, ctx);
    blocks = extractBlocksFromElement(activeRoot, ctx);
  } finally {
    restoreLazy();
  }

  // Resolve forward internal links (#slug, anchor:block:slug) now that all blocks & anchors are indexed
  resolveInternalLinksPass(blocks, ctx.anchorIndex);
  for (const fnBlocks of Object.values(ctx.footnotes)) {
    resolveInternalLinksPass(fnBlocks, ctx.anchorIndex);
  }

  // Non-blank guard: always guarantee >= 1 block
  if (blocks.length === 0) {
    const rawFallback = buildRawFragmentBlock(activeRoot, ctx);
    blocks = [rawFallback];
  }

  const byline = extractByline(doc, activeRoot);
  const siteName = extractSiteName(doc, sourceUrl);

  const wordCount = blocks
    .map((b) => {
      if (b.type === "paragraph" || b.type === "heading") {
        return b.inlines.map((n) => (n.type === "text" ? n.text : "")).join(" ");
      }
      return "";
    })
    .join(" ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const fullWordCount = Math.max(
    wordCount,
    (activeRoot.textContent || "").trim().split(/\s+/).filter(Boolean).length,
  );
  const readingTimeMin = fullWordCount > 0 ? Math.max(1, Math.round(fullWordCount / 225)) : undefined;

  return {
    irVersion: 1,
    title: title || "Captured Article",
    sourceUrl,
    capturedAt: new Date().toISOString(),
    ...(byline ? { byline } : {}),
    ...(siteName ? { siteName } : {}),
    ...(readingTimeMin ? { readingTimeMin } : {}),
    outline: ctx.outline,
    footnotes: ctx.footnotes,
    assets: ctx.assets,
    blocks,
  };
}
