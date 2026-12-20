import { Readability } from "@mozilla/readability";
import DOMPurify from "dompurify";
import type { ClipPayload } from "@marginalia/shared";

export interface CaptureOptions {
  captureMode: "exact" | "clean-paper";
  stripClutter: boolean;
  expandDropdowns: boolean;
}

const CONSERVATIVE_CLUTTER_SELECTORS = [
  "ins.adsbygoogle",
  "[id^='google_ads']",
  "[id^='div-gpt-ad']",
  "[class*='cookie-banner' i]",
  "[id*='cookie-banner' i]",
  "[class*='cookie-consent' i]",
  "[id*='onetrust']",
  "[class*='ad-slot' i]",
  "[class*='ad-container' i]",
  "[data-ad-slot]",
  "[aria-label='advertisement' i]",
  "[class*='newsletter-popup' i]",
  "[class*='subscribe-modal' i]",
];

const NAV_CHROME_SELECTOR =
  "nav, aside, header[role='banner'], footer[role='contentinfo'], [role='navigation'], [role='complementary'], [role='menubar'], [role='toolbar'], [role='tree'], [role='tablist'], [class*='sidebar' i], [class*='curriculum' i], [class*='course-nav' i], [class*='outline' i], [data-mg-overlay]";

const FLOATING_POPOVER_SELECTOR =
  "[role='dialog'], [role='alertdialog'], [role='menu'], [role='tooltip'], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [class*='popover' i], [class*='tooltip' i], [data-mg-overlay]";

function absolutizeUrl(raw: string, baseHref: string): string {
  try {
    return new URL(raw, baseHref).href;
  } catch {
    return raw;
  }
}

function collectStylesheetText(doc: Document): { inlineCss: string; externalLinks: string[] } {
  const chunks: string[] = [];
  const externalLinks: string[] = [];

  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      let text = "";
      for (const rule of Array.from(rules)) {
        text += `${rule.cssText}\n`;
      }
      if (text.trim()) chunks.push(text);
    } catch {
      if (sheet.href) {
        externalLinks.push(sheet.href);
      }
    }
  }

  return { inlineCss: chunks.join("\n"), externalLinks };
}

function isLiveElementVisible(el: Element, win: Window): boolean {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return true;
  if (el.hasAttribute("hidden")) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;

  const style = win.getComputedStyle(el);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    (style.opacity !== "" && Number(style.opacity) === 0)
  ) {
    return false;
  }

  const rect = el.getBoundingClientRect();
  // Allow containers with display: contents (zero rect themselves but visible children)
  if (style.display !== "contents" && rect.width === 0 && rect.height === 0) {
    return false;
  }
  return true;
}

/**
 * Finds the true active visible reading container on modern SPAs & articles.
 * Evaluates live rendered geometry so hidden background tabs, collapsed sidebars,
 * and navigation rails are never mistaken for the article the user is reading.
 */
