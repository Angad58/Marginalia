import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import type { InkStroke, PageFrame, StickyNote, TextHighlight } from "@marginalia/shared";
import type { TextWordSpan } from "../ink/UnderlineTextMatcher";
import type { StoredDocumentBundle } from "../storage/libraryBridge";

export type PdfExportMode = "annotated-with-notes" | "annotated-only" | "notes-summary";

interface Rgb01 {
  r: number;
  g: number;
  b: number;
}

const STICKY_PALETTE_PDF: Record<StickyNote["color"], { bg: Rgb01; border: Rgb01; header: Rgb01 }> =
  {
    butter: {
      bg: { r: 0.992, g: 0.961, b: 0.788 },
      border: { r: 0.878, g: 0.796, b: 0.486 },
      header: { r: 0.965, g: 0.918, b: 0.651 },
    },
    sage: {
      bg: { r: 0.867, g: 0.945, b: 0.894 },
      border: { r: 0.596, g: 0.784, b: 0.655 },
      header: { r: 0.788, g: 0.902, b: 0.827 },
    },
    blush: {
      bg: { r: 0.984, g: 0.894, b: 0.882 },
      border: { r: 0.863, g: 0.659, b: 0.627 },
      header: { r: 0.957, g: 0.827, b: 0.812 },
    },
    sky: {
      bg: { r: 0.867, g: 0.925, b: 0.984 },
      border: { r: 0.604, g: 0.745, b: 0.878 },
      header: { r: 0.796, g: 0.878, b: 0.961 },
    },
    cream: {
      bg: { r: 0.965, g: 0.941, b: 0.894 },
      border: { r: 0.784, g: 0.722, b: 0.616 },
      header: { r: 0.925, g: 0.89, b: 0.824 },
    },
  };

export function parseHexToRgb01(hex: string, fallback: Rgb01 = { r: 0.14, g: 0.14, b: 0.16 }): Rgb01 {
  const clean = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0]! + clean[0]!, 16) / 255,
      g: parseInt(clean[1]! + clean[1]!, 16) / 255,
      b: parseInt(clean[2]! + clean[2]!, 16) / 255,
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255,
    };
  }
  return fallback;
}

/**
 * Converts arbitrary Unicode strings into clean WinAnsi-safe text for StandardFonts
 * so PDF generation never throws on smart quotes, em-dashes, arrows, or emojis.
 */
export function toWinAnsiSafe(input: string): string {
  const replaced = input
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/\u2014/g, "--")
    .replace(/\u2013/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "*")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2192\u2794]/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u00D7/g, "x")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  let out = "";
  for (let i = 0; i < replaced.length; i++) {
    const code = replaced.charCodeAt(i);
    if (code === 10 || (code >= 32 && code <= 126) || (code >= 160 && code <= 255)) {
      out += replaced[i];
    } else if (code === 9) {
      out += "  ";
    }
  }
  return out;
}

function wrapTextToLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const safe = toWinAnsiSafe(text);
  const paragraphs = safe.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function stripHtmlToParagraphs(html: string): string[] {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|blockquote|tr|section|article|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  return cleaned
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
}

function getStickyWorldBox(
  s: StickyNote,
  framesById: Map<string, PageFrame>,
): { x: number; y: number; width: number; height: number } {
  const h = s.folded ? 32 : s.height;
  if (s.space === "page" && s.pageId) {
    const f = framesById.get(s.pageId);
    if (f) {
      return { x: f.x + s.x, y: f.y + s.y, width: s.width, height: h };
    }
  }
  return { x: s.x, y: s.y, width: s.width, height: h };
}

function getStrokeWorldPoints(
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
): Array<{ x: number; y: number }> {
  const frame = stroke.space === "page" && stroke.pageId ? framesById.get(stroke.pageId) : null;
  const ox = frame?.x ?? 0;
  const oy = frame?.y ?? 0;
  if (stroke.snappedShape) {
    return [
      { x: stroke.snappedShape.x1 + ox, y: stroke.snappedShape.y1 + oy },
      { x: stroke.snappedShape.x2 + ox, y: stroke.snappedShape.y2 + oy },
    ];
  }
  return stroke.points.map((p) => ({ x: p.x + ox, y: p.y + oy }));
}

