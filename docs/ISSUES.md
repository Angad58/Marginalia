# Marginalia v0.2 Tracked Issues & Branches

Tracked issue manifest for the approved v0.2 bugfix & feature pass. Every issue was implemented on its own dedicated Git branch following strict sequential foundation gates (Wave 1 → Wave 2 parallel → Wave 3 integration → Wave 4 QA & release) and merged cleanly into `master`.

| Issue | Wave | Branch | Commit | Title | Status |
|---|---|---|---|---|---|
| #1 | Wave 1 (Foundation) | `fix/block-span-cache-and-reflow` | `295bcb9` (merge `ece19f0`) | Fix stale block span cache & height reset causing downward highlight drift after dropdown toggle | Done |
| #2 | Wave 1 (Foundation) | `feat/shared-contracts-arrow-side` | `6189b55` (merge `ff59206`) | Add shared BookmarkEntry schema, smart sticky-side heuristic & closest-edge arrow geometry | Done |
| #3 | Wave 2 (Parallel) | `fix/highlighter-and-pencil-menu` | `7e28c9c` (merge `d097d28`) | Fix highlighter-as-graphite regression & move Stroke Weight into Pencil Mode menu | Done |
| #4 | Wave 2 (Parallel) | `fix/outline-morse-and-scrollbars` | `4144e68` (merge `bd42e8c`) | Fix long-document Outline "Morse code" squish & add unified themed scrollbars | Done |
| #5 | Wave 2 (Parallel) | `feat/overflow-top-bar-and-pan-lock` | `8a04599` (merge `3a54206`) | Add single-row top bar with three-dots overflow menu & Vertical Pan Lock toggle | Done |
| #6 | Wave 2 (Parallel) | `feat/paper-bg-and-book-margins` | `c40b0c3` (merge `5c28f14`) | Add independent Paper Background override & expanded book-style Fit Width margins | Done |
| #7 | Wave 2 (Parallel) | `feat/vscode-minimap-preview` | `c46724d` (merge `373554f`) | Add VS Code-style top-right Document Minimap / Preview Pane | Done |
| #8 | Wave 2 (Parallel) | `feat/marks-drawer-and-circle-capture` | `ac0b62c` (merge `400be6a`) | Rename Underlines tab to Marks & index all underlines, circles, and held pen marks | Done |
| #9 | Wave 3 (Integration) | `feat/bookmarks-auto-resume-and-detailed` | `48786f1` (merge `33b92d4`) | Add auto-resume reading state & optional detailed named Bookmarks | Done |
| #10 | Wave 4 (Release) | `chore/verify-docs-and-release` | Current | Integration verification, live browser QA polish fixes, walkthrough & Windows v0.2 installer release | Done |
