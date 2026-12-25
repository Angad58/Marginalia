import { describe, expect, it, beforeEach } from "vitest";
import {
  MarginaliaBlockDocumentSchema,
  extractBlockPlainText,
  extractDocumentPlainText,
  findAncestorRevealPath,
  type Block,
} from "@marginalia/shared";
import { extractBlockDocument } from "./irExtractor";

function mockRect(el: Element, rect: Partial<DOMRect>) {
  el.getBoundingClientRect = () =>
    ({
      x: rect.left ?? 0,
      y: rect.top ?? 0,
      left: rect.left ?? 0,
      top: rect.top ?? 0,
      width: rect.width ?? 0,
      height: rect.height ?? 0,
      right: (rect.left ?? 0) + (rect.width ?? 0),
      bottom: (rect.top ?? 0) + (rect.height ?? 0),
      toJSON: () => ({}),
    }) as DOMRect;
}

describe("irExtractor — Marginalia Document IR v1", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete (document.body as { getBoundingClientRect?: unknown }).getBoundingClientRect;
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
  });

  it("extracts Lens Academy multi-excerpt scope, zero-height closed omissions, anchor:block links, tweet card, and filters audio/dialog controls", async () => {
    document.title = "AI timelines | 1.4 AI timelines | Lens Academy";
    document.body.innerHTML = `
      <div id="root">
        <div class="viewer-layout-root outline-none">
          <header role="banner">
            <button aria-haspopup="dialog" aria-label="Search across Lens Academy">Search</button>
            <button aria-haspopup="dialog" aria-label="Speed: 1.5×">1.5×</button>
            <button aria-haspopup="dialog" aria-label="Reading settings">Settings</button>
          </header>
          <main class="w-full min-w-0 flex flex-1 flex-col">
            <div class="viewer-balanced-content">
              <div data-testid="module-content-fade">
                <div data-lens-anchor-scope="true" class="py-8 px-2">
                  <div class="flex items-center gap-4 w-full">
                    <div class="flex-1 border-t"></div>
                    <h1 class="outline-none">AI timelines</h1>
                    <div class="flex-1 border-t"></div>
                  </div>
                  <div class="excerpt-source-bar" data-pinned="false">Quickly, There’s No Time · TheZvi</div>
                  <div data-segment-index="0">
                    <article class="excerpt-body">
                      <p>In response <a href="https://thezvi.substack.com/p/ai-r-and-d" target="_blank"><strong>to the METR report</strong><span class="sr-only"> (opens in a new tab)</span></a>, many people updated timelines.</p>
                      <p><img alt="Timelines chart" src="/attachments/timelines.png" width="640" height="360" /></p>
                    </article>
                  </div>
                  <div data-segment-index="1">
                    <div data-lens-collapsible="true" class="mb-4">
                      <div class="sticky">
                        <button aria-expanded="false"><span>[...]</span></button>
                      </div>
                      <div class="grid grid-rows-[0fr]" data-collapsible="closed">
                        <div class="min-h-0 overflow-clip">
                          <article class="excerpt-body">
                            <h4 data-lens-block-anchor="table-of-contents" id="table-of-contents">Table of Contents</h4>
                            <ol>
                              <li><a href="anchor:block:the-latest-update-and">The Latest Update and Current Situation</a></li>
                              <li><a href="#safety-limiting-factor">Safety Is a Limiting Factor</a></li>
                            </ol>
                            <h4 data-lens-block-anchor="the-latest-update-and" id="the-latest-update-and-current-situation">The Latest Update and Current Situation</h4>
                            <p>There is a substantial chance of SAR in 2027.</p>
                            <h4 data-lens-block-anchor="safety-limiting" id="safety-limiting-factor">Safety Is a Limiting Factor</h4>
                            <p>Alignment remains critical.</p>
                          </article>
                          <button data-immersion-read="true"><span>— End of omitted text —</span></button>
                        </div>
                      </div>
                    </div>
                    <article class="excerpt-body">
                      <p>Second excerpt continues after the omission.</p>
                      <blockquote class="not-prose">
                        <p>Quote from researchers on recursive self-improvement.</p>
                      </blockquote>
                      <div class="tweet-card" data-tweet-id="2122772031381094852">
                        <p><strong>Sof</strong> @schisofrenia: Intelligence is patching failure modes.</p>
                        <a href="https://x.com/schisofrenia/status/2122772031381094852">View post</a>
                      </div>
                    </article>
                  </div>
                  <div data-testid="mark-complete-controls">
                    <button>Mark section complete</button>
                  </div>
                  <p>Anything wrong with this page? <button data-attr="feedback-open">Submit feedback</button></p>
                </div>
              </div>
            </div>
          </main>
          <div class="immersion-dock">
            <button aria-haspopup="dialog" aria-label="Playback speed">1.5×</button>
          </div>
        </div>
      </div>
    `;

    // Give layout rects, with the closed omission panel strictly 0px height!
    const root = document.getElementById("root")!;
    mockRect(document.body, { left: 0, top: 0, width: 1440, height: 900 });
    mockRect(root, { left: 0, top: 0, width: 1440, height: 900 });
    const scope = document.querySelector("[data-lens-anchor-scope='true']")!;
    mockRect(scope, { left: 320, top: 60, width: 760, height: 820 });
    for (const el of Array.from(scope.querySelectorAll("*"))) {
      if (el.closest("[data-collapsible='closed']")) {
        mockRect(el, { left: 340, top: 200, width: 700, height: 0 });
      } else {
        mockRect(el, { left: 340, top: 100, width: 700, height: 48 });
      }
    }

    let endOmittedClicks = 0;
    for (const btn of Array.from(document.querySelectorAll("button"))) {
      if (btn.textContent?.includes("End of omitted text")) {
        btn.addEventListener("click", () => {
          endOmittedClicks += 1;
        });
      }
    }

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    expect(parsed.title).toBe("AI timelines");
    expect(parsed.irVersion).toBe(1);

    const fullText = extractDocumentPlainText(parsed);
    // Both excerpts captured (not isolated to a single <article class="excerpt-body">)
    expect(fullText).toContain("many people updated timelines.");
    expect(fullText).toContain("Second excerpt continues after the omission.");
    // Zero-height closed omission panel extracted cleanly
    expect(fullText).toContain("There is a substantial chance of SAR in 2027.");
    // Noise & footer controls stripped
    expect(fullText).not.toContain("(opens in a new tab)");
    expect(fullText).not.toContain("End of omitted text");
    expect(fullText).not.toContain("Mark section complete");
    expect(fullText).not.toContain("Submit feedback");
    expect(fullText).not.toContain("Reading settings");
    expect(fullText).not.toContain("Quickly, There’s No Time · TheZvi");
    expect(endOmittedClicks).toBe(0);

    // Image registered in assets
    const assetValues = Object.values(parsed.assets);
    expect(assetValues.length).toBe(1);
    expect(assetValues[0]!.originalUrl).toContain("/attachments/timelines.png");

    // Disclosure block emitted with variant="omission" and defaultOpen=false
    const disclosure = parsed.blocks.find((b) => b.type === "disclosure");
    expect(disclosure).toBeDefined();
    if (disclosure?.type === "disclosure") {
      expect(disclosure.variant).toBe("omission");
      expect(disclosure.defaultOpen).toBe(false);
      // Verify TOC internal links inside disclosure resolved to headings inside the disclosure
      const tocList = disclosure.children.find((b) => b.type === "list");
      expect(tocList).toBeDefined();
      if (tocList?.type === "list") {
        const firstLink = tocList.items[0]?.inlines?.find((n) => n.type === "link");
        const secondLink = tocList.items[1]?.inlines?.find((n) => n.type === "link");
        expect(firstLink?.type).toBe("link");
        expect(secondLink?.type).toBe("link");
        if (firstLink?.type === "link" && secondLink?.type === "link") {
          expect(firstLink.targetKind).toBe("internal");
          expect(firstLink.targetBlockId).toBeTruthy();
          expect(secondLink.targetKind).toBe("internal");
          expect(secondLink.targetBlockId).toBeTruthy();
          // Reveal path locates the enclosing disclosure for internal jump!
          const reveal = findAncestorRevealPath(parsed.blocks, firstLink.targetBlockId!);
          expect(reveal.disclosureIds).toEqual([disclosure.id]);
        }
      }
    }

    // Tweet card captured as raw-fragment
    const rawFrag = parsed.blocks.find((b) => b.type === "raw-fragment");
    expect(rawFrag).toBeDefined();
    if (rawFrag?.type === "raw-fragment") {
      expect(rawFrag.fallbackText).toContain("Intelligence is patching failure modes.");
    }
  });

  it("extracts Substack footnotes, captions, images, callouts, and task lists", async () => {
    document.head.innerHTML = `<meta name="author" content="Jane Researcher" /><meta property="og:site_name" content="Substack" />`;
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Notes on Scaling</h1>
          <p>Empirical scaling laws hold across orders of magnitude<a class="footnote-anchor" href="#footnote-1">1</a>.</p>
          <figure>
            <img src="https://cdn.example.com/compute-curve.webp" alt="Compute scaling curve" width="800" height="450" />
            <figcaption>Figure 1: Compute vs. loss</figcaption>
          </figure>
          <div class="callout warning">
            <div class="callout-title">Caveat</div>
            <p>Data bottlenecks may shift exponents.</p>
          </div>
          <ul>
            <li><input type="checkbox" checked /> Verify dataset deduplication</li>
            <li><input type="checkbox" /> Benchmark inference latency</li>
          </ul>
          <div class="footnote" data-component-name="FootnoteToDOM">
            <a class="footnote-number" id="footnote-1" href="#footnote-anchor-1">1</a>
            <div class="footnote-content"><p>See Kaplan et al. (2020) for details.</p></div>
          </div>
        </article>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    expect(parsed.byline).toBe("Jane Researcher");
    expect(parsed.siteName).toBe("Substack");
    expect(parsed.footnotes["footnote-1"]).toBeDefined();
    expect(extractBlockPlainText(parsed.footnotes["footnote-1"]![0]!)).toContain("Kaplan et al.");

    const p = parsed.blocks.find((b) => b.type === "paragraph");
    expect(p?.type === "paragraph" && p.inlines.some((n) => n.type === "footnote-ref" && n.footnoteId === "footnote-1")).toBe(true);

    const img = parsed.blocks.find((b) => b.type === "image");
    expect(img?.type).toBe("image");
    if (img?.type === "image") {
      expect(img.caption).toBe("Figure 1: Compute vs. loss");
      expect(parsed.assets[img.assetId]?.originalUrl).toBe("https://cdn.example.com/compute-curve.webp");
    }

    const callout = parsed.blocks.find((b) => b.type === "callout");
    expect(callout?.type === "callout" && callout.tone === "warning" && callout.title === "Caveat").toBe(true);

    const list = parsed.blocks.find((b) => b.type === "list");
    expect(list?.type === "list" && list.items[0]?.checked === true && list.items[1]?.checked === false).toBe(true);
  });

  it("extracts Wikipedia tables, KaTeX inline/display math, and code blocks", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Transformer Architecture</h1>
          <p>Attention weights use <span class="katex"><span class="katex-mathml"><math><semantics><mi>d</mi><annotation encoding="application/x-tex">d_k</annotation></semantics></math></span><span class="katex-html">dk</span></span> scaling.</p>
          <span class="katex-display"><span class="katex"><span class="katex-mathml"><math display="block"><semantics><mrow><mi>A</mi></mrow><annotation encoding="application/x-tex">\\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V</annotation></semantics></math></span></span></span>
          <table>
            <caption>Model Parameters</caption>
            <thead><tr><th>Model</th><th>Layers</th></tr></thead>
            <tbody><tr><td>Base</td><td><strong>12</strong></td></tr></tbody>
          </table>
          <pre><code class="language-python">def attn(q, k, v):
    return q @ k.T</code></pre>
        </article>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    const p = parsed.blocks.find((b) => b.type === "paragraph");
    expect(p?.type === "paragraph" && p.inlines.some((n) => n.type === "inline-math" && n.tex === "d_k")).toBe(true);

    const math = parsed.blocks.find((b) => b.type === "math");
    expect(math?.type === "math" && math.tex?.includes("softmax")).toBe(true);

    const table = parsed.blocks.find((b) => b.type === "table");
    expect(table?.type === "table").toBe(true);
    if (table?.type === "table") {
      expect(table.caption).toBe("Model Parameters");
      expect(table.headers[0]?.[0]?.[0]).toMatchObject({ type: "text", text: "Model" });
      expect(table.rows[0]?.[1]?.[0]).toMatchObject({ type: "text", text: "12", marks: ["bold"] });
    }

    const code = parsed.blocks.find((b) => b.type === "code");
    expect(code?.type === "code" && code.language === "python" && code.code.includes("def attn")).toBe(true);
  });

  it("extracts ARIA tabs (including hidden inactive panels), lazy Radix accordions, SVG figures with CSS vars, columns, and iframe raw-fragments", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Interactive Components</h1>
          <div id="tabs-wrap">
            <div role="tablist">
              <button role="tab" id="tab-py" aria-selected="true" aria-controls="panel-py">Python</button>
              <button role="tab" id="tab-rs" aria-selected="false" aria-controls="panel-rs">Rust</button>
            </div>
            <div role="tabpanel" id="panel-py"><p>Python snippet explanation.</p></div>
            <div role="tabpanel" id="panel-rs" hidden><p>Rust zero-cost explanation.</p></div>
          </div>

          <div id="lazy-radix">
            <button data-state="closed">Show lazy proof</button>
            <div id="lazy-panel"></div>
          </div>

          <svg id="test-svg" width="220" height="120" viewBox="0 0 220 120" aria-label="Scaling diagram" onload="alert('xss')">
            <rect x="10" y="10" width="200" height="100" fill="var(--brand-accent)" stroke="currentColor"></rect>
          </svg>

          <div data-columns="2" class="mg-columns">
            <div><p>Left column observation about compute.</p></div>
            <div><p>Right column observation about algorithms.</p></div>
          </div>

          <iframe src="https://www.youtube.com/embed/demo123" title="Keynote Video" height="360"></iframe>
        </article>
      </main>
    `;

    // Wire lazy Radix button that mounts content when clicked
    const lazyBtn = document.querySelector("#lazy-radix button")!;
    const lazyPanel = document.getElementById("lazy-panel")!;
    lazyBtn.addEventListener("click", () => {
      const closed = lazyBtn.getAttribute("data-state") === "closed";
      lazyBtn.setAttribute("data-state", closed ? "open" : "closed");
      lazyPanel.innerHTML = closed ? "<p>Lazily mounted proof body.</p>" : "";
    });

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    // Tabs
    const tabs = parsed.blocks.find((b) => b.type === "tabs");
    expect(tabs?.type).toBe("tabs");
    if (tabs?.type === "tabs") {
      expect(tabs.defaultTabId).toBe("tab-py");
      expect(tabs.tabs).toHaveLength(2);
      expect(extractBlockPlainText(tabs.tabs[1]!.children[0]!)).toContain("Rust zero-cost explanation.");
    }

    // Lazy Radix restored cleanly and content extracted
    expect(lazyBtn.getAttribute("data-state")).toBe("closed");
    const disc = parsed.blocks.find((b) => b.type === "disclosure");
    expect(disc?.type === "disclosure" && extractBlockPlainText(disc).includes("Lazily mounted proof body.")).toBe(true);

    // SVG figure sanitized & event handler stripped
    const svgFig = parsed.blocks.find((b) => b.type === "svg-figure");
    expect(svgFig?.type).toBe("svg-figure");
    if (svgFig?.type === "svg-figure") {
      expect(svgFig.svgMarkup).not.toContain("onload");
      expect(svgFig.svgMarkup).not.toContain("<script");
      expect(svgFig.fallbackText).toBe("Scaling diagram");
    }

    // Columns
    const cols = parsed.blocks.find((b) => b.type === "columns");
    expect(cols?.type === "columns" && cols.columns.length === 2).toBe(true);

    // Iframe raw-fragment
    const iframeFrag = parsed.blocks.find(
      (b): b is Extract<Block, { type: "raw-fragment" }> => b.type === "raw-fragment",
    );
    expect(iframeFrag?.fallbackText).toBe("Keynote Video");
    expect(iframeFrag?.intrinsicHeight).toBe(360);
  });

  it("never produces a blank document when Tailwind outline-none and Shadcn group/sidebar-wrapper wrap the page", async () => {
    document.body.innerHTML = `
      <div class="group/sidebar-wrapper flex min-h-svh w-full outline-none">
        <aside class="w-64"><nav><a href="#nav1">Course Nav</a></nav></aside>
        <main class="flex-1 outline-none">
          <div class="max-w-2xl mx-auto outline-none">
            <h1>The Three AI Pills</h1>
            <p>Most people have not noticed how quickly frontier coding agents improved.</p>
            <p>This prose must never be wiped out by outline or sidebar class selectors.</p>
          </div>
        </main>
      </div>
    `;

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    expect(parsed.blocks.length).toBeGreaterThanOrEqual(2);
    const text = extractDocumentPlainText(parsed);
    expect(text).toContain("frontier coding agents improved");
    expect(text).not.toContain("Course Nav");
  });

  it("strips or neutralizes unsafe javascript:, data:, and vbscript: link hrefs during extraction", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Security Check</h1>
          <p>
            <a href="javascript:alert(1)">JS Link</a>
            <a href="data:text/html,<script>alert(1)</script>">Data Link</a>
            <a href="vbscript:msgbox(1)">VBS Link</a>
            <a href="HTTPS://Example.COM/safe?a=1&amp;b=2">Safe Link</a>
          </p>
        </article>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    const p = doc.blocks.find((b) => b.type === "paragraph");
    expect(p?.type).toBe("paragraph");
    if (p?.type === "paragraph") {
      const links = p.inlines.filter((n) => n.type === "link");
      for (const link of links) {
        if (link.type === "link") {
          expect(link.href.trim().toLowerCase()).not.toMatch(/^(?:javascript|data|vbscript):/);
        }
      }
      const safeLink = links.find((n) => n.type === "link" && n.href.includes("Example.COM") || (n.type === "link" && n.href.includes("example.com")));
      expect(safeLink).toBeDefined();
      if (safeLink?.type === "link") {
        expect(safeLink.targetKind).toBe("external");
      }
      const text = p.inlines.map((n) => (n.type === "text" ? n.text : "")).join(" ");
      expect(text).toContain("JS Link");
      expect(text).toContain("Data Link");
      expect(text).toContain("VBS Link");
    }
  });

  it("preserves outer <a> links and formatting marks on direct inline elements inside <div> containers and <li> with nested lists", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Inline Preservation</h1>
          <div class="prose-box">
            <strong>Bold lead</strong> and <a href="https://example.org/docs"><em>External</em> link</a> and <code>inlineCode()</code>.
          </div>
          <ul>
            <li>
              <a href="https://example.org/item"><strong>Parent item link</strong></a>
              <ul>
                <li>Child item</li>
              </ul>
            </li>
          </ul>
        </article>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    const p = parsed.blocks.find((b) => b.type === "paragraph");
    expect(p?.type).toBe("paragraph");
    if (p?.type === "paragraph") {
      expect(p.inlines.some((n) => n.type === "text" && n.text === "Bold lead" && n.marks?.includes("bold"))).toBe(true);
      const link = p.inlines.find((n) => n.type === "link");
      expect(link?.type).toBe("link");
      if (link?.type === "link") {
        expect(link.href).toBe("https://example.org/docs");
        expect(link.targetKind).toBe("external");
        expect(link.children.some((c) => c.type === "text" && c.text === "External" && c.marks?.includes("italic"))).toBe(true);
      }
      expect(p.inlines.some((n) => n.type === "text" && n.text === "inlineCode()" && n.marks?.includes("code"))).toBe(true);
    }

    const list = parsed.blocks.find((b) => b.type === "list");
    expect(list?.type).toBe("list");
    if (list?.type === "list") {
      const firstItem = list.items[0];
      expect(firstItem?.inlines).toBeDefined();
      const liLink = firstItem?.inlines?.find((n) => n.type === "link");
      expect(liLink?.type).toBe("link");
      if (liLink?.type === "link") {
        expect(liLink.href).toBe("https://example.org/item");
        expect(liLink.children.some((c) => c.type === "text" && c.text === "Parent item link" && c.marks?.includes("bold"))).toBe(true);
      }
      expect(firstItem?.children.some((c) => c.type === "list")).toBe(true);
    }
  });

  it("promotes <p><svg>...</svg></p> diagrams to svg-figure blocks and resolves/clears inline style var(--...) overrides", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Diagram Article</h1>
          <p>
            <svg id="p-diagram" width="240" height="140" viewBox="0 0 240 140" aria-label="Architecture diagram">
              <defs>
                <linearGradient id="g">
                  <stop offset="0%" style="stop-color: var(--stop-c)" />
                </linearGradient>
                <filter id="f">
                  <feFlood style="flood-color: var(--flood-c)" />
                </filter>
              </defs>
              <rect id="rect-resolved" x="10" y="10" width="100" height="60" fill="var(--brand-fill)" style="fill: var(--brand-fill); stroke: var(--brand-stroke)" />
              <path id="path-unresolved" d="M0 0 L50 50" style="fill: var(--missing-fill); color: var(--missing-color)" />
            </svg>
          </p>
        </article>
      </main>
    `;

    const origGetComputedStyle = window.getComputedStyle.bind(window);
    const spy = (el: Element, pseudoElt?: string | null) => {
      const base = origGetComputedStyle(el, pseudoElt);
      if (el.id === "rect-resolved") {
        return new Proxy(base, {
          get(target, prop, receiver) {
            if (prop === "getPropertyValue") {
              return (name: string) => {
                if (name === "fill") return "rgb(17, 85, 204)";
                if (name === "stroke") return "rgb(10, 20, 30)";
                return target.getPropertyValue(name);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
      }
      return base;
    };
    window.getComputedStyle = spy as typeof window.getComputedStyle;

    try {
      const doc = await extractBlockDocument(document, window);
      const parsed = MarginaliaBlockDocumentSchema.parse(doc);

      const svgFig = parsed.blocks.find((b) => b.type === "svg-figure");
      expect(svgFig?.type).toBe("svg-figure");
      if (svgFig?.type === "svg-figure") {
        expect(svgFig.fallbackText).toBe("Architecture diagram");
        expect(svgFig.viewBox).toBe("0 0 240 140");
        // Resolved inline style vars updated so style="fill: var(--...)" no longer overrides fill/stroke
        expect(svgFig.svgMarkup).toContain("rgb(17, 85, 204)");
        expect(svgFig.svgMarkup).toContain("rgb(10, 20, 30)");
        expect(svgFig.svgMarkup).not.toContain("var(--brand-fill)");
        expect(svgFig.svgMarkup).not.toContain("var(--brand-stroke)");
        // Unresolved vars removed/fallback-normalized from inline style
        expect(svgFig.svgMarkup).not.toContain("var(--missing-fill)");
        expect(svgFig.svgMarkup).not.toContain("var(--missing-color)");
        expect(svgFig.svgMarkup).not.toContain("var(--stop-c)");
        expect(svgFig.svgMarkup).not.toContain("var(--flood-c)");
        expect(svgFig.svgMarkup).toContain("currentColor");
      }
    } finally {
      window.getComputedStyle = origGetComputedStyle;
    }
  });

  it("does not degrade activeRoot with 0x0 bounding rect to raw-fragment when child prose has non-zero rects", async () => {
    document.body.innerHTML = `
      <h1>Zero-Rect Body Title</h1>
      <p id="p1">First paragraph with rendered geometry even though body rect is zero.</p>
      <p id="p2">Second paragraph with rendered geometry.</p>
    `;

    // body keeps default 0x0 rect, while child <p> and <h1> have non-zero layout rects
    mockRect(document.body, { left: 0, top: 0, width: 0, height: 0 });
    mockRect(document.querySelector("h1")!, { left: 20, top: 20, width: 600, height: 40 });
    mockRect(document.getElementById("p1")!, { left: 20, top: 70, width: 600, height: 24 });
    mockRect(document.getElementById("p2")!, { left: 20, top: 100, width: 600, height: 24 });

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    expect(parsed.blocks.some((b) => b.type === "raw-fragment")).toBe(false);
    expect(parsed.blocks.some((b) => b.type === "heading")).toBe(true);
    const paragraphs = parsed.blocks.filter((b) => b.type === "paragraph");
    expect(paragraphs).toHaveLength(2);
    expect(extractDocumentPlainText(parsed)).toContain("First paragraph with rendered geometry");
  });

  it("preserves direct semantic disclosure panels (ul, ol, blockquote, pre, table) instead of flattening childNodes", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Semantic Disclosure Panels</h1>
          <div>
            <button aria-expanded="false">Show checklist</button>
            <ul hidden>
              <li>Item alpha</li>
              <li>Item beta</li>
            </ul>
          </div>
          <div>
            <button aria-expanded="false">Show quote</button>
            <blockquote style="display: none"><p>Quoted wisdom inside disclosure.</p></blockquote>
          </div>
          <div>
            <button aria-expanded="false">Show snippet</button>
            <pre hidden><code class="language-ts">const n = 42;</code></pre>
          </div>
          <div>
            <button aria-expanded="false">Show table</button>
            <table hidden>
              <thead><tr><th>Key</th><th>Val</th></tr></thead>
              <tbody><tr><td>A</td><td>1</td></tr></tbody>
            </table>
          </div>
        </article>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);
    const disclosures = parsed.blocks.filter(
      (b): b is Extract<Block, { type: "disclosure" }> => b.type === "disclosure",
    );

    expect(disclosures).toHaveLength(4);
    expect(disclosures[0]!.children[0]?.type).toBe("list");
    expect(disclosures[1]!.children[0]?.type).toBe("blockquote");
    expect(disclosures[2]!.children[0]?.type).toBe("code");
    expect(disclosures[3]!.children[0]?.type).toBe("table");
  });

  it("excludes headings inside harvested footnotes from document outline", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Main Article Heading</h1>
          <p>Body claim with note<a href="#fn-1" role="doc-noteref">1</a>.</p>
          <h2>Main Section Heading</h2>
          <p>More prose.</p>
          <section class="footnotes">
            <ol>
              <li id="fn-1">
                <h3>Footnote Subheading Should Not Be In Outline</h3>
                <p>Footnote detail text.</p>
              </li>
            </ol>
          </section>
        </article>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    const parsed = MarginaliaBlockDocumentSchema.parse(doc);

    expect(parsed.footnotes["fn-1"]).toBeDefined();
    expect(parsed.footnotes["fn-1"]!.some((b) => b.type === "heading")).toBe(true);
    const outlineLabels = parsed.outline.map((o) => o.label);
    expect(outlineLabels).toContain("Main Article Heading");
    expect(outlineLabels).toContain("Main Section Heading");
    expect(outlineLabels).not.toContain("Footnote Subheading Should Not Be In Outline");
  });
});