function drawStrokeOnPdfPage(
  page: PDFPage,
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
  toPdfX: (wx: number) => number,
  toPdfY: (wy: number) => number,
): void {
  const c = parseHexToRgb01(stroke.color);
  const color = rgb(c.r, c.g, c.b);
  const opacity = Math.max(0.15, Math.min(1, stroke.opacity ?? 0.85));
  const thickness = Math.max(1, stroke.tool === "highlighter" ? stroke.size * 3.4 : stroke.size * 0.85);
  const pts = getStrokeWorldPoints(stroke, framesById);
  if (pts.length === 0) return;

  if (stroke.snappedShape) {
    const p1 = pts[0]!;
    const p2 = pts[1]!;
    const x1 = toPdfX(p1.x);
    const y1 = toPdfY(p1.y);
    const x2 = toPdfX(p2.x);
    const y2 = toPdfY(p2.y);

    if (stroke.snappedShape.kind === "arrow") {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len < 2) return;
      const headLen = Math.min(len * 0.4, Math.max(9, thickness * 4.2));
      const angle = Math.atan2(dy, dx);
      const shaftEndX = x2 - Math.cos(angle) * headLen * 0.72;
      const shaftEndY = y2 - Math.sin(angle) * headLen * 0.72;

      page.drawLine({
        start: { x: x1, y: y1 },
        end: { x: shaftEndX, y: shaftEndY },
        thickness,
        color,
        opacity,
      });

      const wingAngle = 0.44;
      const wx1 = x2 - Math.cos(angle - wingAngle) * headLen;
      const wy1 = y2 - Math.sin(angle - wingAngle) * headLen;
      const wx2 = x2 - Math.cos(angle + wingAngle) * headLen;
      const wy2 = y2 - Math.sin(angle + wingAngle) * headLen;

      // Crisp arrow head wings
      page.drawLine({
        start: { x: x2, y: y2 },
        end: { x: wx1, y: wy1 },
        thickness: Math.max(1.4, thickness * 1.15),
        color,
        opacity,
      });
      page.drawLine({
        start: { x: x2, y: y2 },
        end: { x: wx2, y: wy2 },
        thickness: Math.max(1.4, thickness * 1.15),
        color,
        opacity,
      });
      page.drawLine({
        start: { x: wx1, y: wy1 },
        end: { x: wx2, y: wy2 },
        thickness: Math.max(1.1, thickness * 0.95),
        color,
        opacity,
      });
      return;
    }

    page.drawLine({
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      thickness,
      color,
      opacity,
    });
    return;
  }

  if (pts.length === 1) {
    page.drawCircle({
      x: toPdfX(pts[0]!.x),
      y: toPdfY(pts[0]!.y),
      size: Math.max(1, thickness / 2),
      color,
      opacity,
    });
    return;
  }

  // Smooth polyline segments
  const step = pts.length > 160 ? 2 : 1;
  for (let i = step; i < pts.length; i += step) {
    const prev = pts[i - step]!;
    const curr = pts[i]!;
    page.drawLine({
      start: { x: toPdfX(prev.x), y: toPdfY(prev.y) },
      end: { x: toPdfX(curr.x), y: toPdfY(curr.y) },
      thickness,
      color,
      opacity,
    });
  }
}

