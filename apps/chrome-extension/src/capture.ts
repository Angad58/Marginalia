import { Readability } from "@mozilla/readability";
import DOMPurify from "dompurify";
import type { ClipPayload } from "@marginalia/shared";

export interface CaptureOptions {
  captureMode: "exact" | "clean-paper";
  stripClutter: boolean;
  expandDropdowns: boolean;
}

export const CONSERVATIVE_CLUTTER_SELECTORS = [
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

// STRICT semantic selectors only — NEVER use fuzzy `[class*='outline']` or `[class*='sidebar']`
// wildcards because Tailwind (`outline-none`) and Shadcn (`group/sidebar-wrapper`) put those
// tokens on root app shells and article viewports, which would delete the entire article!
export const NAV_CHROME_SELECTOR =
  "nav, aside, header[role='banner'], footer[role='contentinfo'], [role='navigation'], [role='complementary'], [role='menubar'], [role='toolbar'], [role='tree'], [role='tablist'], [data-mg-overlay]";

export const FLOATING_POPOVER_SELECTOR =
  "[role='dialog'], [role='alertdialog'], [role='menu'], [role='tooltip'], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-mg-overlay]";

export function absolutizeUrl(raw: string, baseHref: string): string {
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

export function isLiveElementVisible(el: Element, win: Window): boolean {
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
  const scoredList: Array<{ el: HTMLElement; score: number; prose: number; width: number }> = [];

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

    scoredList.push({ el, score, prose: visibleProseChars, width: rect.width });
    if (score > bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }

  // Tightest-section refinement: drill down past outer full-width/flex shells (even unnamed sidebar shells!)
  // into the narrowest inner container that still holds >= 80% of the article's prose (or >= 65% when escaping nav chrome).
  let refined = bestEl;
  for (let pass = 0; pass < 8; pass++) {
    const parentProse = proseCountByEl.get(refined) ?? 0;
    if (parentProse <= 0) break;
    const parentWidth = refined.getBoundingClientRect().width;
    const parentHasNav = Boolean(refined.querySelector(NAV_CHROME_SELECTOR));
    const minRatio = parentHasNav ? 0.65 : 0.82;

    const tighter = scoredList
      .filter(
        (c) =>
          c.el !== refined &&
          refined.contains(c.el) &&
          c.prose >= parentProse * minRatio &&
          !c.el.querySelector(NAV_CHROME_SELECTOR) &&
          (c.width < parentWidth - 20 || parentHasNav),
      )
      .sort((a, b) => {
        // Strongly prefer the narrowest reading column holding the full article prose
        if (Math.abs(a.width - b.width) > 30) return a.width - b.width;
        return b.score - a.score;
      })[0];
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

export const DISCLOSURE_TEXT_RE =
  /\[\s*(?:\.\.\.|…)\s*\]|^\s*(?:[>▸►▶›+]\s*)?(?:\.\.\.|…|omitted\b|show\s+more|read\s+more|see\s+more|view\s+more|expand\b|more\s+on\b|unfold\b|full\s+text|continue\s+reading|show\s+answer|show\s+solution|show\s+proof|show\s+hint|show\s+details|view\s+details|reveal\b)|omitted\s+for\s+brevity/i;

export const ALREADY_OPEN_OR_ACTION_RE =
  /\b(show\s+less|hide\b|collapse\b|close\b|copy\b|share\b|play\b|pause\b|listen\b|audio\b|hands-?free|next\b|prev(?:ious)?\b|back\b|login|log\s+in|sign\s+in|sign\s+up|subscribe|search\b|filter\b|menu\b|settings?\b|tutor\b|chat\b|ask\b|help\b|feedback\b|download\b|print\b|bookmark|save\b|like\b|edit\b|delete\b|submit\b|send\b)\b/i;

function isSafeInArticleTrigger(el: HTMLElement, win: Window): boolean {
  if (!isLiveElementVisible(el, win)) return false;
  if (el.closest(NAV_CHROME_SELECTOR) || el.closest(FLOATING_POPOVER_SELECTOR)) return false;
  if (el.closest("header, footer, nav, aside, form, a[href]")) return false;
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return false;
  if (el.getAttribute("aria-haspopup")) return false;
  const type = (el.getAttribute("type") || "").toLowerCase();
  if (type === "submit" || type === "reset") return false;
  const role = (el.getAttribute("role") || "").toLowerCase();
  if (role === "tab" || role === "menuitem" || role === "link" || role === "option") return false;
  if (el.querySelector("a[href], input, textarea, select")) return false;
  return true;
}

function isLikelyInArticleDisclosure(el: HTMLElement, win: Window): boolean {
  if (!isSafeInArticleTrigger(el, win)) return false;

  const ariaExpanded = el.getAttribute("aria-expanded");
  const dataState = el.getAttribute("data-state");
  if (ariaExpanded === "true" || dataState === "open") return false;

  const text = (el.textContent || "").trim().replace(/\s+/g, " ");
  const hasExplicitClosedAttr =
    ariaExpanded === "false" ||
    dataState === "closed" ||
    (el.getAttribute("aria-pressed") === "false" && Boolean(el.getAttribute("aria-controls"))) ||
    el.hasAttribute("data-accordion-target") ||
    el.getAttribute("data-bs-toggle") === "collapse" ||
    el.getAttribute("data-toggle") === "collapse";

  if (hasExplicitClosedAttr) {
    if (text.length > 0 && ALREADY_OPEN_OR_ACTION_RE.test(text) && !DISCLOSURE_TEXT_RE.test(text)) {
      return false;
    }
    return true;
  }

  // Custom React/MDX omission & disclosure toggles without aria-expanded/data-state
  if (text.length === 0 || text.length > 110) return false;
  if (/\b(show\s+less|hide|collapse)\b/i.test(text)) return false;
  if (el.getAttribute("aria-pressed") === "true" || el.getAttribute("data-open") === "true") {
    return false;
  }
  // Skip already-expanded downward-chevron disclosures (e.g. `v [...] This part was omitted...`)
  if (/^[v▾▼⌄−–]\s*/i.test(text)) return false;

  // Check if a sibling disclosure panel inside the same wrapper is ALREADY visible & populated
  const parent = el.parentElement;
  if (parent && parent.children.length === 2) {
    const sibling = parent.children[0] === el ? parent.children[1] : parent.children[0];
    if (
      sibling &&
      sibling instanceof HTMLElement &&
      isLiveElementVisible(sibling, win) &&
      (sibling.textContent || "").trim().length > 60 &&
      sibling.getBoundingClientRect().height > 24
    ) {
      return false;
    }
  }

  const svgIcon = el.querySelector("svg");
  const svgClass = svgIcon?.getAttribute("class") || "";
  if (/\brotate-(?:90|180)\b/.test(svgClass)) {
    return false;
  }

  const isButtonLike = el.tagName === "BUTTON" || el.getAttribute("role") === "button";
  if (DISCLOSURE_TEXT_RE.test(text)) {
    if (isButtonLike) return true;
    // Allow clickable div/span omission rows (e.g., `> [...]` styled with cursor:pointer)
    if (!el.querySelector("button, p, article, section")) {
      const cursor = win.getComputedStyle(el).cursor;
      if (cursor === "pointer" || el.hasAttribute("tabindex")) return true;
    }
    return false;
  }

  if (isButtonLike && !ALREADY_OPEN_OR_ACTION_RE.test(text) && text.length <= 90) {
    // Chevron/caret SVG or leading triangle inside an in-article disclosure button
    const hasLeadingChevronGlyph = /^[>▸►▶›+]\s*/.test(text);
    let hasSmallChevronSvg = false;
    if (svgIcon) {
      const sr = svgIcon.getBoundingClientRect();
      hasSmallChevronSvg =
        (sr.width === 0 && sr.height === 0) || (sr.width <= 26 && sr.height <= 26);
    }
    if (hasLeadingChevronGlyph || hasSmallChevronSvg) {
      return true;
    }
  }

  return false;
}

/**
 * Expands ALL safe in-article dropdowns, accordions, `<details>`, Radix `[data-state="closed"]`,
 * and custom omission toggles (e.g. `> [...]` / "More on...") strictly inside `liveRoot`,
 * awaiting React/SPA DOM flushes BEFORE visibility & hidden-node marking runs!
 */
async function expandLiveDisclosures(
  liveRoot: Element,
  win: Window,
  expandDropdowns: boolean,
): Promise<{
  allowedExpandedPanels: Set<Element>;
  restore: () => void;
}> {
  const allowedExpandedPanels = new Set<Element>();
  const openedDetails: HTMLDetailsElement[] = [];
  const clickedTriggers: HTMLElement[] = [];
  const clickedSet = new Set<Element>();

  if (!expandDropdowns) {
    return { allowedExpandedPanels, restore: () => {} };
  }

  const MAX_AUTO_EXPAND = 60;
  let totalExpanded = 0;

  for (let pass = 0; pass < 2; pass++) {
    let clickedThisPass = 0;

    // 1. Open native <details> inside visible active article areas
    for (const det of Array.from(liveRoot.querySelectorAll<HTMLDetailsElement>("details"))) {
      if (det.closest(NAV_CHROME_SELECTOR) || det.closest(FLOATING_POPOVER_SELECTOR)) continue;
      if (!isLiveElementVisible(det, win)) continue;
      if (!det.open) {
        det.open = true;
        openedDetails.push(det);
        totalExpanded += 1;
      }
      allowedExpandedPanels.add(det);
      for (const child of Array.from(det.querySelectorAll("*"))) {
        allowedExpandedPanels.add(child);
      }
    }

    // 2. Discover & expand ARIA, Radix, Bootstrap, and custom React omission toggles inside activeRoot
    const candidateNodes = Array.from(
      liveRoot.querySelectorAll<HTMLElement>(
        "[aria-expanded='false'], [data-state='closed'], [data-accordion-target], [data-bs-toggle='collapse'], [data-toggle='collapse'], button, [role='button'], div, span",
      ),
    );

    for (const trigger of candidateNodes) {
      if (totalExpanded >= MAX_AUTO_EXPAND) break;
      if (clickedSet.has(trigger)) continue;

      // Fast-path filter for generic div/span so huge articles stay instant
      if (
        (trigger.tagName === "DIV" || trigger.tagName === "SPAN") &&
        !trigger.hasAttribute("aria-expanded") &&
        !trigger.hasAttribute("data-state") &&
        trigger.getAttribute("role") !== "button"
      ) {
        const rawText = trigger.textContent || "";
        if (rawText.length === 0 || rawText.length > 120) continue;
        if (!DISCLOSURE_TEXT_RE.test(rawText)) continue;
      }

      if (!isLikelyInArticleDisclosure(trigger, win)) continue;

      const controlsId = trigger.getAttribute("aria-controls");
      const panel = controlsId ? liveRoot.ownerDocument.getElementById(controlsId) : null;
      if (panel && liveRoot.contains(panel) && !panel.closest(NAV_CHROME_SELECTOR)) {
        allowedExpandedPanels.add(panel);
        for (const child of Array.from(panel.querySelectorAll("*"))) {
          allowedExpandedPanels.add(child);
        }
      }

      const nextSiblingBefore = trigger.nextElementSibling;
      const siblingWasHidden =
        nextSiblingBefore instanceof HTMLElement && !isLiveElementVisible(nextSiblingBefore, win);

      try {
        trigger.click();
        clickedSet.add(trigger);
        clickedTriggers.push(trigger);
        totalExpanded += 1;
        clickedThisPass += 1;

        // If clicking opened/mounted an immediate sibling panel (even mid-CSS-transition!), protect it from hidden pruning
        const nextSiblingAfter = trigger.nextElementSibling;
        if (
          nextSiblingAfter instanceof HTMLElement &&
          liveRoot.contains(nextSiblingAfter) &&
          !nextSiblingAfter.closest(NAV_CHROME_SELECTOR) &&
          (siblingWasHidden || nextSiblingAfter !== nextSiblingBefore)
        ) {
          allowedExpandedPanels.add(nextSiblingAfter);
          for (const child of Array.from(nextSiblingAfter.querySelectorAll("*"))) {
            allowedExpandedPanels.add(child);
          }
        }
      } catch {
        // Safe ignore
      }
    }

    if (clickedThisPass === 0) break;
    // Wait for React/Vue/Svelte state flush & CSS transitions before scanning nested disclosures or marking hidden nodes!
    await new Promise((resolve) => win.setTimeout(resolve, pass === 0 ? 240 : 150));
  }

  return {
    allowedExpandedPanels,
    restore: () => {
      // Re-collapse clicked triggers in reverse order (inner nested disclosures first)
      for (let i = clickedTriggers.length - 1; i >= 0; i--) {
        try {
          clickedTriggers[i]!.click();
        } catch {
          // Safe ignore
        }
      }
      for (const det of openedDetails) {
        det.open = false;
      }
    },
  };
}

/**
 * Walks the live DOM (AFTER disclosures have expanded and flushed) to stamp hidden nodes,
 * expanded panels, inner scroll containers, and fixed overlays before cloning.
 */
function markLiveVisibilityAndScrollTraps(
  liveRoot: Element,
  win: Window,
  allowedExpandedPanels: Set<Element>,
): { cleanup: () => void } {
  const touched: Array<{ el: Element; attr: string }> = [];

  const mark = (el: Element, attr: string, val = "1") => {
    el.setAttribute(attr, val);
    touched.push({ el, attr });
  };

  for (const det of Array.from(liveRoot.querySelectorAll<HTMLDetailsElement>("details"))) {
    if (allowedExpandedPanels.has(det)) {
      mark(det, "data-mg-open-details");
    }
  }

  for (const panel of allowedExpandedPanels) {
    if (panel instanceof HTMLElement && panel.tagName !== "DETAILS" && !isLiveElementVisible(panel, win)) {
      mark(panel, "data-mg-expand-panel");
    }
  }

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

    // Mark inner layout wrappers inside the article that carry huge desktop left/right gutters (> 72px)
    // so Exact Visual Snapshot eliminates empty left sidebar offsets while keeping blockquote/list indents intact.
    if (
      el !== liveRoot &&
      (el.tagName === "DIV" ||
        el.tagName === "SECTION" ||
        el.tagName === "MAIN" ||
        el.tagName === "ARTICLE" ||
        el.tagName === "HEADER")
    ) {
      const ml = parseFloat(style.marginLeft) || 0;
      const mr = parseFloat(style.marginRight) || 0;
      const pl = parseFloat(style.paddingLeft) || 0;
      const pr = parseFloat(style.paddingRight) || 0;
      const rect = el.getBoundingClientRect();
      const isWideGridOrFlexShell =
        (style.display === "grid" || style.display === "flex") &&
        rect.width > 820 &&
        rect.height > 180 &&
        Boolean(el.querySelector("p, h1, h2"));
      if (ml > 72 || mr > 72 || pl > 72 || pr > 72) {
        mark(el, "data-mg-reset-gutter");
      }
      if (isWideGridOrFlexShell) {
        mark(el, "data-mg-reset-shell");
      }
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
    cleanup: () => {
      for (const { el, attr } of touched) {
        el.removeAttribute(attr);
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

/**
 * Safely strips chrome/popover nodes from a cloned article while REFUSING to delete any element
 * that holds substantial non-link article prose (prevents ever producing a blank page!).
 */
function safeRemoveChromeNodes(clonedRoot: Element, selector: string): void {
  for (const el of Array.from(clonedRoot.querySelectorAll(selector))) {
    if (el === clonedRoot) continue;
    const paragraphs = el.querySelectorAll("p").length;
    if (paragraphs >= 3) {
      const totalChars = (el.textContent || "").trim().length;
      let linkChars = 0;
      for (const a of Array.from(el.querySelectorAll("a"))) {
        linkChars += (a.textContent || "").trim().length;
      }
      if (totalChars - linkChars >= 350) {
        continue;
      }
    }
    el.remove();
  }
}

function applyCloneCleanup(clone: Element, removeFixed: boolean): void {
  // Remove nodes that were truly hidden on the live page (prevents leaking offscreen SPA routes!)
  for (const hidden of Array.from(clone.querySelectorAll("[data-mg-hidden]"))) {
    if (hidden === clone) continue;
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
      if (fixed === clone) continue;
      if (fixed.querySelectorAll("p").length >= 3 && (fixed.textContent || "").trim().length >= 350) {
        continue;
      }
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

  // 1. Expand ALL safe in-article dropdowns & wait for React/SPA DOM flush BEFORE marking hidden nodes!
  const disclosures = await expandLiveDisclosures(activeRoot, win, options.expandDropdowns);
  let clonedArticle: HTMLElement;
  let visibilityMeta: { cleanup: () => void } | null = null;
  try {
    visibilityMeta = markLiveVisibilityAndScrollTraps(
      activeRoot,
      win,
      disclosures.allowedExpandedPanels,
    );
    clonedArticle = activeRoot.cloneNode(true) as HTMLElement;
    inlineLoadedImages(clonedArticle, activeRoot, doc);
  } finally {
    visibilityMeta?.cleanup();
    disclosures.restore();
  }

  applyCloneCleanup(clonedArticle, true);
  if (options.stripClutter) applyClutterStrip(clonedArticle);
  stripScriptsAndUnsafeAttrs(clonedArticle);

  // Strip nested navigation rails, floating Radix popovers, tooltips, and Tutor dialogs safely
  safeRemoveChromeNodes(clonedArticle, `${NAV_CHROME_SELECTOR}, ${FLOATING_POPOVER_SELECTOR}`);

  // Non-blank fallback safety guard: if cleanup ever emptied the clone on an unusual SPA, restore raw activeRoot prose
  if (
    (clonedArticle.textContent || "").trim().length < 40 &&
    (activeRoot.textContent || "").trim().length >= 80
  ) {
    clonedArticle = activeRoot.cloneNode(true) as HTMLElement;
    inlineLoadedImages(clonedArticle, activeRoot, doc);
    stripScriptsAndUnsafeAttrs(clonedArticle);
  }

  // Strip excessive nested layout widths/margins so Clean Paper Mode has crisp, tight book margins
  for (const box of Array.from(
    clonedArticle.querySelectorAll<HTMLElement>(
      "div, section, main, article, header, footer, figure, p, blockquote",
    ),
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
  *, *::before, *::after {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #fffdf8;
    color: #1f2328;
    font-family: Georgia, Cambria, "Times New Roman", serif;
    font-size: 16.5px;
    line-height: 1.74;
    user-select: text;
  }
  .mg-paper {
    width: 100%;
    max-width: 660px;
    margin: 0 auto;
    padding: 34px 36px 52px;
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

/**
 * Measures the natural reading-column width from leaf prose & media elements inside `activeRoot`
 * using an outlier-resistant percentile so Exact Visual Snapshot ALWAYS gets crisp book-page
 * proportions (typically 620px–780px) with zero sidebar/gutter bloat.
 */
function measureIsolatedArticleWidth(
  activeRoot: HTMLElement,
  doc: Document,
  win: Window,
  realViewportWidth: number,
): { frozenWidth: number; padX: number } {
  const proseWidths: number[] = [];
  const mediaWidths: number[] = [];

  for (const el of Array.from(activeRoot.querySelectorAll("p, blockquote, li, h1, h2, h3"))) {
    if (!isLiveElementVisible(el, win)) continue;
    if (el.closest(NAV_CHROME_SELECTOR) || el.closest(FLOATING_POPOVER_SELECTOR)) continue;
    let w = el.getBoundingClientRect().width;
    if (w < 160) continue;

    if (w > 840 && typeof doc.createRange === "function") {
      try {
        const range = doc.createRange();
        range.selectNodeContents(el);
        const rr = range.getBoundingClientRect();
        if (rr.width >= 160 && rr.width < w) w = rr.width;
      } catch {
        // Ignore in headless environments
      }
    }
    if (w < realViewportWidth * 0.88) {
      proseWidths.push(w);
    }
  }

  for (const el of Array.from(activeRoot.querySelectorAll("table, pre, img, figure"))) {
    if (!isLiveElementVisible(el, win)) continue;
    if (el.closest(NAV_CHROME_SELECTOR) || el.closest(FLOATING_POPOVER_SELECTOR)) continue;
    const w = el.getBoundingClientRect().width;
    if (w >= 260 && w < realViewportWidth * 0.88) {
      mediaWidths.push(w);
    }
  }

  proseWidths.sort((a, b) => a - b);
  mediaWidths.sort((a, b) => a - b);

  let targetCol = 640;
  if (proseWidths.length > 0) {
    // 75th percentile of prose lines avoids narrow captions AND outlier full-bleed banners
    const idx = Math.min(proseWidths.length - 1, Math.floor(proseWidths.length * 0.75));
    targetCol = proseWidths[idx]!;
  } else {
    const rootW = activeRoot.getBoundingClientRect().width;
    if (rootW >= 360 && rootW <= 860) targetCol = rootW;
  }

  // Clamp prose column tightly to comfortable editorial range (540px..740px),
  // expanding up to 840px only if a real data table/code block needs slightly more room.
  let colWidth = Math.max(540, Math.min(740, Math.round(targetCol)));
  if (mediaWidths.length > 0) {
    const widestMedia = mediaWidths[mediaWidths.length - 1]!;
    if (widestMedia > colWidth) {
      colWidth = Math.min(840, Math.round(widestMedia));
    }
  }

  const padX = 36;
  return { frozenWidth: colWidth + padX * 2, padX };
}

/**
 * Wraps the cloned active article in lightweight empty ancestor shells from `<body>` down to
 * `activeRoot.parentElement` (preserving tag names, IDs, classes, and `data-*` attributes so
 * 100% of original site CSS descendant selectors keep matching!) while dropping ALL sidebars,
 * navigation rails, and sibling chrome completely.
 */
function wrapWithAncestorCssShells(
  doc: Document,
  liveActiveRoot: HTMLElement,
  clonedArticle: HTMLElement,
): HTMLElement {
  clonedArticle.setAttribute("data-mg-article-root", "1");

  // Strip any inline layout positioning on the root itself
  clonedArticle.style.removeProperty("width");
  clonedArticle.style.removeProperty("min-width");
  clonedArticle.style.removeProperty("max-width");
  clonedArticle.style.removeProperty("margin");
  clonedArticle.style.removeProperty("margin-left");
  clonedArticle.style.removeProperty("margin-right");
  clonedArticle.style.removeProperty("padding");
  clonedArticle.style.removeProperty("padding-left");
  clonedArticle.style.removeProperty("padding-right");
  clonedArticle.style.removeProperty("transform");

  if (liveActiveRoot === doc.body) {
    return clonedArticle;
  }

  const ancestors: HTMLElement[] = [];
  let curr = liveActiveRoot.parentElement;
  while (curr && curr !== doc.body && curr !== doc.documentElement) {
    ancestors.push(curr);
    curr = curr.parentElement;
  }

  let wrapped: HTMLElement = clonedArticle;
  for (const anc of ancestors) {
    const shell = doc.createElement(anc.tagName.toLowerCase());
    if (anc.id) shell.id = anc.id;
    if (anc.className && typeof anc.className === "string") {
      shell.className = anc.className;
    }
    for (const attr of Array.from(anc.attributes)) {
      if (attr.name.startsWith("data-") && !attr.name.startsWith("data-mg-")) {
        shell.setAttribute(attr.name, attr.value);
      }
    }
    shell.setAttribute("data-mg-shell", "1");
    shell.appendChild(wrapped);
    wrapped = shell;
  }

  return wrapped;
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

  // 1. Expand ALL safe in-article dropdowns strictly inside `activeRoot` & await React flush FIRST!
  const disclosures = await expandLiveDisclosures(activeRoot, win, options.expandDropdowns);
  let clonedArticle: HTMLElement;
  let visibilityMeta: { cleanup: () => void } | null = null;
  let frozenWidth = 712;
  let padX = 36;
  try {
    // 2. Measure true prose column width strictly from leaf prose inside `activeRoot`
    const measured = measureIsolatedArticleWidth(activeRoot, doc, win, realViewportWidth);
    frozenWidth = measured.frozenWidth;
    padX = measured.padX;

    // 3. Stamp hidden nodes, large gutter wrappers & scroll traps strictly inside `activeRoot`
    visibilityMeta = markLiveVisibilityAndScrollTraps(
      activeRoot,
      win,
      disclosures.allowedExpandedPanels,
    );
    clonedArticle = activeRoot.cloneNode(true) as HTMLElement;
    inlineLoadedImages(clonedArticle, activeRoot, doc);
  } finally {
    visibilityMeta?.cleanup();
    disclosures.restore();
  }

  // Unlock inner scroll traps, expand dropdowns, remove floating fixed overlays, nav chrome & popovers safely
  applyCloneCleanup(clonedArticle, true);
  safeRemoveChromeNodes(clonedArticle, `${NAV_CHROME_SELECTOR}, ${FLOATING_POPOVER_SELECTOR}`);

  // Non-blank fallback safety guard: NEVER allow an Exact Visual Snapshot to return an empty page
  if (
    (clonedArticle.textContent || "").trim().length < 40 &&
    (activeRoot.textContent || "").trim().length >= 80
  ) {
    clonedArticle = activeRoot.cloneNode(true) as HTMLElement;
    inlineLoadedImages(clonedArticle, activeRoot, doc);
    stripScriptsAndUnsafeAttrs(clonedArticle);
  }
  for (const gutter of Array.from(clonedArticle.querySelectorAll<HTMLElement>("[data-mg-reset-gutter]"))) {
    gutter.style.removeProperty("width");
    gutter.style.removeProperty("min-width");
    gutter.style.removeProperty("max-width");
    gutter.style.removeProperty("margin-left");
    gutter.style.removeProperty("margin-right");
    gutter.style.removeProperty("padding-left");
    gutter.style.removeProperty("padding-right");
  }
  if (options.stripClutter) applyClutterStrip(clonedArticle);
  stripScriptsAndUnsafeAttrs(clonedArticle);

  for (const a of Array.from(clonedArticle.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href");
    if (href) a.setAttribute("href", absolutizeUrl(href, baseHref));
  }

  const wrappedRoot = wrapWithAncestorCssShells(doc, activeRoot, clonedArticle);

  const { inlineCss, externalLinks } = collectStylesheetText(doc);
  const rootComputed = win.getComputedStyle(activeRoot);
  const bodyComputed = win.getComputedStyle(doc.body);
  const htmlComputed = win.getComputedStyle(doc.documentElement);

  const pickBg = (...vals: Array<string | undefined>): string => {
    for (const v of vals) {
      if (v && v !== "rgba(0, 0, 0, 0)" && v !== "transparent") return v;
    }
    return "#ffffff";
  };
  const pageBg = pickBg(
    rootComputed.backgroundColor,
    bodyComputed.backgroundColor,
    htmlComputed.backgroundColor,
  );
  const pageColor = rootComputed.color || bodyComputed.color || "#1f2328";
  const pageFont = rootComputed.fontFamily || bodyComputed.fontFamily;

  const linkTags = externalLinks
    .map((href) => `<link rel="stylesheet" href="${href.replace(/"/g, "&quot;")}" />`)
    .join("\n");

  const freezeOverrides = `
    *, *::before, *::after {
      box-sizing: border-box !important;
      scroll-behavior: auto !important;
    }
    html {
      width: ${frozenWidth}px !important;
      min-width: ${frozenWidth}px !important;
      max-width: ${frozenWidth}px !important;
      margin: 0 !important;
      padding: 0 !important;
      overflow-x: hidden !important;
      overflow-y: visible !important;
      height: auto !important;
      background-color: ${pageBg} !important;
    }
    body {
      width: ${frozenWidth}px !important;
      min-width: ${frozenWidth}px !important;
      max-width: ${frozenWidth}px !important;
      margin: 0 !important;
      padding: 0 !important;
      height: auto !important;
      min-height: auto !important;
      max-height: none !important;
      overflow: visible !important;
      background-color: ${pageBg} !important;
      color: ${pageColor};
      font-family: ${pageFont};
      user-select: text !important;
    }
    [data-mg-shell="1"] {
      position: static !important;
      display: block !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: none !important;
      margin: 0 !important;
      padding: 0 !important;
      left: auto !important;
      right: auto !important;
      top: auto !important;
      transform: none !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
      background: transparent !important;
    }
    [data-mg-article-root="1"] {
      position: static !important;
      display: block !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: ${frozenWidth}px !important;
      margin: 0 auto !important;
      padding: 36px ${padX}px 56px !important;
      left: auto !important;
      right: auto !important;
      transform: none !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
    }
    [data-mg-reset-gutter="1"] {
      margin-left: 0 !important;
      margin-right: 0 !important;
      padding-left: 0 !important;
      padding-right: 0 !important;
      width: auto !important;
      min-width: 0 !important;
      max-width: 100% !important;
      left: auto !important;
      right: auto !important;
    }
    [data-mg-reset-shell="1"] {
      display: block !important;
      width: 100% !important;
      max-width: 100% !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      padding-left: 0 !important;
      padding-right: 0 !important;
    }
    [data-mg-unlock-scroll] {
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
      overflow-y: visible !important;
    }
    [data-mg-article-root="1"] img,
    [data-mg-article-root="1"] video,
    [data-mg-article-root="1"] table {
      max-width: 100% !important;
    }
  `;

  const bodyClass = doc.body?.className
    ? ` class="${doc.body.className.replace(/"/g, "&quot;")}"`
    : "";
  const htmlClass = doc.documentElement?.className
    ? ` class="${doc.documentElement.className.replace(/"/g, "&quot;")}"`
    : "";

  const bodyInnerHtml =
    activeRoot === doc.body ? wrappedRoot.innerHTML : wrappedRoot.outerHTML;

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
<body${bodyClass}>${bodyInnerHtml}</body>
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
      frozenWidth: 660,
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