export function findActiveVisibleArticleRoot(doc: Document, win: Window): HTMLElement {
  const body = doc.body;
  if (!body) return doc.documentElement;

  const vw = Math.max(win.innerWidth || 1200, doc.documentElement.clientWidth || 1200);
  const vh = Math.max(win.innerHeight || 900, doc.documentElement.clientHeight || 900);
  const candidates = new Set<HTMLElement>();

  // Viewport reading focal points: identify what the user is literally looking at right now!
  const focalEls = new Set<Element>();
  if (typeof doc.elementFromPoint === "function") {
    const focalPoints: ReadonlyArray<readonly [number, number]> = [
      [vw * 0.56, vh * 0.42],
      [vw * 0.5, vh * 0.32],
      [vw * 0.62, vh * 0.55],
    ];
    for (const [fx, fy] of focalPoints) {
      try {
        const hit = doc.elementFromPoint(fx, fy);
        if (hit && !hit.closest(NAV_CHROME_SELECTOR)) {
          focalEls.add(hit);
        }
      } catch {
        // Ignore in headless/happy-dom environments
      }
    }
  }

  // Gather semantic and structural content containers
  const selectors = [
    "article",
    "main",
    "[role='main']",
    "[class*='article' i]",
    "[class*='content' i]",
    "[class*='lesson' i]",
    "[class*='reader' i]",
    "[class*='prose' i]",
    "[class*='markdown' i]",
    "section",
    "div",
  ];

  for (const sel of selectors) {
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>(sel))) {
      if (el === body || el === doc.documentElement) continue;
      if (!isLiveElementVisible(el, win)) continue;
      if (el.closest(NAV_CHROME_SELECTOR)) continue;

      const rect = el.getBoundingClientRect();
      // Must be wide enough to be reading content (reject narrow sidebars/icon rails)
      if (rect.width < Math.min(340, vw * 0.32)) continue;
      if (rect.height < 140) continue;

      const pCount = el.querySelectorAll("p, h1, h2, h3, blockquote, li").length;
      if (pCount >= 3) {
        candidates.add(el);
      }
    }
  }

  if (candidates.size === 0) return body;

  let bestEl: HTMLElement = body;
  let bestScore = -1;
  const proseCountByEl = new Map<HTMLElement, number>();
  const scoredList: Array<{ el: HTMLElement; score: number; prose: number }> = [];

  for (const el of candidates) {
    const rect = el.getBoundingClientRect();

    // Measure ONLY visible paragraph/heading text inside this candidate
    let visibleProseChars = 0;
    let visibleLinkChars = 0;
    let headingBonus = 0;

    const proseNodes = el.querySelectorAll("p, blockquote, pre, h1, h2, h3, li");
    for (const node of Array.from(proseNodes)) {
      if (!isLiveElementVisible(node, win)) continue;
      if (node.closest(NAV_CHROME_SELECTOR)) continue;
      const textLen = (node.textContent || "").trim().length;
      if (textLen === 0) continue;

      if (node.tagName === "H1" || node.tagName === "H2") {
        headingBonus += 120;
      }
      if (node.tagName === "P" || node.tagName === "BLOCKQUOTE") {
        visibleProseChars += textLen * 1.4;
      } else if (node.tagName === "LI") {
        // Sidebars are mostly short linked <li> items; weight list items lower than paragraphs
        visibleProseChars += textLen * 0.45;
      } else {
        visibleProseChars += textLen;
      }
    }

    for (const a of Array.from(el.querySelectorAll("a"))) {
      if (!isLiveElementVisible(a, win)) continue;
      visibleLinkChars += (a.textContent || "").trim().length;
    }

    if (visibleProseChars < 120) continue;
    proseCountByEl.set(el, visibleProseChars);

    // Link density penalty: navigation sidebars & course outlines have high link ratio
    const linkDensity = visibleLinkChars / Math.max(1, visibleProseChars);
    const linkFactor = Math.max(0.15, 1 - linkDensity * 0.85);

    // Prefer containers closer to the horizontal center/right of the screen (away from left nav rail)
    const centerX = rect.left + rect.width / 2;
    const centeredBonus = centerX > vw * 0.28 && centerX < vw * 0.88 ? 1.2 : 0.85;

    // Strongly penalize outer whole-site shells that contain sidebars/nav chrome
    const containsNav = el.querySelector(NAV_CHROME_SELECTOR) ? 0.42 : 1.0;
    const widthFocusBonus = rect.width <= vw * 0.82 ? 1.22 : 0.85;

    // Bonus if the element is currently visible in the user's viewport
    const inViewport = rect.bottom > 40 && rect.top < vh ? 1.25 : 0.7;

    // Focal-point bonus: prefer the exact reading container under the user's eyes
    let focalBonus = 1.0;
    for (const f of focalEls) {
      if (el.contains(f)) {
        focalBonus = 1.45;
        break;
      }
    }

    // Semantic bonus for <article> / <main>
    const tagBonus = el.tagName === "ARTICLE" ? 1.3 : el.tagName === "MAIN" ? 1.12 : 1.0;

    const score =
      (visibleProseChars + headingBonus) *
      linkFactor *
      centeredBonus *
      containsNav *
      widthFocusBonus *
      inViewport *
      focalBonus *
      tagBonus;

    scoredList.push({ el, score, prose: visibleProseChars });
    if (score > bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }

  // Tightest-section refinement: if an inner candidate inside `bestEl` already holds >= 65%
  // of `bestEl`'s prose (meaning the outer wrapper just adds nav/outline/extra sections), drill in!
  let refined = bestEl;
  for (let pass = 0; pass < 4; pass++) {
    const parentProse = proseCountByEl.get(refined) ?? 0;
    if (parentProse <= 0) break;
    const tighter = scoredList
      .filter(
        (c) =>
          c.el !== refined &&
          refined.contains(c.el) &&
          c.prose >= parentProse * 0.65 &&
          !c.el.querySelector(NAV_CHROME_SELECTOR),
      )
      .sort((a, b) => b.score - a.score)[0];
    if (!tighter) break;
    refined = tighter.el;
  }

  return refined;
}

