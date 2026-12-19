import {
  GlobalWorkerOptions,
  Util,
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PageFrame } from "@marginalia/shared";
import type { TextWordSpan } from "../ink/UnderlineTextMatcher";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface LoadedPdfDocument {
  pdf: PDFDocumentProxy;
  frames: PageFrame[];
  /** Scale factor mapping PDF points (72 DPI) -> PageFrame logical CSS px */
  pageBaseScales: Record<string, number>;
}

const TARGET_PAGE_WIDTH = 760;
const PAGE_GAP = 34;

export async function loadPdfFromBytes(
  docId: string,
  bytes: Uint8Array,
): Promise<LoadedPdfDocument> {
  // Pass a copy so pdfjs worker transfer does not detach caller's Uint8Array
  const copy = new Uint8Array(bytes);
  const loadingTask = getDocument({ data: copy });
  const pdf = await loadingTask.promise;

  const frames: PageFrame[] = [];
  const pageBaseScales: Record<string, number> = {};
  let cursorY = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const vp1 = page.getViewport({ scale: 1 });
    const baseScale = TARGET_PAGE_WIDTH / Math.max(1, vp1.width);
    const width = Math.round(vp1.width * baseScale);
    const height = Math.round(vp1.height * baseScale);
    const id = `${docId}-p${pageNum}`;

    frames.push({
      id,
      index: pageNum - 1,
      x: 0,
      y: cursorY,
      width,
      height,
      locked: true,
    });
    pageBaseScales[id] = baseScale;
    cursorY += height + PAGE_GAP;
  }

  return { pdf, frames, pageBaseScales };
}

/**
 * Extracts word-level tight bounding boxes from a PDF page in PageFrame logical coordinates
 * so both Line-Aware Highlighting and Pen Underlining match exact word heights and baselines.
 */
export async function extractPdfPageWordSpans(
  page: PDFPageProxy,
  baseScale: number,
): Promise<TextWordSpan[]> {
  const viewport = page.getViewport({ scale: baseScale });
  const textContent = await page.getTextContent();
  const spans: TextWordSpan[] = [];
  let index = 0;

  for (const rawItem of textContent.items) {
    if (!("str" in rawItem)) continue;
    const str = rawItem.str;
    if (!str || !str.trim()) continue;

    const tx = Util.transform(viewport.transform, rawItem.transform);
    const fontHeight = Math.max(8, Math.hypot(tx[2] ?? 0, tx[3] ?? 0));
    const itemWidth = Math.max(1, (rawItem.width || 0) * baseScale);
    const baselineY = tx[5] ?? 0;
    const itemX = tx[4] ?? 0;
    const itemTopY = baselineY - fontHeight * 0.84;

    const totalLen = Math.max(1, str.length);
    const wordRegex = /\S+/g;
    let match: RegExpExecArray | null;

    while ((match = wordRegex.exec(str)) !== null) {
      const startFrac = match.index / totalLen;
      const lenFrac = match[0].length / totalLen;
      const wx = itemX + startFrac * itemWidth;
      const ww = Math.max(3, lenFrac * itemWidth);

      spans.push({
        text: match[0],
        rect: {
          x: wx,
          y: itemTopY,
          width: ww,
          height: fontHeight * 1.06,
        },
        index: index++,
      });
    }
  }

  return spans;
}
