# External Logic & Trusted Sources

Marginalia uses only trusted, widely-adopted open-source packages and documented standard references. No unverified or untrusted third-party snippets are used.

| Source | Trust / Origin | Used Parts & Purpose |
|---|---|---|
| `perfect-freehand` (`getStroke`) + official README `getSvgPathFromStroke` | npm (`perfect-freehand` v1.2.2, Steve Ruiz / MIT) | Pressure-sensitive ink outline generation and quadratic midpoint `Path2D` conversion (`apps/desktop/src/ink/strokeRenderer.ts`, `apps/desktop/src/annotations/MiniInkPad.tsx`) |
| `dompurify` | npm (`dompurify` v3.2.4, Cure53 / Apache-2.0 / MPL-2.0) | Strict HTML, MathML, and SVG sanitization (`apps/desktop/src/documents/BlockDocumentView.tsx`, `apps/chrome-extension/src/irExtractor.ts`, `apps/chrome-extension/src/capture.ts`) |
| `@mozilla/readability` | npm (`@mozilla/readability` v0.6.0, Mozilla / Apache-2.0) | Article extraction fallback/heuristics (`apps/chrome-extension/src/capture.ts`) |
| `pdf-lib` & `pdfjs-dist` | npm (`pdf-lib` v1.17.1 MIT; `pdfjs-dist` v6.5.438 Mozilla Apache-2.0) | Native PDF page rendering (`apps/desktop/src/documents/PdfPageView.tsx`) and annotated PDF export (`apps/desktop/src/export/pdfExporter.ts`) |
| `zod` | npm (`zod` v4.x MIT) | Document IR v1, Hybrid `AnchorRef`, and storage schema validation (`packages/shared/src/blockIr.ts`, `anchors.ts`, `schema.ts`) |
| `react`, `react-dom`, `lucide-react` | npm (MIT / ISC) | Desktop UI rendering and icons (`apps/desktop/src/`) |
| `tauri`, `@tauri-apps/api`, `serde`, `serde_json` | Crates.io / npm (Tauri / Serde MIT / Apache-2.0) | Native Windows desktop shell, local bundle persistence, search, and external URL launch (`apps/desktop/src-tauri/`) |
| *A Dictionary of Color Combinations* (Part II, Sanzo Wada) | Reference color palette literature | Three-color light/dark studio theme token palettes (`apps/desktop/src/styles/themes.ts`, `tokens.css`) |
