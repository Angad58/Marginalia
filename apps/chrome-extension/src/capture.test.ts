import { beforeEach, describe, expect, it } from "vitest";
import { captureCurrentPage } from "./capture";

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

describe("Chrome Extension SPA Capture Engine", () => {
  beforeEach(() => {
    document.title = "Dashboard | Lens Academy";
    Object.defineProperty(window, "innerWidth", { value: 1920, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 1000, configurable: true });
    Object.defineProperty(document.documentElement, "clientWidth", {
      value: 1920,
      configurable: true,
    });

    document.body.innerHTML = `
      <div id="app-shell" style="display:flex; height:1000px; overflow:hidden;">
        <aside id="sidebar" style="width:320px;">
          <nav>
            <a href="#1">1.1 Perspectives and disagreements</a>
            <a href="#2">1.2 Scaling laws</a>
            <a href="#3">1.3 RSI and intelligence explosion</a>
          </nav>
        </aside>

        <div id="hidden-module" style="display:none;">
          <h1>Replacement Doctrine</h1>
          <p>4.1 Expectation of slower AI progress. This hidden SPA panel has lots of text that should NEVER leak into Clean Paper Mode when the user is reading a different visible lesson.</p>
          <p>4.2 Economic and scientific benefit. Another huge hidden paragraph inside an inactive tab.</p>
          <p>4.3 Unemployment and concentration of wealth. Yet another hidden paragraph.</p>
        </div>

        <main id="active-lesson" style="height:980px; overflow-y:auto;">
          <h1>Perspectives and disagreements</h1>
          <p>In 2023, many experts and business leaders signed an open letter calling for a pause on AI experiments.</p>
          <p>In the same year, the Center for AI Safety published a statement declaring that mitigating the risk of extinction from AI should be a global priority.</p>
          <details id="open-letters-dropdown">
            <summary>More on open letters about AI safety</summary>
            <p>The Future of Life Institute letter gathered over 30,000 signatures worldwide.</p>
          </details>
          <p>Most experts agree that, as a result of AI development, the world will change drastically.</p>
        </main>
      </div>
    `;

    // Give realistic visible layout boxes to visible elements, zero to hidden
    mockRect(document.getElementById("app-shell")!, { left: 0, top: 0, width: 1920, height: 1000 });
    mockRect(document.getElementById("sidebar")!, { left: 0, top: 0, width: 320, height: 1000 });
    mockRect(document.getElementById("hidden-module")!, { left: 0, top: 0, width: 0, height: 0 });
    const main = document.getElementById("active-lesson")!;
    mockRect(main, { left: 420, top: 40, width: 920, height: 960 });
    Object.defineProperty(main, "scrollHeight", { value: 3600, configurable: true });
    Object.defineProperty(main, "clientHeight", { value: 960, configurable: true });

    for (const child of Array.from(main.querySelectorAll("*"))) {
      mockRect(child, { left: 460, top: 100, width: 700, height: 40 });
    }
  });

  it("Clean Paper Mode captures the visible active article, real heading, and expands dropdowns while rejecting hidden SPA tabs", async () => {
    const payload = await captureCurrentPage({
      captureMode: "clean-paper",
      stripClutter: false,
      expandDropdowns: true,
    });

    expect(payload.title).toBe("Perspectives and disagreements");
    expect(payload.html).toContain("Center for AI Safety");
    expect(payload.html).toContain("Future of Life Institute letter");
    expect(payload.html).toContain('open="true"');
    expect(payload.html).not.toContain("4.1 Expectation of slower AI progress");
    expect(payload.html).not.toContain("1.3 RSI and intelligence explosion");
  });

  it("Exact Visual Snapshot isolates the active article without sidebar/left-gutter white walls and locks tight book-page width", async () => {
    // Reproduce Lens Academy 2-column layout: fixed 320px sidebar + full-width <main> with huge left margin/padding
    const sidebar = document.getElementById("sidebar")!;
    sidebar.style.position = "fixed";
    const main = document.getElementById("active-lesson")!;
    main.style.marginLeft = "320px";
    main.style.paddingLeft = "280px";
    mockRect(main, { left: 320, top: 40, width: 1600, height: 960 });
    for (const child of Array.from(main.querySelectorAll("*"))) {
      mockRect(child, { left: 600, top: 100, width: 640, height: 40 });
    }

    const payload = await captureCurrentPage({
      captureMode: "exact",
      stripClutter: false,
      expandDropdowns: true,
    });

    // Prose width is 640px -> frozenWidth = 640 + 72 = 712px (NEVER 1360px or 1920px!)
    expect(payload.frozenWidth).toBeGreaterThanOrEqual(680);
    expect(payload.frozenWidth).toBeLessThanOrEqual(760);
    expect(payload.title).toBe("Perspectives and disagreements");
    // Ancestor CSS shell kept for selector fidelity, but sidebar & hidden SPA tab completely excluded!
    expect(payload.html).toContain('id="app-shell"');
    expect(payload.html).toContain('data-mg-shell="1"');
    expect(payload.html).toContain('data-mg-article-root="1"');
    expect(payload.html).not.toContain("1.3 RSI and intelligence explosion");
    expect(payload.html).not.toContain("4.1 Expectation of slower AI progress");
    expect(payload.html).toContain('data-mg-unlock-scroll="1"');
    expect(payload.html).toContain("Future of Life Institute letter");
  });

  it("Clean Paper Mode expands ALL in-article dropdown types (Radix data-state, custom > [...] omission toggles) while keeping already-open blocks open", async () => {
    const main = document.getElementById("active-lesson")!;

    // 1. Custom React `> [...]` omission toggle without aria-expanded
    const omitWrap = document.createElement("div");
    const omitBtn = document.createElement("button");
    omitBtn.textContent = "> [...]";
    const omitPanel = document.createElement("div");
    omitPanel.style.display = "none";
    omitPanel.innerHTML = "<p>Expanded omitted paragraph from Legg &amp; Hutter.</p>";
    omitBtn.addEventListener("click", () => {
      const open = omitPanel.style.display !== "none";
      omitPanel.style.display = open ? "none" : "block";
      mockRect(omitPanel, open ? { width: 0, height: 0 } : { left: 460, top: 400, width: 700, height: 60 });
      const p = omitPanel.querySelector("p");
      if (p) mockRect(p, open ? { width: 0, height: 0 } : { left: 460, top: 404, width: 700, height: 48 });
    });
    omitWrap.append(omitBtn, omitPanel);
    mockRect(omitWrap, { left: 460, top: 360, width: 700, height: 32 });
    mockRect(omitBtn, { left: 460, top: 360, width: 80, height: 28 });
    mockRect(omitPanel, { left: 0, top: 0, width: 0, height: 0 });
    main.appendChild(omitWrap);

    // 2. Radix-style `[data-state="closed"]` async accordion
    const radixBtn = document.createElement("button");
    radixBtn.setAttribute("data-state", "closed");
    radixBtn.textContent = "Technical appendix";
    const radixPanel = document.createElement("div");
    radixBtn.addEventListener("click", () => {
      const nextOpen = radixBtn.getAttribute("data-state") === "closed";
      radixBtn.setAttribute("data-state", nextOpen ? "open" : "closed");
      if (nextOpen) {
        radixPanel.innerHTML = "<p>Radix lazily mounted appendix text.</p>";
        mockRect(radixPanel, { left: 460, top: 500, width: 700, height: 48 });
        const rp = radixPanel.querySelector("p");
        if (rp) mockRect(rp, { left: 460, top: 504, width: 700, height: 40 });
      } else {
        radixPanel.innerHTML = "";
        mockRect(radixPanel, { width: 0, height: 0 });
      }
    });
    mockRect(radixBtn, { left: 460, top: 460, width: 220, height: 28 });
    mockRect(radixPanel, { width: 0, height: 0 });
    main.append(radixBtn, radixPanel);

    // 3. Already-open omission block (`v [...]`) must NOT be toggled closed
    let alreadyOpenClicks = 0;
    const alreadyOpenWrap = document.createElement("div");
    const alreadyOpenBtn = document.createElement("button");
    alreadyOpenBtn.textContent = "v [...] This part of the article was omitted for brevity.";
    alreadyOpenBtn.addEventListener("click", () => {
      alreadyOpenClicks += 1;
    });
    const alreadyOpenBody = document.createElement("div");
    alreadyOpenBody.innerHTML =
      "<p>Already visible omitted block that should remain open and never be collapsed by clipping.</p>";
    alreadyOpenWrap.append(alreadyOpenBtn, alreadyOpenBody);
    mockRect(alreadyOpenWrap, { left: 460, top: 560, width: 700, height: 100 });
    mockRect(alreadyOpenBtn, { left: 460, top: 560, width: 360, height: 24 });
    mockRect(alreadyOpenBody, { left: 460, top: 590, width: 700, height: 64 });
    const aop = alreadyOpenBody.querySelector("p");
    if (aop) mockRect(aop, { left: 460, top: 594, width: 700, height: 52 });
    main.appendChild(alreadyOpenWrap);

    const payload = await captureCurrentPage({
      captureMode: "clean-paper",
      stripClutter: false,
      expandDropdowns: true,
    });

    expect(payload.frozenWidth).toBe(660);
    expect(payload.html).toContain("Expanded omitted paragraph from Legg");
    expect(payload.html).toContain("Radix lazily mounted appendix text.");
    expect(payload.html).toContain("Already visible omitted block that should remain open");
    expect(alreadyOpenClicks).toBe(0);
    // Live page cleanly restored after capture
    expect(omitPanel.style.display).toBe("none");
    expect(radixBtn.getAttribute("data-state")).toBe("closed");
  });

  it("Clean Paper Mode focuses strictly on the open active section and never expands giant course sidebar accordions", async () => {
    let sidebarClicks = 0;
    const sidebar = document.getElementById("sidebar")!;
    sidebar.className = "course-sidebar-outline";
    for (let i = 0; i < 25; i++) {
      const btn = document.createElement("button");
      btn.setAttribute("aria-expanded", "false");
      btn.textContent = `Module ${i + 1} Overview`;
      btn.addEventListener("click", () => {
        sidebarClicks += 1;
      });
      mockRect(btn, { left: 12, top: 40 + i * 32, width: 260, height: 28 });
      sidebar.appendChild(btn);
    }

    const payload = await captureCurrentPage({
      captureMode: "clean-paper",
      stripClutter: false,
      expandDropdowns: true,
    });

    expect(sidebarClicks).toBe(0);
    expect(payload.html).toContain("Center for AI Safety");
    expect(payload.html).not.toContain("Module 20 Overview");
  });

  it("Never produces a blank page when Tailwind `outline-none` or Shadcn `group/sidebar-wrapper` wraps the entire app (both modes)", async () => {
    document.title = "The Three AI Pills | 2.2 Why people disagree | Lens Academy";
    document.body.innerHTML = `
      <div id="root-provider" class="group/sidebar-wrapper tooltip-provider flex min-h-svh w-full">
        <aside id="nav-sidebar" class="w-80 fixed">
          <nav><a href="#a">1.1 Perspectives</a><a href="#b">2.2 Why people disagree</a></nav>
        </aside>
        <main id="lesson-main" class="flex-1 ml-80 focus:outline-none">
          <div id="scroll-viewport" class="h-full w-full outline-none">
            <div id="prose-column" class="max-w-2xl mx-auto outline-none">
              <h1>The Three AI Pills</h1>
              <p>I see unpilled people. Where do I see them? Everywhere. The majority of people have not taken the first pill.</p>
              <p>Most people have no idea what frontier AIs can do for them. They are unaware of coding agents.</p>
              <div>
                <button id="omit-btn">&gt; [...]</button>
                <div id="omit-body" style="display:none;"><p>Hidden omitted paragraph revealed on click.</p></div>
              </div>
              <p>Even fully taking the first AI pill is a big deal. Existing AI unlocks tons of cool things.</p>
            </div>
          </div>
        </main>
      </div>
    `;

    mockRect(document.getElementById("root-provider")!, { left: 0, top: 0, width: 1920, height: 1000 });
    mockRect(document.getElementById("nav-sidebar")!, { left: 0, top: 0, width: 320, height: 1000 });
    mockRect(document.getElementById("lesson-main")!, { left: 320, top: 0, width: 1600, height: 1000 });
    mockRect(document.getElementById("scroll-viewport")!, { left: 320, top: 0, width: 1600, height: 1000 });
    const col = document.getElementById("prose-column")!;
    mockRect(col, { left: 640, top: 40, width: 640, height: 920 });
    for (const child of Array.from(col.querySelectorAll("*"))) {
      if (child.id === "omit-body" || child.closest("#omit-body")) {
        mockRect(child, { width: 0, height: 0 });
      } else {
        mockRect(child, { left: 640, top: 100, width: 640, height: 40 });
      }
    }

    const omitBtn = document.getElementById("omit-btn")!;
    const omitBody = document.getElementById("omit-body")!;
    omitBtn.addEventListener("click", () => {
      const open = omitBody.style.display !== "none";
      omitBody.style.display = open ? "none" : "block";
      mockRect(omitBody, open ? { width: 0, height: 0 } : { left: 640, top: 240, width: 640, height: 50 });
      const p = omitBody.querySelector("p");
      if (p) mockRect(p, open ? { width: 0, height: 0 } : { left: 640, top: 244, width: 640, height: 42 });
    });

    const exact = await captureCurrentPage({
      captureMode: "exact",
      stripClutter: false,
      expandDropdowns: true,
    });
    expect(exact.title).toBe("The Three AI Pills");
    expect(exact.frozenWidth).toBeGreaterThanOrEqual(680);
    expect(exact.frozenWidth).toBeLessThanOrEqual(760);
    expect(exact.html).toContain("I see unpilled people.");
    expect(exact.html).toContain("Hidden omitted paragraph revealed on click.");
    expect(exact.html).not.toContain("1.1 Perspectives");

    const clean = await captureCurrentPage({
      captureMode: "clean-paper",
      stripClutter: false,
      expandDropdowns: true,
    });
    expect(clean.title).toBe("The Three AI Pills");
    expect(clean.frozenWidth).toBe(660);
    expect(clean.html).toContain("I see unpilled people.");
    expect(clean.html).toContain("Hidden omitted paragraph revealed on click.");
    expect(clean.html).not.toContain("1.1 Perspectives");
  });
});