function drawStickyOnPdfPage(
  page: PDFPage,
  sticky: StickyNote,
  framesById: Map<string, PageFrame>,
  toPdfX: (wx: number) => number,
  toPdfY: (wy: number) => number,
  bodyFont: PDFFont,
  boldFont: PDFFont,
): void {
  const box = getStickyWorldBox(sticky, framesById);
  const pal = STICKY_PALETTE_PDF[sticky.color] ?? STICKY_PALETTE_PDF.butter;

  // 1. Draw elastic connector curves to all anchored lines on pages
  for (const anchor of sticky.anchors ?? []) {
    const f = framesById.get(anchor.pageId);
    if (!f) continue;
    const ax = f.x + anchor.point.x;
    const ay = f.y + anchor.point.y;
    const stickyCenterX = box.x + box.width / 2;
    const side: "left" | "right" = stickyCenterX >= ax ? "right" : "left";
    const cardEdgeX = side === "right" ? box.x : box.x + box.width;
    const cardEdgeY = box.y + Math.min(box.height * 0.42, 40);
    const bend = Math.max(36, Math.min(140, Math.abs(cardEdgeX - ax) * 0.45));
    const dir = side === "right" ? 1 : -1;
    const bez = {
      x1: ax,
      y1: ay,
      cx1: ax + dir * bend,
      cy1: ay,
      cx2: cardEdgeX - dir * bend,
      cy2: cardEdgeY,
      x2: cardEdgeX,
      y2: cardEdgeY,
    };
    const steps = 16;
    let prevX = ax;
    let prevY = ay;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const omt = 1 - t;
      const bx = omt * omt * omt * bez.x1 + 3 * omt * omt * t * bez.cx1 + 3 * omt * t * t * bez.cx2 + t * t * t * bez.x2;
      const by = omt * omt * omt * bez.y1 + 3 * omt * omt * t * bez.cy1 + 3 * omt * t * t * bez.cy2 + t * t * t * bez.y2;
      page.drawLine({
        start: { x: toPdfX(prevX), y: toPdfY(prevY) },
        end: { x: toPdfX(bx), y: toPdfY(by) },
        thickness: 1.4,
        color: rgb(0.76, 0.42, 0.24),
        opacity: 0.85,
      });
      prevX = bx;
      prevY = by;
    }

    page.drawCircle({
      x: toPdfX(ax),
      y: toPdfY(ay),
      size: 3.2,
      color: rgb(0.76, 0.42, 0.24),
      opacity: 0.9,
    });
  }

  // 2. Draw sticky note card
  const pdfLeft = toPdfX(box.x);
  const pdfBottom = toPdfY(box.y + box.height);
  const headerH = Math.min(22, box.height);

  page.drawRectangle({
    x: pdfLeft,
    y: pdfBottom,
    width: box.width,
    height: box.height,
    color: rgb(pal.bg.r, pal.bg.g, pal.bg.b),
    borderColor: rgb(pal.border.r, pal.border.g, pal.border.b),
    borderWidth: 1,
  });

  page.drawRectangle({
    x: pdfLeft,
    y: pdfBottom + box.height - headerH,
    width: box.width,
    height: headerH,
    color: rgb(pal.header.r, pal.header.g, pal.header.b),
  });

  page.drawText("Sticky Note", {
    x: pdfLeft + 8,
    y: pdfBottom + box.height - headerH + 6,
    size: 8.5,
    font: boldFont,
    color: rgb(0.24, 0.2, 0.14),
  });

  // 3. Draw wrapped typed text inside the sticky note
  if (!sticky.folded && sticky.typedText.trim()) {
    const fontSize = 10;
    const lineHeight = 13.5;
    const maxTextW = Math.max(40, box.width - 16);
    const lines = wrapTextToLines(sticky.typedText, bodyFont, fontSize, maxTextW);
    let cursorY = pdfBottom + box.height - headerH - 14;
    for (const line of lines) {
      if (cursorY < pdfBottom + 6) break;
      if (line) {
        page.drawText(line, {
          x: pdfLeft + 8,
          y: cursorY,
          size: fontSize,
          font: bodyFont,
          color: rgb(0.14, 0.12, 0.1),
        });
      }
      cursorY -= lineHeight;
    }
  }

  // 4. Draw handwritten ink strokes inside the sticky note
  if (!sticky.folded && sticky.inkStrokes && sticky.inkStrokes.length > 0) {
    const bodyTopWorldY = box.y + headerH;
    for (const st of sticky.inkStrokes) {
      if (st.points.length < 2) continue;
      const sc = parseHexToRgb01(st.color);
      const inkCol = rgb(sc.r, sc.g, sc.b);
      for (let i = 1; i < st.points.length; i++) {
        const a = st.points[i - 1]!;
        const b = st.points[i]!;
        page.drawLine({
          start: { x: toPdfX(box.x + a.x), y: toPdfY(bodyTopWorldY + a.y) },
          end: { x: toPdfX(box.x + b.x), y: toPdfY(bodyTopWorldY + b.y) },
          thickness: Math.max(0.9, st.size * 0.75),
          color: inkCol,
          opacity: 0.9,
        });
      }
    }
  }
}

