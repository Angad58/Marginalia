# Marginalia

**A local-first Windows reading & stylus annotation studio that turns Chrome articles and PDFs into tactile digital paper.**

[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-Backend-000000?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Chrome MV3](https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)

<p align="center">
  <img src="docs/screenshots/01-web-article-dark.png" alt="Marginalia reading The Rust Programming Language in Harbor & Persimmon Dark theme with baseline-pinned underlines, line-aware highlights, margin text box, and multi-link sticky note" width="100%" />
  <em>Live web article captured from <a href="https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html">The Rust Programming Language</a> — rendered natively in Marginalia Document IR v1 (Harbor &amp; Persimmon Dark).</em>
</p>

---

## Downloads (v0.2.0)

Pre-built Windows installers and the companion Chrome extension are committed directly in [`releases/v0.2.0/`](releases/v0.2.0/):

- **Windows NSIS Installer (`.exe`, 2.69 MiB):** [Marginalia_v0.2.0_x64-setup.exe](releases/v0.2.0/Marginalia_v0.2.0_x64-setup.exe)
- **Windows MSI Installer (`.msi`, 3.61 MiB):** [Marginalia_v0.2.0_x64_en-US.msi](releases/v0.2.0/Marginalia_v0.2.0_x64_en-US.msi)
- **Chrome Extension (Unpacked `.zip`, 68 KB):** [Marginalia_v0.2.0_chrome-extension.zip](releases/v0.2.0/Marginalia_v0.2.0_chrome-extension.zip) — unzip and load via `chrome://extensions` → **Developer mode** → **Load unpacked**

---

## Why Marginalia?

Reading long-form web articles and technical PDFs on a PC or 2-in-1 stylus laptop usually forces a trade-off:
- **Web clippers** save clean text, but kill freehand ink, spatial margins, and interactive dropdowns.
- **PDF & note apps** give great stylus ink, but treat webpages as frozen screenshots that break when anything expands or changes theme.

**Marginalia bridges both.** A single-click Chrome extension compiles live webpages (including logged-in SPAs, code blocks, images, footnotes, and collapsible dropdowns) into a compact, read-only **Document IR v1** rendered natively inside a Tauri v2 desktop canvas — right alongside high-DPI vector PDFs. Every underline, highlight, margin doodle, text box, and multi-linked sticky note lives on a **120fps GPU-cached ink layer** anchored to the underlying text or block so annotations glide smoothly whenever a dropdown expands.

---

## Use Cases & Showcase

### 1. Deep Study on Academic PDFs & Technical Books
Open any local or Chrome-tab PDF directly on the reading desk with crisp high-DPI vector rendering. Underline key claims (automatically saving the exact sentence and surrounding context), hold at the end of a stroke for **QuickShape** straight arrows pointing right into figures, and link handwritten or typed **Margin Sticky Notes** with elastic Bézier curves.

<p align="center">
  <img src="docs/screenshots/02-pdf-study-light.png" alt="Marginalia annotating Attention Is All You Need PDF Page 3 Transformer diagram in Studio Paper Light theme" width="100%" />
  <em>Annotated PDF study on Vaswani et al., <a href="https://arxiv.org/abs/1706.03762">Attention Is All You Need</a> (Studio Paper Light).</em>
</p>

### 2. Infinite Freeform Desk — Compare Pages Side-by-Side
Switch from **Scroll** to **Freeform** mode to arrange any pages freely across an infinite dot-grid desk. Place an Abstract next to a diagram three pages later, draw cross-page pointer arrows across the gap, and watch page-pinned sticky notes travel cleanly with their host page.

<p align="center">
  <img src="docs/screenshots/03-freeform-desk.png" alt="Marginalia Freeform Infinite Desk showing Attention Is All You Need Pages 1 and 3 side-by-side with cross-page arrow in Walnut & Verdigris Dark theme" width="100%" />
  <em>Side-by-side comparison on the Freeform desk (Walnut &amp; Verdigris Dark).</em>
</p>

### 3. Interactive Web Articles, Reflow-Safe Marks & Hidden-Text Search (`Ctrl+F`)
Captured web articles keep interactive reading controls alive — collapsible omissions/accordions, tabs, footnotes, and clickable links — without executing third-party site JS. Expanding a dropdown stretches the page cleanly while shifting downstream underlines, highlights, text boxes, and sticky connectors in lockstep (`< 1px` drift). **`Ctrl+F`** searches across visible prose, collapsed dropdowns, inactive tabs, and footnotes — auto-expanding collapsed sections on jump.

<p align="center">
  <img src="docs/screenshots/04-dropdown-reflow-search.png" alt="Marginalia rendering Wikipedia Marginalia article with expanded Fermat disclosure, reflow-safe underline, minimal Outline popover, and Ctrl+F Find bar in Olive & Chestnut Light theme" width="100%" />
  <em>Live interactive disclosure, Minimal Outline, and <code>Ctrl+F</code> search on Wikipedia's <a href="https://en.wikipedia.org/wiki/Marginalia">Marginalia</a> (Olive &amp; Chestnut Light).</em>