/**
 * Extracts the true visible article heading (avoiding stale SPA <title> tags like "Dashboard | ...").
 */
export function extractVisibleTitle(root: HTMLElement, doc: Document, win: Window): string {
  for (const tag of ["h1", "h2", "[role='heading']"]) {
    for (const heading of Array.from(root.querySelectorAll<HTMLElement>(tag))) {
      if (!isLiveElementVisible(heading, win)) continue;
      if (heading.closest(NAV_CHROME_SELECTOR)) continue;
      const text = (heading.textContent || "").trim().replace(/\s+/g, " ");
      if (text.length >= 3 && text.length <= 160) {
        return text;
      }
    }
  }
  return (doc.title || "Clipped Article").trim();
}

/**
 * Collects DOM elements that are collapsible dropdowns/accordions whose trigger IS visible
 * inside the active article, so they can be expanded cleanly into the snapshot while
 * truly unrelated hidden SPA routes/tabs stay excluded.
 */
function markLiveDomMetadata(
  liveRoot: Element,
  win: Window,
  expandDropdowns: boolean,
): { cleanup: () => void; expandedTriggerButtons: HTMLElement[] } {
  const touched: Array<{ el: Element; attr: string }> = [];
  const expandedTriggerButtons: HTMLElement[] = [];

  const mark = (el: Element, attr: string, val = "1") => {
    el.setAttribute(attr, val);
    touched.push({ el, attr });
  };

  // 1. Identify expandable accordion panels linked to VISIBLE triggers inside the active root
  const allowedExpandedPanels = new Set<Element>();
  if (expandDropdowns) {
    // Open native <details> inside visible areas
    for (const det of Array.from(liveRoot.querySelectorAll("details"))) {
      if (isLiveElementVisible(det, win)) {
        mark(det, "data-mg-open-details");
        allowedExpandedPanels.add(det);
        for (const child of Array.from(det.querySelectorAll("*"))) {
          allowedExpandedPanels.add(child);
        }
      }
    }

    // Check aria-expanded="false" buttons strictly INSIDE visible article prose (max 12 so course trees never explode)
    let autoExpandedCount = 0;
    const MAX_AUTO_EXPAND = 12;
    for (const trigger of Array.from(
      liveRoot.querySelectorAll<HTMLElement>("[aria-expanded='false']"),
    )) {
      if (autoExpandedCount >= MAX_AUTO_EXPAND) break;
      if (!isLiveElementVisible(trigger, win)) continue;
      if (trigger.closest(NAV_CHROME_SELECTOR)) continue;
      if (trigger.getAttribute("aria-haspopup")) continue;

      const controlsId = trigger.getAttribute("aria-controls");
      const panel = controlsId ? liveRoot.ownerDocument.getElementById(controlsId) : null;
      if (panel && liveRoot.contains(panel) && !panel.closest(NAV_CHROME_SELECTOR)) {
        mark(panel, "data-mg-expand-panel");
        allowedExpandedPanels.add(panel);
        for (const child of Array.from(panel.querySelectorAll("*"))) {
          allowedExpandedPanels.add(child);
        }
        autoExpandedCount += 1;
      } else {
        // React/SPA accordions that only mount children when clicked:
        // temporarily click to reveal if it looks like an in-article disclosure (not a nav link/form)
        const role = trigger.getAttribute("role");
        const isSafeToggle =
          (trigger.tagName === "BUTTON" || role === "button") &&
          !trigger.closest("form") &&
          !trigger.closest("header, footer, nav, aside") &&
          trigger.getAttribute("type") !== "submit";
        if (isSafeToggle) {
          try {
            trigger.click();
            expandedTriggerButtons.push(trigger);
            autoExpandedCount += 1;
          } catch {
            // Safe ignore
          }
        }
      }
    }
  }

  // 2. Walk live DOM to mark hidden nodes, inner scroll containers, and fixed overlays
  const all = [liveRoot, ...Array.from(liveRoot.querySelectorAll("*"))];
  for (const el of all) {
    if (!(el instanceof HTMLElement)) continue;

    if (!allowedExpandedPanels.has(el) && !isLiveElementVisible(el, win)) {
      mark(el, "data-mg-hidden");
      continue;
    }

    const style = win.getComputedStyle(el);

    // Mark floating fixed overlays (e.g., audio players, chat widgets) that overlap reading text
    if (style.position === "fixed") {
      mark(el, "data-mg-fixed");
    }

    // Mark inner scroll traps (e.g., height: 100vh; overflow-y: auto) so Exact Snapshot expands fully!
    const overflowsY =
      (style.overflowY === "auto" || style.overflowY === "scroll" || style.overflowY === "hidden") &&
      el.scrollHeight > el.clientHeight + 24;
    const isViewportLocked =
      style.height.endsWith("px") &&
      Math.abs(parseFloat(style.height) - (win.innerHeight || 900)) < 90 &&
      el.scrollHeight > el.clientHeight + 16;

    if (overflowsY || isViewportLocked) {
      // Unlock the scrolling container AND every ancestor up to <body> (e.g. Tailwind `h-screen overflow-hidden` flex shells)
      let curr: HTMLElement | null = el;
      while (curr && curr !== liveRoot.ownerDocument.documentElement) {
        mark(curr, "data-mg-unlock-scroll");
        curr = curr.parentElement;
      }
    }
  }

  return {
    expandedTriggerButtons,
    cleanup: () => {
      for (const { el, attr } of touched) {
        el.removeAttribute(attr);
      }
      // Re-collapse any live accordion buttons we temporarily opened for capture
      for (const btn of expandedTriggerButtons) {
        try {
          btn.click();
        } catch {
          // Safe ignore
        }
      }
    },
  };
}