function appendNotesSummaryPages(
  outDoc: PDFDocument,
  bundle: StoredDocumentBundle,
  bodyFont: PDFFont,
  boldFont: PDFFont,
  italicFont: PDFFont,
): void {
  const PAGE_W = 612;
  const PAGE_H = 792;
  const MARGIN_X = 52;
  const MARGIN_TOP = 56;
  const MARGIN_BOTTOM = 52;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;

  const pageNumById = new Map(bundle.frames.map((f) => [f.id, f.index + 1]));
  let page = outDoc.addPage([PAGE_W, PAGE_H]);
  let cursorY = PAGE_H - MARGIN_TOP;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < MARGIN_BOTTOM) {
      page = outDoc.addPage([PAGE_W, PAGE_H]);
      cursorY = PAGE_H - MARGIN_TOP;
    }
  };

  // Document Header
  page.drawText("MARGINALIA -- NOTES & HIGHLIGHTS", {
    x: MARGIN_X,
    y: cursorY,
    size: 9,
    font: boldFont,
    color: rgb(0.68, 0.34, 0.22),
  });
  cursorY -= 22;

  const titleLines = wrapTextToLines(bundle.meta.title, boldFont, 18, CONTENT_W);
  for (const tl of titleLines) {
    page.drawText(tl, {
      x: MARGIN_X,
      y: cursorY,
      size: 18,
      font: boldFont,
      color: rgb(0.12, 0.11, 0.1),
    });
    cursorY -= 23;
  }

  const subtitleParts = [
    `${bundle.highlights.length} highlights & underlines`,
    `${(bundle.stickies ?? []).length} sticky notes`,
    `Exported ${new Date().toLocaleDateString()}`,
  ];
  if (bundle.meta.sourceUrl) subtitleParts.push(bundle.meta.sourceUrl);

  const subLines = wrapTextToLines(subtitleParts.join("  |  "), bodyFont, 9.5, CONTENT_W);
  for (const sl of subLines) {
    page.drawText(sl, {
      x: MARGIN_X,
      y: cursorY,
      size: 9.5,
      font: bodyFont,
      color: rgb(0.42, 0.4, 0.37),
    });
    cursorY -= 13;
  }

  cursorY -= 8;
  page.drawLine({
    start: { x: MARGIN_X, y: cursorY },
    end: { x: PAGE_W - MARGIN_X, y: cursorY },
    thickness: 0.75,
    color: rgb(0.82, 0.8, 0.76),
  });
  cursorY -= 22;

  // Section 1: Underlines & Highlights
  const highlights = bundle.highlights ?? [];
  const stickies = bundle.stickies ?? [];

  if (highlights.length === 0 && stickies.length === 0) {
    page.drawText("No underlines, highlights, or sticky notes recorded on this document yet.", {
      x: MARGIN_X,
      y: cursorY,
      size: 11,
      font: italicFont,
      color: rgb(0.45, 0.43, 0.4),
    });
    return;
  }

  if (highlights.length > 0) {
    ensureSpace(34);
    page.drawText(`Underlines & Highlights (${highlights.length})`, {
      x: MARGIN_X,
      y: cursorY,
      size: 13,
      font: boldFont,
      color: rgb(0.14, 0.13, 0.12),
    });
    cursorY -= 20;

    for (const hl of highlights) {
      const pNum = pageNumById.get(hl.pageId) ?? 1;
      const quoteLines = wrapTextToLines(`"${hl.exactText}"`, bodyFont, 11, CONTENT_W - 18);
      const ctxCombined = [hl.contextBefore, hl.exactText, hl.contextAfter]
        .filter(Boolean)
        .join(" ");
      const showCtx = ctxCombined.length > hl.exactText.length + 6;
      const ctxLines = showCtx ? wrapTextToLines(ctxCombined, italicFont, 9, CONTENT_W - 18) : [];

      const blockHeight = 16 + quoteLines.length * 14.5 + ctxLines.length * 12 + 12;
      ensureSpace(blockHeight);

      const barCol = parseHexToRgb01(hl.color, { r: 0.76, g: 0.35, b: 0.24 });
      const topY = cursorY + 8;

      page.drawText(
        `${hl.source === "pen-underline" ? "Underline" : "Highlight"}  |  Page ${pNum}`,
        {
          x: MARGIN_X + 12,
          y: cursorY,
          size: 8.5,
          font: boldFont,
          color: rgb(0.45, 0.42, 0.38),
        },
      );
      cursorY -= 14;

      for (const ql of quoteLines) {
        page.drawText(ql, {
          x: MARGIN_X + 12,
          y: cursorY,
          size: 11,
          font: bodyFont,
          color: rgb(0.11, 0.1, 0.09),
        });
        cursorY -= 14.5;
      }

      for (const cl of ctxLines) {
        page.drawText(cl, {
          x: MARGIN_X + 12,
          y: cursorY,
          size: 9,
          font: italicFont,
          color: rgb(0.46, 0.44, 0.4),
        });
        cursorY -= 12;
      }

      page.drawRectangle({
        x: MARGIN_X,
        y: cursorY + 8,
        width: 3,
        height: Math.max(14, topY - (cursorY + 8)),
        color: rgb(barCol.r, barCol.g, barCol.b),
      });

      cursorY -= 10;
    }
  }

  // Section 2: Sticky Notes
  if (stickies.length > 0) {
    cursorY -= 8;
    ensureSpace(38);
    page.drawText(`Sticky Notes (${stickies.length})`, {
      x: MARGIN_X,
      y: cursorY,
      size: 13,
      font: boldFont,
      color: rgb(0.14, 0.13, 0.12),
    });
    cursorY -= 20;

    for (const st of stickies) {
      const text = st.typedText.trim() || "(Handwritten sticky note)";
      const pId = st.pageId ?? st.anchors?.[0]?.pageId;
      const pNum = pId ? pageNumById.get(pId) : undefined;
      const anchorCount = st.anchors?.length ?? 0;
      const metaLabel = [
        pNum ? `Page ${pNum}` : "Desk Margin",
        anchorCount > 0 ? `Linked to ${anchorCount} ${anchorCount === 1 ? "line" : "lines"}` : "Standalone note",
      ].join("  |  ");

      const noteLines = wrapTextToLines(text, bodyFont, 10.5, CONTENT_W - 24);
      const cardH = 26 + noteLines.length * 14 + 10;
      ensureSpace(cardH + 10);

      const pal = STICKY_PALETTE_PDF[st.color] ?? STICKY_PALETTE_PDF.butter;
      const cardBottom = cursorY - cardH + 12;

      page.drawRectangle({
        x: MARGIN_X,
        y: cardBottom,
        width: CONTENT_W,
        height: cardH,
        color: rgb(pal.bg.r, pal.bg.g, pal.bg.b),
        borderColor: rgb(pal.border.r, pal.border.g, pal.border.b),
        borderWidth: 0.85,
      });

      page.drawText(metaLabel, {
        x: MARGIN_X + 12,
        y: cardBottom + cardH - 16,
        size: 8.5,
        font: boldFont,
        color: rgb(0.38, 0.34, 0.28),
      });

      let ny = cardBottom + cardH - 32;
      for (const nl of noteLines) {
        page.drawText(nl, {
          x: MARGIN_X + 12,
          y: ny,
          size: 10.5,
          font: bodyFont,
          color: rgb(0.13, 0.12, 0.1),
        });
        ny -= 14;
      }

      cursorY = cardBottom - 12;
    }
  }
}

