import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MarginaliaBlockDocumentSchema,
  extractBlockPlainText,
  type Block,
  type InlineNode,
} from "@marginalia/shared";
import { extractBlockDocument } from "./irExtractor";

function inlineText(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "text") return n.text;
      if ("children" in n && Array.isArray(n.children)) {
        return inlineText(n.children as InlineNode[]);
      }
      return "";
    })
    .join("");
}

function findBlocks(
  blocks: Block[],
  predicate: (block: Block) => boolean,
): Block[] {
  const out: Block[] = [];
  const visit = (list: Block[]) => {
    for (const block of list) {
      if (predicate(block)) {
        out.push(block);
      }
      if ("children" in block && Array.isArray(block.children)) {
        visit(block.children);
      }
    }
  };
  visit(blocks);
  return out;
}

describe("disclosureExtractor — end-to-end via extractBlockDocument", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.title = "Disclosure Fixtures";
    delete (document.body as { getBoundingClientRect?: unknown })
      .getBoundingClientRect;
    Object.defineProperty(window, "innerWidth", {
      value: 1440,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 900,
      configurable: true,
    });
  });

  it("extracts Lens Academy lazy 'More on the concept of intelligence' disclosure and restores live DOM", async () => {
    document.body.innerHTML = `
      <main>
        <div class="group/callout">
          <div class="relative">
            <div class="pointer-events-none absolute">
              <button
                id="lens-btn"
                type="button"
                aria-expanded="false"
                aria-controls="_r_12o_"
              >
                <span>
                  <span data-immersion-read-aloud-only="">More on the concept of intelligence</span>
                </span>
              </button>
            </div>
            <div style="height: 46.4688px;"></div>
          </div>
        </div>
      </main>
    `;

    const callout = document.querySelector(".group\\/callout")!;
    const button = document.getElementById("lens-btn")!;

    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") === "true";
      if (!expanded) {
        button.setAttribute("aria-expanded", "true");
        const panel = document.createElement("div");
        panel.id = "_r_12o_";
        panel.className = "grid grid-rows-[1fr] opacity-100";
        panel.innerHTML = `
          <div data-cinema-box="true">
            <div class="pb-3">
              <div>
                <div data-segment-index="18">
                  <div class="py-6">
                    <div class="max-w-content mx-auto">
                      <article class="prose">
                        <p>There are other ways to think about intelligence, each highlighting something different.</p>
                        <p>For example, Rationale for a Large Text Compression Benchmark explores the idea of intelligence as the ability to discover patterns in information.</p>
                      </article>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;
        callout.appendChild(panel);
      } else {
        button.setAttribute("aria-expanded", "false");
        document.getElementById("_r_12o_")?.remove();
      }
    });

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    const disclosures = findBlocks(
      doc.blocks,
      (b) => b.type === "disclosure",
    );
    expect(disclosures).toHaveLength(1);
    const d = disclosures[0] as Extract<Block, { type: "disclosure" }>;
    expect(d.defaultOpen).toBe(false);
    expect(inlineText(d.summary)).toContain("More on the concept of intelligence");

    const bodyText = d.children.map((c) => extractBlockPlainText(c)).join(" ");
    expect(bodyText).toContain(
      "There are other ways to think about intelligence, each highlighting something different.",
    );

    // Live DOM restored to closed
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("_r_12o_")).toBeNull();
  });

  it("extracts Bootstrap 5 accordion without stray heading block", async () => {
    document.body.innerHTML = `
      <main>
        <div class="accordion-item">
          <h2 class="accordion-header">
            <button
              type="button"
              data-bs-toggle="collapse"
              data-bs-target="#collapseOne"
              aria-expanded="false"
            >What is scaling?</button>
          </h2>
          <div id="collapseOne" class="accordion-collapse collapse">
            <div class="accordion-body">
              <p>Compute and data grow predictably.</p>
            </div>
          </div>
        </div>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    const disclosures = findBlocks(
      doc.blocks,
      (b) => b.type === "disclosure",
    );
    expect(disclosures).toHaveLength(1);
    const d = disclosures[0] as Extract<Block, { type: "disclosure" }>;
    expect(d.defaultOpen).toBe(false);
    expect(inlineText(d.summary)).toContain("What is scaling?");
    const bodyText = d.children.map((c) => extractBlockPlainText(c)).join(" ");
    expect(bodyText).toContain("Compute and data grow predictably.");

    const headings = findBlocks(doc.blocks, (b) => b.type === "heading");
    expect(
      headings.some((h) => extractBlockPlainText(h).includes("What is scaling?")),
    ).toBe(false);
  });

  it("extracts Chakra / Radix heading-wrapped accordion", async () => {
    document.body.innerHTML = `
      <main>
        <div class="chakra-accordion__item">
          <h2>
            <button type="button" aria-expanded="false" aria-controls="acc-p1">Key lemma</button>
          </h2>
          <div id="acc-p1" hidden>
            <p>Bounded divergence implies stability.</p>
          </div>
        </div>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    const disclosures = findBlocks(
      doc.blocks,
      (b) => b.type === "disclosure",
    );
    expect(disclosures).toHaveLength(1);
    const d = disclosures[0] as Extract<Block, { type: "disclosure" }>;
    expect(d.defaultOpen).toBe(false);
    const bodyText = d.children.map((c) => extractBlockPlainText(c)).join(" ");
    expect(bodyText).toContain("Bounded divergence implies stability.");
  });

  it("extracts Material UI (MUI) accordion with solution variant", async () => {
    document.body.innerHTML = `
      <main>
        <div class="MuiAccordion-root">
          <h3>
            <div role="button" aria-expanded="false" aria-controls="mui-p1">Proof sketch</div>
          </h3>
          <div class="MuiCollapse-root">
            <div id="mui-p1">
              <p>Apply induction on tree depth.</p>
            </div>
          </div>
        </div>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    const disclosures = findBlocks(
      doc.blocks,
      (b) => b.type === "disclosure",
    );
    expect(disclosures).toHaveLength(1);
    const d = disclosures[0] as Extract<Block, { type: "disclosure" }>;
    expect(d.defaultOpen).toBe(false);
    expect(d.variant).toBe("solution");
    const bodyText = d.children.map((c) => extractBlockPlainText(c)).join(" ");
    expect(bodyText).toContain("Apply induction on tree depth.");
  });

  it("extracts Headless UI lazy disclosure (unmounted when closed, no spacer) and restores live DOM", async () => {
    document.body.innerHTML = `
      <main>
        <div id="hui-wrap">
          <button id="hui-btn" type="button" aria-expanded="false" aria-controls="hui-panel">Show derivation</button>
        </div>
      </main>
    `;

    const wrap = document.getElementById("hui-wrap")!;
    const btn = document.getElementById("hui-btn")!;
    btn.addEventListener("click", () => {
      const expanded = btn.getAttribute("aria-expanded") === "true";
      if (!expanded) {
        btn.setAttribute("aria-expanded", "true");
        const panel = document.createElement("div");
        panel.id = "hui-panel";
        panel.innerHTML = `<p>Hidden derivation step.</p>`;
        wrap.appendChild(panel);
      } else {
        btn.setAttribute("aria-expanded", "false");
        document.getElementById("hui-panel")?.remove();
      }
    });

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    const disclosures = findBlocks(
      doc.blocks,
      (b) => b.type === "disclosure",
    );
    expect(disclosures).toHaveLength(1);
    const d = disclosures[0] as Extract<Block, { type: "disclosure" }>;
    expect(d.defaultOpen).toBe(false);
    const bodyText = d.children.map((c) => extractBlockPlainText(c)).join(" ");
    expect(bodyText).toContain("Hidden derivation step.");

    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("hui-panel")).toBeNull();
  });

  it("extracts flat sibling FAQ without duplicate answers or stray headings", async () => {
    document.body.innerHTML = `
      <main>
        <section class="faq">
          <h3><button type="button" aria-expanded="false" aria-controls="faq-1">Q1?</button></h3>
          <div id="faq-1" hidden><p>Answer 1</p></div>
          <h3><button type="button" aria-expanded="false" aria-controls="faq-2">Q2?</button></h3>
          <div id="faq-2" hidden><p>Answer 2</p></div>
        </section>
      </main>
    `;

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    const disclosures = findBlocks(
      doc.blocks,
      (b) => b.type === "disclosure",
    );
    expect(disclosures).toHaveLength(2);

    const d1 = disclosures[0] as Extract<Block, { type: "disclosure" }>;
    const d2 = disclosures[1] as Extract<Block, { type: "disclosure" }>;
    expect(
      d1.children.map((c) => extractBlockPlainText(c)).join(" "),
    ).toContain("Answer 1");
    expect(
      d2.children.map((c) => extractBlockPlainText(c)).join(" "),
    ).toContain("Answer 2");

    // No duplicate standalone Answer 1 / Answer 2 paragraphs
    const topParagraphs = doc.blocks.filter((b) => b.type === "paragraph");
    const topParagraphText = topParagraphs
      .map((p) => extractBlockPlainText(p))
      .join(" ");
    expect(topParagraphText).not.toContain("Answer 1");
    expect(topParagraphText).not.toContain("Answer 2");

    // No stray Q1? / Q2? heading blocks
    const headings = findBlocks(doc.blocks, (b) => b.type === "heading");
    expect(
      headings.some((h) => {
        const t = extractBlockPlainText(h);
        return t.includes("Q1?") || t.includes("Q2?");
      }),
    ).toBe(false);
  });

  it("extracts nested lazy disclosure and restores both outer and inner controls to closed", async () => {
    document.body.innerHTML = `
      <main>
        <div id="outer-wrap">
          <button id="outer-btn" type="button" aria-expanded="false" aria-controls="outer-p">Outer section</button>
        </div>
      </main>
    `;

    const outerWrap = document.getElementById("outer-wrap")!;
    const outerBtn = document.getElementById("outer-btn")!;

    let lastInnerBtn: HTMLButtonElement | null = null;

    outerBtn.addEventListener("click", () => {
      const expanded = outerBtn.getAttribute("aria-expanded") === "true";
      if (!expanded) {
        outerBtn.setAttribute("aria-expanded", "true");
        const outerPanel = document.createElement("div");
        outerPanel.id = "outer-p";
        outerPanel.innerHTML = `
          <p>Outer intro.</p>
          <div id="inner-wrap">
            <button id="inner-btn" type="button" aria-expanded="false" aria-controls="inner-p">Inner proof</button>
          </div>
        `;
        outerWrap.appendChild(outerPanel);

        const innerWrap = outerPanel.querySelector("#inner-wrap")!;
        const innerBtn = outerPanel.querySelector(
          "#inner-btn",
        ) as HTMLButtonElement;
        lastInnerBtn = innerBtn;
        innerBtn.addEventListener("click", () => {
          const innerExpanded =
            innerBtn.getAttribute("aria-expanded") === "true";
          if (!innerExpanded) {
            innerBtn.setAttribute("aria-expanded", "true");
            const innerPanel = document.createElement("div");
            innerPanel.id = "inner-p";
            innerPanel.innerHTML = `<p>Nested proof detail.</p>`;
            innerWrap.appendChild(innerPanel);
          } else {
            innerBtn.setAttribute("aria-expanded", "false");
            document.getElementById("inner-p")?.remove();
          }
        });
      } else {
        outerBtn.setAttribute("aria-expanded", "false");
        document.getElementById("outer-p")?.remove();
      }
    });

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    const topDisclosures = doc.blocks.filter(
      (b): b is Extract<Block, { type: "disclosure" }> =>
        b.type === "disclosure",
    );
    expect(topDisclosures).toHaveLength(1);
    const outer = topDisclosures[0]!;
    expect(outer).toBeDefined();
    expect(outer.defaultOpen).toBe(false);

    const nestedDisclosures = findBlocks(
      outer.children,
      (b) => b.type === "disclosure",
    ) as Array<Extract<Block, { type: "disclosure" }>>;
    expect(nestedDisclosures).toHaveLength(1);
    const inner = nestedDisclosures[0]!;
    expect(inner).toBeDefined();
    expect(inner.defaultOpen).toBe(false);
    expect(
      inner.children.map((c) => extractBlockPlainText(c)).join(" "),
    ).toContain("Nested proof detail.");

    // Both outer and inner restored to closed
    expect(outerBtn.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("outer-p")).toBeNull();
    expect(document.getElementById("inner-p")).toBeNull();
    if (lastInnerBtn) {
      expect((lastInnerBtn as HTMLButtonElement).getAttribute("aria-expanded")).toBe(
        "false",
      );
    }
  });

  it("respects guardrails: skips menu & nav buttons and does not click already-open disclosures", async () => {
    document.body.innerHTML = `
      <main>
        <button id="share-btn" type="button" aria-expanded="false" aria-haspopup="menu" aria-controls="share-menu">Share</button>
        <div id="share-menu" role="menu"><button role="menuitem">Copy link</button></div>

        <nav>
          <button id="nav-btn" type="button" aria-expanded="false" aria-controls="nav-sub">Menu</button>
          <div id="nav-sub"><a href="/a">A</a></div>
        </nav>

        <div>
          <button id="open-btn" type="button" aria-expanded="true" aria-controls="open-panel">Already open note</button>
          <div id="open-panel"><p>Visible body.</p></div>
        </div>
      </main>
    `;

    const shareSpy = vi.fn();
    const navSpy = vi.fn();
    const openSpy = vi.fn();

    document.getElementById("share-btn")!.addEventListener("click", shareSpy);
    document.getElementById("nav-btn")!.addEventListener("click", navSpy);
    document.getElementById("open-btn")!.addEventListener("click", openSpy);

    const doc = await extractBlockDocument(document, window);
    expect(() => MarginaliaBlockDocumentSchema.parse(doc)).not.toThrow();

    expect(shareSpy).toHaveBeenCalledTimes(0);
    expect(navSpy).toHaveBeenCalledTimes(0);
    expect(openSpy).toHaveBeenCalledTimes(0);

    const disclosures = findBlocks(
      doc.blocks,
      (b) => b.type === "disclosure",
    ) as Array<Extract<Block, { type: "disclosure" }>>;

    expect(disclosures.some((d) => inlineText(d.summary).includes("Share"))).toBe(false);
    expect(disclosures.some((d) => inlineText(d.summary).includes("Menu"))).toBe(false);

    const openDisclosure = disclosures.find((d) =>
      inlineText(d.summary).includes("Already open note"),
    );
    expect(openDisclosure).toBeDefined();
    expect(openDisclosure!.defaultOpen).toBe(true);
    expect(
      openDisclosure!.children.map((c) => extractBlockPlainText(c)).join(" "),
    ).toContain("Visible body.");
  });
});