function inlineLoadedImages(clonedRoot: ParentNode, liveRoot: ParentNode, liveDoc: Document): void {
  const liveImgs = Array.from(liveRoot.querySelectorAll("img"));
  const clonedImgs = Array.from(clonedRoot.querySelectorAll("img"));
  const baseHref = liveDoc.location.href;

  let inlinedBytes = 0;
  const MAX_TOTAL_BYTES = 4_500_000;

  for (let i = 0; i < clonedImgs.length; i++) {
    const cloned = clonedImgs[i]!;
    const live = liveImgs[i];

    const srcAttr = cloned.getAttribute("src");
    if (srcAttr) {
      cloned.setAttribute("src", absolutizeUrl(srcAttr, baseHref));
    }
    cloned.removeAttribute("srcset");
    cloned.removeAttribute("loading");

    if (!live || !live.complete || live.naturalWidth === 0 || inlinedBytes >= MAX_TOTAL_BYTES) {
      continue;
    }

    try {
      const w = Math.min(live.naturalWidth, 1400);
      const scale = w / live.naturalWidth;
      const h = Math.max(1, Math.round(live.naturalHeight * scale));
      const canvas = liveDoc.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.drawImage(live, 0, 0, w, h);
      const dataUrl = canvas.toDataURL("image/webp", 0.86);
      if (dataUrl.length < 700_000) {
        cloned.setAttribute("src", dataUrl);
        inlinedBytes += dataUrl.length;
      }
    } catch {
      // Cross-origin image retains its absolute src URL
    }
  }
}