</p>

### 4. Local-First Visual Bookshelf, Global Search & Portable Backups
Every book, paper, and clipped article is stored locally as plain, atomic JSON + source files (`Documents\Marginalia Library`) — safe for OneDrive, Dropbox, or Syncthing with zero cloud lock-in. Each card surfaces your underlined quote excerpts, mark counts, tags, 1-click **Vector PDF Export**, and **100% lossless `.marginalia.json` Backup & Import**.

<p align="center">
  <img src="docs/screenshots/05-bookshelf-library.png" alt="Marginalia Home Visual Bookshelf showing 4 local documents with underlined quote previews, tags, PDF export, and Backup & Import" width="100%" />
  <em>Home Library with cross-document search, underlined quote previews, and atomic local storage.</em>
</p>

---

## Architecture

```mermaid
flowchart LR
    EXT["Chrome Extension (MV3)<br/>Single 'Capture' button<br/>DOM -> Document IR v1 + Asset Inliner"]
    BRIDGE["Local HTTP Bridge<br/>127.0.0.1:47821 (Tauri)<br/>127.0.0.1:1420 (Vite Dev)"]
    RENDER["Desktop Canvas (React 19 + TS)<br/>PDF.js · BlockDocumentView · WebSnapshotView<br/>ResizeObserver prefix-sum blockTopMap"]
    INK["Unified GPU Ink Layer<br/>Single overscanned &lt;canvas&gt;<br/>WeakMap Path2D cache + Frustum Culling<br/>Hybrid AnchorResolver"]
    RUST["Rust Backend (Tauri v2)<br/>Atomic temp+fsync+rename storage.rs<br/>Cached full-body search.rs<br/>Safe open_external_url"]

    EXT -->|"POST /api/clip/blocks or /pdf"| BRIDGE
    BRIDGE --> RENDER
    RENDER <--> INK
    RENDER <--> RUST
```

### Key Engineering Decisions

| Problem | Design Choice | Why It Matters |
|---|---|---|
| **Interactive web pages without site JS or `contenteditable` fights** | Custom read-only **Marginalia Document IR v1** ([blockIr.ts](packages/shared/src/blockIr.ts)) — 15 semantic block types (`heading`, `paragraph`, `list`, `callout`, `table`, `code`, `math`, `image`, interactive `disclosure` & `tabs`, footnotes, plus `svg-figure` and sanitized `raw-fragment` escape hatches) | Avoids `contenteditable` hijacking Windows 11 Pen/DirectInk, strips third-party framework bloat, auto-themes every article across all 5 Light/Dark studio palettes, and never blanks out exotic widgets. |
| **120fps ink with thousands of strokes** | Single unified overscanned GPU `<canvas>` ([strokeRenderer.ts](apps/desktop/src/ink/strokeRenderer.ts)) with `WeakMap<InkStroke, Path2D>` geometry caching, world-space frustum culling, O(1) incremental append, and `translate3d + scale` transforms | Avoids per-block `<canvas>` VRAM explosion and CSS `zoom` layout reflows during pan/zoom. |
| **Reflow-safe underlines, arrows & sticky notes** | **Hybrid `AnchorRef` Union** (`page`, `world`, `text-range`, `block`, `span-pair`) resolved via one shared [AnchorResolver](packages/shared/src/anchors.ts) backed by an unscaled `ResizeObserver` [blockTopMap](apps/desktop/src/documents/blockLayoutMap.ts) + lazy per-block `Range.getClientRects()` | Organic hand-drawn underlines keep their exact pressure/tilt shape and translate in O(1) on dropdown expand/collapse; zero per-word `<span>` DOM explosion; ink inside collapsed dropdowns hides safely and auto-expands on Undo/Redo. |
| **Stretchy Split Pages** | Web articles paginate by contiguous `blockIds[]` ([pageSplitter.ts](apps/desktop/src/documents/pageSplitter.ts)) rather than rigid pixel slices | Expanding a dropdown stretches that page vertically without slicing mid-paragraph; downstream pages shift in **Scroll** mode and stay independent in **Freeform**. |
| **Sync-safe local storage** | Rust [storage.rs](apps/desktop/src-tauri/src/storage.rs) writes `meta.json`, `frames.json`, `blocks.json`, and `annotations/*.json` via temp-file + `fsync` + atomic rename, with per-device `view-state.<device>.json` | Eliminates SQLite lock conflicts in OneDrive/Google Drive and keeps desktop vs. 2-in-1 laptop camera zoom independent. |

---

## Features at a Glance

