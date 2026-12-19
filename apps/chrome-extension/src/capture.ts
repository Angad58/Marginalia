import { Readability } from "@mozilla/readability";
import DOMPurify from "dompurify";
import type { ClipPayload } from "@marginalia/shared";

export interface CaptureOptions {
  captureMode: "exact" | "clean-paper";
  stripClutter: boolean;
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
      // Cross-origin stylesheet — keep its absolute <link> href so WebView2 loads it cleanly
      if (sheet.href) {
        externalLinks.push(sheet.href);
      }
    }
  }

  return { inlineCss: chunks.join("\n"), externalLinks };
}

function inlineLoadedImages(root: Document, liveDoc: Document): void {
  const liveImgs = Array.from(liveDoc.querySelectorAll("img"));
  const clonedImgs = Array.from(root.querySelectorAll("img"));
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

    // Inline small/medium accessible images so offline reading works cleanly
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
      // Tainted cross-origin canvas — absolute URL already preserved above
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
      // Ignore unsupported selector edge cases
    }
  }
}

function buildCleanPaperHtml(doc: Document, stripClutter: boolean): { title: string; html: string } {
  const clone = doc.cloneNode(true) as Document;
  if (stripClutter) applyClutterStrip(clone);
  stripScriptsAndUnsafeAttrs(clone);

  const reader = new Readability(clone);
  const parsed = reader.parse();
  const title = (parsed?.title || doc.title || "Clipped Article").trim();
  const rawBody = parsed?.content || clone.body?.innerHTML || "";
  const safeBody = DOMPurify.sanitize(rawBody, {
    USE_PROFILES: { html: true },
  });

  const byline = parsed?.byline ? `<p class="mg-byline">${DOMPurify.sanitize(parsed.byline)}</p>` : "";
  const host = (() => {
    try {
      return new URL(doc.location.href).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<base href="${doc.location.href}" />
<title>${DOMPurify.sanitize(title)}</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: #fffdf8;
    color: #1f2328;
    font-family: Georgia, Cambria, "Times New Roman", serif;
    font-size: 17.5px;
    line-height: 1.8;
  }
  .mg-paper {
    max-width: 640px;
    margin: 0 auto;
    padding: 64px 58px 72px;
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
    margin: 0 0 10px;
    color: #1f2328;
  }
  .mg-byline {
    font-family: "Segoe UI Variable", "Segoe UI", sans-serif;
    font-size: 13px;
    color: #6b655c;
    margin: 0 0 28px;
    padding-bottom: 18px;
    border-bottom: 1px solid rgba(78, 66, 48, 0.14);
  }
  p { margin: 0 0 18px; }
  h2, h3, h4 { margin: 28px 0 12px; line-height: 1.35; }
  img { max-width: 100%; height: auto; border-radius: 6px; margin: 16px 0; display: block; }
  blockquote {
    margin: 20px 0;
    padding: 12px 18px;
    border-left: 3px solid #b84430;
    background: rgba(184, 68, 48, 0.08);
    font-style: italic;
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
</style>
</head>
<body>
  <article class="mg-paper">
    <div class="mg-kicker">${DOMPurify.sanitize(host || "Clipped Article")}</div>
    <h1 class="mg-title">${DOMPurify.sanitize(title)}</h1>
    ${byline}
    <div class="mg-article-body">${safeBody}</div>
  </article>
</body>
</html>`;

  return { title, html };
}

function buildExactVisualHtml(
  doc: Document,
  stripClutter: boolean,
): { title: string; html: string; frozenWidth: number } {
  const frozenWidth = Math.max(760, Math.min(1200, Math.round(doc.documentElement.clientWidth || 980)));
  const title = (doc.title || "Clipped Webpage").trim();
  const baseHref = doc.location.href;

  const clone = doc.cloneNode(true) as Document;
  if (stripClutter) applyClutterStrip(clone);
  inlineLoadedImages(clone, doc);
  stripScriptsAndUnsafeAttrs(clone);

  // Absolutize hyperlinks
  for (const a of Array.from(clone.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href");
    if (href) a.setAttribute("href", absolutizeUrl(href, baseHref));
  }

  const { inlineCss, externalLinks } = collectStylesheetText(doc);
  const bodyComputed = window.getComputedStyle(doc.body);
  const htmlComputed = window.getComputedStyle(doc.documentElement);

  const linkTags = externalLinks
    .map((href) => `<link rel="stylesheet" href="${href.replace(/"/g, "&quot;")}" />`)
    .join("\n");

  // Preserve exact Chrome visual look, dark/light background, and custom fonts while disabling scroll traps
  const freezeOverrides = `
    html, body {
      width: ${frozenWidth}px !important;
      min-width: ${frozenWidth}px !important;
      max-width: ${frozenWidth}px !important;
      height: auto !important;
      min-height: auto !important;
      overflow: visible !important;
      background-color: ${bodyComputed.backgroundColor && bodyComputed.backgroundColor !== "rgba(0, 0, 0, 0)" ? bodyComputed.backgroundColor : htmlComputed.backgroundColor || "#ffffff"};
      color: ${bodyComputed.color || "#1f2328"};
      font-family: ${bodyComputed.fontFamily};
    }
    [style*="position: fixed"], [style*="position:fixed"] {
      position: static !important;
    }
  `;

  const bodyHtml = clone.body ? clone.body.innerHTML : "";
  const bodyClass = clone.body?.className ? ` class="${clone.body.className.replace(/"/g, "&quot;")}"` : "";
  const htmlClass = clone.documentElement?.className
    ? ` class="${clone.documentElement.className.replace(/"/g, "&quot;")}"`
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
<body${bodyClass}>${bodyHtml}</body>
</html>`;

  return { title, html, frozenWidth };
}

export function captureCurrentPage(options: CaptureOptions): ClipPayload {
  if (options.captureMode === "clean-paper") {
    const { title, html } = buildCleanPaperHtml(document, options.stripClutter);
    return {
      title,
      sourceUrl: document.location.href,
      captureMode: "clean-paper",
      clutterStripped: options.stripClutter,
      frozenWidth: 760,
      html,
      assets: {},
    };
  }

  const { title, html, frozenWidth } = buildExactVisualHtml(document, options.stripClutter);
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