function stripScriptsAndUnsafeAttrs(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll("script, noscript, iframe, object, embed"))) {
    el.remove();
  }
  for (const el of Array.from(root.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith("on")) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

function applyClutterStrip(root: ParentNode): void {
  for (const selector of CONSERVATIVE_CLUTTER_SELECTORS) {
    try {
      for (const el of Array.from(root.querySelectorAll(selector))) {
        el.remove();
      }
    } catch {
      // Safe ignore
    }
  }
}

function applyCloneCleanup(clone: Element, removeFixed: boolean): void {
  // Remove nodes that were truly hidden on the live page (prevents leaking offscreen SPA routes!)
  for (const hidden of Array.from(clone.querySelectorAll("[data-mg-hidden]"))) {
    hidden.remove();
  }

  // Open native <details> and reveal allowed in-article accordion panels
  for (const det of Array.from(clone.querySelectorAll("details[data-mg-open-details]"))) {
    det.setAttribute("open", "true");
    det.removeAttribute("data-mg-open-details");
  }
  for (const panel of Array.from(clone.querySelectorAll<HTMLElement>("[data-mg-expand-panel]"))) {
    panel.removeAttribute("hidden");
    panel.removeAttribute("aria-hidden");
    panel.style.display = "block";
    panel.style.visibility = "visible";
    panel.style.maxHeight = "none";
    panel.style.height = "auto";
    panel.style.opacity = "1";
    panel.removeAttribute("data-mg-expand-panel");
  }

  // Unlock inner scroll traps and their ancestor shells so full vertical height renders seamlessly!
  for (const scroller of Array.from(
    clone.querySelectorAll<HTMLElement>("[data-mg-unlock-scroll]"),
  )) {
    scroller.style.setProperty("height", "auto", "important");
    scroller.style.setProperty("min-height", "0", "important");
    scroller.style.setProperty("max-height", "none", "important");
    scroller.style.setProperty("overflow", "visible", "important");
    scroller.style.setProperty("overflow-y", "visible", "important");
  }

  if (removeFixed) {
    for (const fixed of Array.from(clone.querySelectorAll("[data-mg-fixed]"))) {
      fixed.remove();
    }
  }
}

async function buildCleanPaperHtml(
  doc: Document,
  win: Window,
  options: CaptureOptions,
): Promise<{ title: string; html: string }> {
  const activeRoot = findActiveVisibleArticleRoot(doc, win);
  const visibleTitle = extractVisibleTitle(activeRoot, doc, win);

  const meta = markLiveDomMetadata(activeRoot, win, options.expandDropdowns);
  let clonedArticle: HTMLElement;
  try {
    // Allow React/Vue/Svelte accordions triggered by click() to flush into the DOM before cloning
    if (meta.expandedTriggerButtons.length > 0) {
      await new Promise((resolve) => win.setTimeout(resolve, 120));
    }
    clonedArticle = activeRoot.cloneNode(true) as HTMLElement;
    inlineLoadedImages(clonedArticle, activeRoot, doc);
  } finally {
    meta.cleanup();
  }

  applyCloneCleanup(clonedArticle, true);
  if (options.stripClutter) applyClutterStrip(clonedArticle);
  stripScriptsAndUnsafeAttrs(clonedArticle);

  // Strip nested navigation rails, floating Radix popovers, tooltips, and Tutor dialogs
  for (const chrome of Array.from(
    clonedArticle.querySelectorAll(`${NAV_CHROME_SELECTOR}, ${FLOATING_POPOVER_SELECTOR}`),
  )) {
    chrome.remove();
  }

  // Strip excessive nested layout widths/margins so Clean Paper Mode has crisp, tight book margins
  for (const box of Array.from(
    clonedArticle.querySelectorAll<HTMLElement>("div, section, main, article"),
  )) {
    box.removeAttribute("class");
    box.style.removeProperty("width");
    box.style.removeProperty("min-width");
    box.style.removeProperty("max-width");
    box.style.removeProperty("margin-left");
    box.style.removeProperty("margin-right");
    box.style.removeProperty("padding-left");
    box.style.removeProperty("padding-right");
  }

  // Absolutize hyperlinks
  const baseHref = doc.location.href;
  for (const a of Array.from(clonedArticle.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href");
    if (href) a.setAttribute("href", absolutizeUrl(href, baseHref));
  }

  // If the visible root is still the full <body>, run Readability strictly on this pre-pruned visible clone
  let rawBodyHtml = clonedArticle.innerHTML;
  if (activeRoot === doc.body) {
    const tempDoc = doc.implementation.createHTMLDocument(visibleTitle);
    tempDoc.body.innerHTML = clonedArticle.innerHTML;
    const parsed = new Readability(tempDoc).parse();
    if (parsed?.content && parsed.textContent && parsed.textContent.trim().length > 120) {
      rawBodyHtml = parsed.content;
    }
  }

  const safeBody = DOMPurify.sanitize(rawBodyHtml, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ["details", "summary"],
    ADD_ATTR: ["open", "target"],
  });

  const host = (() => {
    try {
      return new URL(baseHref).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();

  // Avoid duplicating the H1 if the extracted article body already starts with the exact same heading
  const startsWithSameH1 = new RegExp(
    `<h1[^>]*>\\s*${visibleTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*<\\/h1>`,
    "i",
  ).test(safeBody.slice(0, 600));

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<base href="${baseHref.replace(/"/g, "&quot;")}" />
<title>${DOMPurify.sanitize(visibleTitle)}</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: #fffdf8;
    color: #1f2328;
    font-family: Georgia, Cambria, "Times New Roman", serif;
    font-size: 17.5px;
    line-height: 1.82;
    user-select: text;
  }
  .mg-paper {
    max-width: 652px;
    margin: 0 auto;
    padding: 44px 44px 64px;
  }
  .mg-kicker {
    font-family: "Segoe UI Variable", "Segoe UI", sans-serif;
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #b84430;
    font-weight: 600;
    margin: 0 0 10px;
  }
  h1.mg-title {
    font-size: 30px;
    line-height: 1.24;
    margin: 0 0 24px;
    padding-bottom: 16px;
    border-bottom: 1px solid rgba(78, 66, 48, 0.14);
    color: #1f2328;
  }
  p { margin: 0 0 18px; }
  h1, h2, h3, h4 { margin: 28px 0 12px; line-height: 1.35; color: #1f2328; }
  ul, ol { margin: 0 0 18px; padding-left: 24px; }
  li { margin-bottom: 6px; }
  img { max-width: 100%; height: auto; border-radius: 6px; margin: 16px 0; display: block; }
  blockquote {
    margin: 20px 0;
    padding: 12px 18px;
    border-left: 3px solid #b84430;
    background: rgba(184, 68, 48, 0.08);
    font-style: italic;
  }
  details {
    margin: 18px 0;
    padding: 12px 16px;
    border-radius: 8px;
    background: #f5f2ea;
    border: 1px solid rgba(78, 66, 48, 0.14);
  }
  summary {
    font-family: "Segoe UI Variable", "Segoe UI", sans-serif;
    font-size: 13px;
    font-weight: 600;
    margin-bottom: 8px;
    color: #46413a;
  }
  pre, code {
    font-family: "Cascadia Code", Consolas, monospace;
    font-size: 13.5px;
  }
  pre {
    background: #f4f1ea;
    padding: 14px 16px;
    border-radius: 8px;
    overflow-x: auto;
  }
  a { color: #2457a6; text-decoration: underline; }
  button {
    font-family: "Segoe UI Variable", "Segoe UI", sans-serif;
    font-size: 13px;
    background: transparent;
    border: none;
    padding: 0;
    color: inherit;
    text-align: left;
  }
</style>
</head>
<body>
  <article class="mg-paper">
    <div class="mg-kicker">${DOMPurify.sanitize(host || "Clipped Article")}</div>
    ${startsWithSameH1 ? "" : `<h1 class="mg-title">${DOMPurify.sanitize(visibleTitle)}</h1>`}
    <div class="mg-article-body">${safeBody}</div>
  </article>
</body>
</html>`;

  return { title: visibleTitle, html };
}

async function buildExactVisualHtml(
  doc: Document,
  win: Window,
  options: CaptureOptions,
): Promise<{ title: string; html: string; frozenWidth: number }> {
  const realViewportWidth = Math.round(
    Math.max(doc.documentElement.clientWidth || 0, win.innerWidth || 0, 1024),
  );
  const activeRoot = findActiveVisibleArticleRoot(doc, win);
  const title = extractVisibleTitle(activeRoot, doc, win);
  const baseHref = doc.location.href;

  // Measure horizontal bounds of real visible content so giant blank left/right viewport gutters are trimmed
  let minContentLeft = realViewportWidth;
  let maxContentRight = 0;
  for (const el of Array.from(
    doc.body.querySelectorAll("h1, h2, h3, p, article, main, pre, blockquote, table, details, img"),
  )) {
    if (!isLiveElementVisible(el, win)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 8) continue;
    if (r.left >= 0 && r.left < minContentLeft) minContentLeft = r.left;
    if (r.right <= realViewportWidth + 4 && r.right > maxContentRight) maxContentRight = r.right;
  }

  let cropShiftX = 0;
  let frozenWidth = Math.min(2400, realViewportWidth);
  const contentSpan = maxContentRight - minContentLeft;
  // Trim outer blank gutters when the page leaves > 180px of empty space on left & right combined
  if (contentSpan >= 420 && realViewportWidth - contentSpan > 180) {
    const padX = 48;
    cropShiftX = Math.max(0, Math.floor(minContentLeft - padX));
    frozenWidth = Math.min(2400, Math.max(740, Math.ceil(contentSpan + padX * 2)));
  }

  // Only expand in-article dropdowns strictly inside the active visible reading root!
  const meta = markLiveDomMetadata(doc.body, win, false);
  const activeAccordionMeta = options.expandDropdowns
    ? markLiveDomMetadata(activeRoot, win, true)
    : null;
  let clonedBody: HTMLElement;
  try {
    if (activeAccordionMeta && activeAccordionMeta.expandedTriggerButtons.length > 0) {
      await new Promise((resolve) => win.setTimeout(resolve, 140));
    }
    clonedBody = doc.body.cloneNode(true) as HTMLElement;
    inlineLoadedImages(clonedBody, doc.body, doc);
  } finally {
    activeAccordionMeta?.cleanup();
    meta.cleanup();
  }

  // Unlock 100vh inner scroll traps, expand dropdowns, remove floating fixed overlays & popovers
  applyCloneCleanup(clonedBody, true);
  for (const pop of Array.from(clonedBody.querySelectorAll(FLOATING_POPOVER_SELECTOR))) {
    pop.remove();
  }
  if (options.stripClutter) applyClutterStrip(clonedBody);
  stripScriptsAndUnsafeAttrs(clonedBody);

  for (const a of Array.from(clonedBody.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href");
    if (href) a.setAttribute("href", absolutizeUrl(href, baseHref));
  }

  const { inlineCss, externalLinks } = collectStylesheetText(doc);
  const bodyComputed = win.getComputedStyle(doc.body);
  const htmlComputed = win.getComputedStyle(doc.documentElement);

  const linkTags = externalLinks
    .map((href) => `<link rel="stylesheet" href="${href.replace(/"/g, "&quot;")}" />`)
    .join("\n");

  const freezeOverrides = `
    html {
      width: ${frozenWidth}px !important;
      overflow-x: hidden !important;
      overflow-y: visible !important;
      height: auto !important;
      background-color: ${bodyComputed.backgroundColor && bodyComputed.backgroundColor !== "rgba(0, 0, 0, 0)" ? bodyComputed.backgroundColor : htmlComputed.backgroundColor || "#ffffff"};
    }
    body {
      width: ${realViewportWidth}px !important;
      min-width: ${realViewportWidth}px !important;
      margin-left: ${cropShiftX > 0 ? `-${cropShiftX}px` : "0"} !important;
      margin-top: 0 !important;
      height: auto !important;
      min-height: auto !important;
      max-height: none !important;
      overflow: visible !important;
      background-color: ${bodyComputed.backgroundColor && bodyComputed.backgroundColor !== "rgba(0, 0, 0, 0)" ? bodyComputed.backgroundColor : htmlComputed.backgroundColor || "#ffffff"};
      color: ${bodyComputed.color || "#1f2328"};
      font-family: ${bodyComputed.fontFamily};
      user-select: text !important;
    }
    [data-mg-unlock-scroll] {
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
      overflow-y: visible !important;
    }
    * {
      scroll-behavior: auto !important;
    }
  `;

  const bodyClass = clonedBody.className
    ? ` class="${clonedBody.className.replace(/"/g, "&quot;")}"`
    : "";
  const htmlClass = doc.documentElement?.className
    ? ` class="${doc.documentElement.className.replace(/"/g, "&quot;")}"`
    : "";

  const html = `<!doctype html>
<html${htmlClass}>
<head>
<meta charset="utf-8" />
<base href="${baseHref.replace(/"/g, "&quot;")}" />
<title>${title.replace(/</g, "&lt;")}</title>
${linkTags}
<style>${inlineCss}</style>
<style>${freezeOverrides}</style>
</head>
<body${bodyClass}>${clonedBody.innerHTML}</body>
</html>`;

  return { title, html, frozenWidth };
}

export async function captureCurrentPage(options: CaptureOptions): Promise<ClipPayload> {
  if (options.captureMode === "clean-paper") {
    const { title, html } = await buildCleanPaperHtml(document, window, options);
    return {
      title,
      sourceUrl: document.location.href,
      captureMode: "clean-paper",
      clutterStripped: options.stripClutter,
      frozenWidth: 740,
      html,
      assets: {},
    };
  }

  const { title, html, frozenWidth } = await buildExactVisualHtml(document, window, options);
  return {
    title,
    sourceUrl: document.location.href,
    captureMode: "exact",
    clutterStripped: options.stripClutter,
    frozenWidth,
    html,
    assets: {},
  };
}
