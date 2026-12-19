import type { PageFrame } from "@marginalia/shared";

export const INITIAL_DEMO_FRAMES: PageFrame[] = [
  { id: "demo-p1", index: 0, x: 0, y: 0, width: 760, height: 1020, locked: true },
  { id: "demo-p2", index: 1, x: 0, y: 1054, width: 760, height: 1020, locked: true },
  { id: "demo-p3", index: 2, x: 0, y: 2108, width: 760, height: 1020, locked: true },
];

export function DemoPageContent({ pageIndex }: { pageIndex: number }) {
  if (pageIndex === 0) {
    return (
      <article className="book-page-content">
        <div className="book-running-head">
          <span>Marginalia Studio — Interactive Paper Test</span>
          <span>Pass 1 · Ink &amp; Canvas</span>
        </div>

        <p className="book-chapter-kicker">Essay I · Tactile Reading</p>
        <h1 className="book-title">On Reading with a Pen in Hand</h1>
        <p className="book-subtitle">
          Why underlining on paper changes how we think—and how digital ink can honor that craft.
        </p>

        <p className="book-paragraph">
          When you read a physical book with a pen resting between your fingers, the page stops
          being a glass pane you merely look through and becomes a place you inhabit. An underline
          is not a bookmark stored in a distant database; it is a physical scar of attention, bound
          permanently to the sentence above it and the paragraph around it.
        </p>

        <p className="book-paragraph">
          Try underlining this sentence right now with your HP pen or mouse. If you pause briefly
          at the end of your stroke, <strong>QuickShape</strong> snaps your underline cleanly level
          like a brass ruler—or lift immediately to keep the organic sweep of your own hand.
        </p>

        <blockquote className="book-pullquote">
          “Zoom out with two fingers or Ctrl + scroll, and notice how generous desk margins open up
          all around the paper—ready for handwritten marginalia, arrows, and ideas that never crowd
          the text.”
        </blockquote>

        <h2 className="book-section-heading">1. Pen First, Touch to Move</h2>
        <p className="book-paragraph">
          On a touchscreen laptop, your hand should never have to ask permission to turn a page or
          rest on the desk. Your fingers pan and pinch-zoom smoothly while palm rejection keeps the
          paper clean; the instant your stylus touches the surface, ink flows with full pressure
          and tilt sensitivity.
        </p>

        <div className="book-footer">
          <span>Tip: Press 0 anytime to snap back to reading width</span>
          <span>Page 1 of 3</span>
        </div>
      </article>
    );
  }

  if (pageIndex === 1) {
    return (
      <article className="book-page-content">
        <div className="book-running-head">
          <span>On Reading with a Pen in Hand</span>
          <span>Spatial Memory</span>
        </div>

        <h2 className="book-section-heading">2. Margins Are Where Dialogue Happens</h2>
        <p className="book-paragraph">
          Readers rarely think in neat rectangular lists. When a line sparks an objection, a
          question, or a connection to another chapter, your eye drifts sideways into the blank
          margin. You draw an arrow from the sentence out into open air and scribble a thought
          right where it belongs.
        </p>

        <p className="book-paragraph">
          Try switching to the <strong>Arrow</strong> tool (or press <code>A</code>) and draw a
          pointer from this paragraph out into the open right margin. Then switch back to{" "}
          <strong>Pen</strong> (<code>P</code>) or <strong>Pencil</strong> (<code>C</code>) and
          handwrite a note beside the arrowhead.
        </p>

        <blockquote className="book-pullquote">
          “A page remembered by location—top-left of page two, underlined twice in crimson—is
          recalled effortlessly years later.”
        </blockquote>

        <h2 className="book-section-heading">3. Continuous Scroll or Freeform Desk</h2>
        <p className="book-paragraph">
          By default, every page flows smoothly down a calm central column so reading stays
          effortless. Yet underneath, each sheet is its own positioned frame on an expandable 2D
          canvas. Toggle <strong>Freeform</strong> in the top-right corner to unlock page handles
          and slide sheets side-by-side—every underline you drew on a page travels seamlessly with
          it.
        </p>

        <p className="book-paragraph">
          Drag the floating tool pill by its grip handle to dock it along the left, right, or
          bottom edge—wherever your writing hand prefers it out of the way.
        </p>

        <div className="book-footer">
          <span>Tip: Hold your HP pen barrel button or tail eraser to erase strokes</span>
          <span>Page 2 of 3</span>
        </div>
      </article>
    );
  }

  return (
    <article className="book-page-content">
      <div className="book-running-head">
        <span>On Reading with a Pen in Hand</span>
        <span>Craft &amp; Permanence</span>
      </div>

      <h2 className="book-section-heading">4. Built for Both Your Desk and Your Lap</h2>
      <p className="book-paragraph">
        Some evenings belong to a desktop monitor, a quiet mouse, and keyboard shortcuts; other
        afternoons belong to a touchscreen laptop folded back with a stylus in hand. A reading
        studio should feel native to both—never forcing a mouse user to hunt through touch menus,
        and never treating stylus ink as an afterthought.
      </p>

      <p className="book-paragraph">
        In the passes ahead, this exact canvas will load multi-hundred-page PDFs with crisp vector
        text matching, add collision-free margin callouts and foldable paper sticky notes, clip
        logged-in Chrome articles pixel-identically with one click, and sync your entire visual
        bookshelf safely across your PC and laptop through your own folder.
      </p>

      <blockquote className="book-pullquote">
        “Test the feel here first: try Light and Dark studio modes, test pressure tapering, try
        QuickShape underlines, and zoom far out into the quiet margins.”
      </blockquote>

      <div className="book-footer">
        <span>Pass 1 Checkpoint · Tactile Paper Studio &amp; HP Pen Engine</span>
        <span>Page 3 of 3</span>
      </div>
    </article>
  );
}