/**
 * Exports a Marginalia document bundle (PDF, clipped web article, or demo essay)
 * together with all underlines, highlights, ink strokes, arrows, and multi-anchor
 * Sticky Notes (typed + handwritten ink) as a crisp, self-contained PDF file.
 */
export async function exportDocumentToPdf(
  bundle: StoredDocumentBundle,
  options: {
    mode: PdfExportMode;
    wordSpansByPage?: Map<string, TextWordSpan[]>;
  },
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  outDoc.setTitle(toWinAnsiSafe(bundle.meta.title));
  outDoc.setCreator("Marginalia");
  outDoc.setProducer("Marginalia Tactile Reading Studio");

  const bodyFont = await outDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const italicFont = await outDoc.embedFont(StandardFonts.HelveticaOblique);
  const serifFont = await outDoc.embedFont(StandardFonts.TimesRoman);

  if (options.mode !== "notes-summary") {
    const frames = bundle.frames.length > 0
      ? bundle.frames
      : [{ id: "p1", index: 0, x: 0, y: 0, width: 820, height: 1060, locked: true }];
    const framesById = new Map(frames.map((f) => [f.id, f]));

    // Load original PDF bytes once if source is PDF
    let srcPdfDoc: PDFDocument | null = null;
    if (bundle.meta.source === "pdf" && bundle.pdfBytes && bundle.pdfBytes.byteLength > 0) {
      try {
        srcPdfDoc = await PDFDocument.load(bundle.pdfBytes, { ignoreEncryption: true });
      } catch {
        srcPdfDoc = null;
      }
    }

    const allStickies = bundle.stickies ?? [];
    const allStrokes = bundle.strokes ?? [];
    const allHighlights = bundle.highlights ?? [];

    for (let pageIdx = 0; pageIdx < frames.length; pageIdx++) {
      const frame = frames[pageIdx]!;

      // Collect stickies & strokes belonging to this page (either anchored to it or overlapping its vertical band)
      const pageStickies = allStickies.filter((s) => {
        if (s.pageId === frame.id) return true;
        if (s.anchors?.some((a) => a.pageId === frame.id)) return true;
        if (s.space === "world") {
          const box = getStickyWorldBox(s, framesById);
          const midY = box.y + box.height / 2;
          return midY >= frame.y - 40 && midY <= frame.y + frame.height + 40;
        }
        return false;
      });

      const pageStrokes = allStrokes.filter((st) => {
        if (st.space === "page") return st.pageId === frame.id;
        const pts = getStrokeWorldPoints(st, framesById);
        return pts.some((p) => p.y >= frame.y - 40 && p.y <= frame.y + frame.height + 40);
      });

      const pageHighlights = allHighlights.filter((h) => h.pageId === frame.id);

      // Compute expanded bounding box so left/right margin stickies & ink NEVER clip!
      let minX = frame.x;
      let maxX = frame.x + frame.width;
      let minY = frame.y;
      let maxY = frame.y + frame.height;

      for (const s of pageStickies) {
        const box = getStickyWorldBox(s, framesById);
        minX = Math.min(minX, box.x - 18);
        maxX = Math.max(maxX, box.x + box.width + 18);
        minY = Math.min(minY, box.y - 18);
        maxY = Math.max(maxY, box.y + box.height + 18);
      }

      for (const st of pageStrokes) {
        for (const p of getStrokeWorldPoints(st, framesById)) {
          minX = Math.min(minX, p.x - 12);
          maxX = Math.max(maxX, p.x + 12);
          minY = Math.min(minY, p.y - 12);
          maxY = Math.max(maxY, p.y + 12);
        }
      }

      const pad = 20;
      minX -= pad;
      minY -= pad;
      maxX += pad;
      maxY += pad;

      // Cap extreme height for very long web articles by scaling uniformly into valid PDF dimensions (<= 14000pt)
      const rawW = Math.max(200, maxX - minX);
      const rawH = Math.max(200, maxY - minY);
      const scale = rawH > 13600 || rawW > 13600 ? Math.min(13600 / rawW, 13600 / rawH) : 1;
      const pdfW = rawW * scale;
      const pdfH = rawH * scale;

      const pdfPage = outDoc.addPage([pdfW, pdfH]);
      const toPdfX = (wx: number) => (wx - minX) * scale;
      const toPdfY = (wy: number) => pdfH - (wy - minY) * scale;

      // Subtle desk background when margins expanded beyond the paper
      const hasExpandedMargins =
        minX < frame.x - pad - 1 ||
        maxX > frame.x + frame.width + pad + 1 ||
        minY < frame.y - pad - 1 ||
        maxY > frame.y + frame.height + pad + 1;

      if (hasExpandedMargins) {
        pdfPage.drawRectangle({
          x: 0,
          y: 0,
          width: pdfW,
          height: pdfH,
          color: rgb(0.953, 0.945, 0.929),
        });
      }

      const paperLeft = toPdfX(frame.x);
      const paperBottom = toPdfY(frame.y + frame.height);
      const paperW = frame.width * scale;
      const paperH = frame.height * scale;

      // 1. Render base document content
      if (srcPdfDoc && pageIdx < srcPdfDoc.getPageCount()) {
        const embedded = await outDoc.embedPage(srcPdfDoc.getPage(pageIdx));
        pdfPage.drawPage(embedded, {
          x: paperLeft,
          y: paperBottom,
          width: paperW,
          height: paperH,
        });
      } else {
        // Warm tactile paper sheet for Web articles & Demo essay
        pdfPage.drawRectangle({
          x: paperLeft,
          y: paperBottom,
          width: paperW,
          height: paperH,
          color: rgb(0.992, 0.988, 0.976),
          borderColor: rgb(0.86, 0.84, 0.8),
          borderWidth: 0.75,
        });

        const spans = options.wordSpansByPage?.get(frame.id);
        if (spans && spans.length > 0) {
          for (const sp of spans) {
            const safeWord = toWinAnsiSafe(sp.text);
            if (!safeWord.trim()) continue;
            const fontSize = Math.max(7.5, Math.min(28, sp.rect.height * 0.76 * scale));
            pdfPage.drawText(safeWord, {
              x: toPdfX(frame.x + sp.rect.x),
              y: toPdfY(frame.y + sp.rect.y + sp.rect.height * 0.82),
              size: fontSize,
              font: serifFont,
              color: rgb(0.13, 0.12, 0.11),
            });
          }
        } else {
          // Fallback: clean typeset paragraphs extracted from snapshotHtml or document title
          const fallbackParas = bundle.snapshotHtml
            ? stripHtmlToParagraphs(bundle.snapshotHtml)
            : [bundle.meta.title];
          let ty = toPdfY(frame.y + 52);
          const marginIn = 44 * scale;
          const maxLineW = Math.max(120, paperW - marginIn * 2);
          for (const para of fallbackParas) {
            const lines = wrapTextToLines(para, serifFont, 11.5 * scale, maxLineW);
            for (const line of lines) {
              if (ty < paperBottom + 24) break;
              if (line) {
                pdfPage.drawText(line, {
                  x: paperLeft + marginIn,
                  y: ty,
                  size: 11.5 * scale,
                  font: serifFont,
                  color: rgb(0.14, 0.13, 0.12),
                });
              }
              ty -= 16 * scale;
            }
            ty -= 6 * scale;
          }
        }
      }

      // 2. Render text highlights (translucent word-height bars)
      for (const hl of pageHighlights) {
        if (hl.source === "pen-underline") continue;
        const c = parseHexToRgb01(hl.color, { r: 0.96, g: 0.84, b: 0.36 });
        for (const r of hl.rects) {
          pdfPage.drawRectangle({
            x: toPdfX(frame.x + r.x),
            y: toPdfY(frame.y + r.y + r.height),
            width: r.width * scale,
            height: r.height * scale,
            color: rgb(c.r, c.g, c.b),
            opacity: 0.34,
          });
        }
      }

      // 3. Render ink strokes, underlines & pointer arrows
      for (const st of pageStrokes) {
        drawStrokeOnPdfPage(pdfPage, st, framesById, toPdfX, toPdfY);
      }

      // 4. Render Sticky Notes + elastic connector arrows + handwritten sticky ink
      for (const sticky of pageStickies) {
        drawStickyOnPdfPage(pdfPage, sticky, framesById, toPdfX, toPdfY, bodyFont, boldFont);
      }

      // 5. Render freeform Text Boxes (typed or pen-to-text notes placed anywhere on page or margin)
      const pageTextBoxes = (bundle.textBoxes ?? []).filter((tb) => {
        if (!tb.text.trim()) return false;
        if (tb.space === "page") return tb.pageId === frame.id;
        return tb.y >= frame.y - 40 && tb.y <= frame.y + frame.height + 40;
      });
      for (const tb of pageTextBoxes) {
        const owner = tb.space === "page" && tb.pageId ? framesById.get(tb.pageId) : undefined;
        const wx = (owner?.x ?? 0) + tb.x;
        const wy = (owner?.y ?? 0) + tb.y;
        const tc = parseHexToRgb01(tb.color, { r: 0.12, g: 0.14, b: 0.16 });
        const fSize = Math.max(9, tb.fontSize * 0.85 * scale);
        const lines = wrapTextToLines(tb.text, bodyFont, fSize, Math.max(80, tb.width * scale));
        let cursorY = toPdfY(wy + tb.fontSize);
        for (const line of lines) {
          if (line) {
            pdfPage.drawText(line, {
              x: toPdfX(wx + 4),
              y: cursorY,
              size: fSize,
              font: bodyFont,
              color: rgb(tc.r, tc.g, tc.b),
            });
          }
          cursorY -= fSize * 1.38;
        }
      }
    }
  }

  if (options.mode === "annotated-with-notes" || options.mode === "notes-summary") {
    appendNotesSummaryPages(outDoc, bundle, bodyFont, boldFont, italicFont);
  }

  return outDoc.save();
}

export function triggerBinaryDownload(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