- **Stylus-First Input (Windows Ink & Mouse):** Pressure/tilt-sensitive **Thin Precision** & **Graphite Pencil** modes, **Pen Only** palm-rejection mode with a dedicated stylus scrollbar, customizable stylus barrel button (`Pan` / `Erase`), and **QuickShape** hold-to-snap lines & arrows.
- **Smart Tool Gating:** Links open **only** in Select (`V`) (external `http(s)` URLs launch safely via Rust `open_external_url`; internal `#section` & footnotes jump smoothly). Hand (`G`) pans without accidentally opening links; short taps toggle dropdowns/tabs; Pen, Highlighter (`H`), and Eraser (`E`) ignore links so you can mark directly over linked words.
- **Sticky Notes & Global Text Boxes (`T`):** Multi-line linked Sticky Notes where the pen always draws (zoom-clarity-aware width, min `1.4px`, never triggering unwanted Windows Ink recognition) and mouse clicks type; global **Text Box (`T`)** enables Pen-to-Text anywhere on the page or margins.
- **Whole-Stroke & Vector Partial Eraser (`E`):** Erase entire continuous strokes (default) or slice exact vector segments on both the main canvas and inside Sticky Notes while preserving `TextHighlight.linkedStrokeIds`.
- **5 Paired Light/Dark Themes:** *Studio Paper*, *Olive & Chestnut*, *Harbor & Persimmon*, *Walnut & Verdigris*, and *Vellum & Crimson* (inspired by Part II of Sanzo Wada's *A Dictionary of Color Combinations*), paired with a completely **theme-independent ink palette** + HEX/RGB/Eyedropper custom color grid.
- **Export & Backup:** Export annotated PDFs (preserving original vector PDFs, expanded margins for sticky notes & elastic arrows, and an appended Notes & Highlights Summary) or portable `.marginalia.json` full-library archives.

---

## Quick Start

### Prerequisites
- **Node.js** `20+` (tested on `v24.14.1`)
- **Rust** toolchain (`cargo` + `rustc`) and **Visual Studio C++ Build Tools** (only needed for native Tauri desktop runs & Windows `.exe`/`.msi` builds)

### 1. Install Dependencies
```powershell
npm install
```

### 2. Run the Desktop App (Web Dev Mode or Native Tauri)
```powershell
# Fast Vite dev server at http://127.0.0.1:1420 (includes local /api/clip/* bridge)
npm run dev:desktop

# Or launch the native Windows Tauri v2 desktop window
npm run dev:tauri
```

### 3. Build & Load the Chrome Extension
```powershell
npm run build --workspace=@marginalia/chrome-extension
```
1. Open `chrome://extensions` in Chrome or Edge.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select `apps/chrome-extension/dist`.
4. Open any article or PDF tab while Marginalia is running and click **Capture to Marginalia**.

### 4. Build Windows Installers (`.exe` & `.msi`)
```powershell
npm run tauri:build --workspace=@marginalia/desktop
```
Outputs NSIS (`Marginalia_0.1.0_x64-setup.exe`) and WiX MSI (`Marginalia_0.1.0_x64_en-US.msi`) installers under `apps/desktop/src-tauri/target/release/bundle/`.

### 5. Run Verification Suite
```powershell
npm run typecheck                                          # 0 errors across all 3 workspaces
npm test                                                   # 79 Vitest tests across 13 suites
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml  # 6 Rust backend tests
```

---

## Repository Structure

```text
marginalia/
├── packages/
│   └── shared/                 # Marginalia Document IR v1 schemas, Hybrid AnchorRef & AnchorResolver, geometry
├── apps/
│   ├── chrome-extension/       # MV3 single-button clipper: live DOM -> Block IR extractor + background asset fetcher
│   └── desktop/
│       ├── src/                # React 19 UI: ReadingCanvas, BlockDocumentView, PdfPageView, GPU strokeRenderer,
│       │                       # StickyNoteLayer, TextBoxLayer, DocFindBar, OutlinePopover, Bookshelf, PDF Export
│       └── src-tauri/          # Rust Tauri v2 backend: atomic storage.rs, cached search.rs, paginator.rs, bridge.rs
├── docs/screenshots/           # Annotated use-case screenshots
└── EXTERNAL_SOURCES.md         # Third-party open-source dependencies & reference attribution
```

---

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `V` | Select (text selection, click links, select/delete annotations) |
| `G` / `Space` (hold) / Middle-click | Hand / Pan canvas |
| `P` | Pen / Graphite Pencil |
| `H` | Line-Aware Highlighter |
| `A` | QuickShape Pointer Arrow |
| `S` | Sticky Note |
| `T` | Floating Text Box (Pen-to-Text) |
| `E` | Eraser (Whole Stroke / Partial) |
| `Ctrl+F` | Find in Document (searches collapsed dropdowns & tabs) |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo (auto-expands collapsed dropdowns) |
| `Ctrl+Scroll` | Smooth cursor-centered zoom |

---

## Credits & External Sources

All third-party libraries and design references are documented in [EXTERNAL_SOURCES.md](EXTERNAL_SOURCES.md). Sample articles and papers used in the showcase screenshots above are open-access/public works (*The Rust Programming Language*, Vaswani et al. *Attention Is All You Need*, Dean & Ghemawat *MapReduce*, and Wikipedia's *Marginalia*).
