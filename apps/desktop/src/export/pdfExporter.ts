import {
  PDFDocument,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import {
  extractInlinesPlainText,
  resolveHighlightRects,
  resolvePointAnchor,
  resolveStrokeTransform,
  type AnchorRef,
  type Block,
  type BlockBox,
  type BlockLayoutContext,
  type InlineNode,
  type InkStroke,
  type MarginaliaBlockDocument,
  type PageFrame,
  type StickyNote,
  type TextHighlight,
} from "@marginalia/shared";
import type { TextWordSpan } from "../ink/UnderlineTextMatcher";
import { base64ToUint8Array, type StoredDocumentBundle } from "../storage/libraryBridge";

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

function buildHiddenHostMapForDoc(
  blocks: Block[],
  openDisclosures?: Record<string, boolean>,
  activeTabs?: Record<string, string>,
): Map<string, string> {
  const hidden = new Map<string, string>();
  function walk(list: Block[], hostId?: string): void {
    for (const block of list) {
      if (hostId) hidden.set(block.id, hostId);
      switch (block.type) {
        case "disclosure": {
          const isOpen = openDisclosures?.[block.id] ?? block.defaultOpen;
          walk(block.children, hostId ?? (isOpen ? undefined : block.id));
          break;
        }
        case "tabs": {
          const activeTabId =
            activeTabs?.[block.id] ?? block.defaultTabId ?? block.tabs[0]?.id ?? "";
          for (const tab of block.tabs) {
            walk(tab.children, hostId ?? (tab.id === activeTabId ? undefined : block.id));
          }
          break;
        }
        case "blockquote":
        case "callout":
          walk(block.children, hostId);
          break;
        case "list":
          for (const item of block.items) walk(item.children, hostId);
          break;
        case "columns":
          for (const col of block.columns) walk(col, hostId);
          break;
        default:
          break;
      }
    }
  }
  walk(blocks, undefined);
  return hidden;
}

function buildFallbackLayoutContext(
  framesById: Map<string, PageFrame>,
  blockDoc?: MarginaliaBlockDocument,
  openDisclosures?: Record<string, boolean>,
  activeTabs?: Record<string, string>,
): BlockLayoutContext {
  const hiddenHostByBlockId = blockDoc
    ? buildHiddenHostMapForDoc(blockDoc.blocks, openDisclosures, activeTabs)
    : new Map<string, string>();

  return {
    framesById,
    getBlockBox(_pageId: string, blockId: string): BlockBox | null {
      const collapsedHostBlockId = hiddenHostByBlockId.get(blockId);
      if (collapsedHostBlockId) {
        return {
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          visible: false,
          collapsedHostBlockId,
        };
      }
      return null;
    },
    getTextRangeRects() {
      return null;
    },
  };
}

function getAnchorPageId(anchor: AnchorRef | undefined, fallbackPageId?: string): string | undefined {
  if (!anchor) return fallbackPageId;
  if (anchor.kind === "text-range" || anchor.kind === "block" || anchor.kind === "page") {
    return anchor.pageId;
  }
  if (anchor.kind === "span-pair") {
    return anchor.start.pageId;
  }
  return fallbackPageId;
}

function resolveAnchoredPointPlacement(
  item: {
    space: "page" | "world";
    pageId?: string;
    x: number;
    y: number;
    anchor?: AnchorRef;
  },
  framesById: Map<string, PageFrame>,
  layoutCtx?: BlockLayoutContext,
): { visible: boolean; x: number; y: number; resolvedPageId?: string } {
  const fallbackFrame =
    item.space === "page" && item.pageId ? framesById.get(item.pageId) : undefined;
  const fallbackWorld = {
    x: (fallbackFrame?.x ?? 0) + item.x,
    y: (fallbackFrame?.y ?? 0) + item.y,
  };

  if (!layoutCtx || !item.anchor) {
    return { visible: true, ...fallbackWorld, resolvedPageId: item.pageId };
  }

  const anchorPageId = getAnchorPageId(item.anchor, item.pageId);
  const anchorFrame = anchorPageId ? framesById.get(anchorPageId) : undefined;
  const fallbackLocal =
    item.space === "page"
      ? { x: item.x, y: item.y }
      : {
          x: item.x - (anchorFrame?.x ?? 0),
          y: item.y - (anchorFrame?.y ?? 0),
        };

  const resolved = resolvePointAnchor(
    item.anchor,
    item.pageId ?? anchorPageId,
    fallbackLocal,
    layoutCtx,
  );

  if (!resolved.visible) {
    if (item.space === "page") {
      return {
        visible: false,
        ...fallbackWorld,
        resolvedPageId: resolved.pageId ?? anchorPageId,
      };
    }
    return { visible: true, ...fallbackWorld, resolvedPageId: undefined };
  }

  const resFrame = resolved.pageId ? framesById.get(resolved.pageId) : anchorFrame;
  return {
    visible: true,
    x: (resFrame?.x ?? 0) + resolved.x,
    y: (resFrame?.y ?? 0) + resolved.y,
    resolvedPageId: resolved.pageId ?? anchorPageId,
  };
}

function getStickyWorldBox(
  s: StickyNote,
  framesById: Map<string, PageFrame>,
  layoutCtx?: BlockLayoutContext,
): { x: number; y: number; width: number; height: number } | null {
  const h = s.folded ? 32 : s.height;
  const placed = resolveAnchoredPointPlacement(s, framesById, layoutCtx);
  if (!placed.visible) return null;
  return { x: placed.x, y: placed.y, width: s.width, height: h };
}

function getStrokeWorldPoints(
  stroke: InkStroke,
  framesById: Map<string, PageFrame>,
  layoutCtx?: BlockLayoutContext,
): Array<{ x: number; y: number }> | null {
  if (layoutCtx) {
    const t = resolveStrokeTransform(stroke, layoutCtx);
    if (!t.visible) return null;
    const shape = t.snappedShapeOverride ?? stroke.snappedShape;
    if (shape) {
      return [
        { x: shape.x1 + t.ox + t.dx, y: shape.y1 + t.oy + t.dy },
        { x: shape.x2 + t.ox + t.dx, y: shape.y2 + t.oy + t.dy },
      ];
    }
    return stroke.points.map((p) => ({
      x: p.x + t.ox + t.dx,
      y: p.y + t.oy + t.dy,
    }));
  }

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
  layoutCtx?: BlockLayoutContext,
): void {
  const c = parseHexToRgb01(stroke.color);
  const color = rgb(c.r, c.g, c.b);
  const opacity = Math.max(0.15, Math.min(1, stroke.opacity ?? 0.85));
  const thickness = Math.max(1, stroke.tool === "highlighter" ? stroke.size * 3.4 : stroke.size * 0.85);
  const pts = getStrokeWorldPoints(stroke, framesById, layoutCtx);
  if (!pts || pts.length === 0) return;

  const resolvedShape = layoutCtx
    ? (resolveStrokeTransform(stroke, layoutCtx).snappedShapeOverride ?? stroke.snappedShape)
    : stroke.snappedShape;

  if (resolvedShape) {
    const p1 = pts[0]!;
    const p2 = pts[1]!;
    const x1 = toPdfX(p1.x);
    const y1 = toPdfY(p1.y);
    const x2 = toPdfX(p2.x);
    const y2 = toPdfY(p2.y);

    if (resolvedShape.kind === "arrow") {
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
  layoutCtx?: BlockLayoutContext,
): void {
  const box = getStickyWorldBox(sticky, framesById, layoutCtx);
  if (!box) return;
  const pal = STICKY_PALETTE_PDF[sticky.color] ?? STICKY_PALETTE_PDF.butter;

  // 1. Draw elastic connector curves to all anchored lines on pages
  for (const anchor of sticky.anchors ?? []) {
    const resolvedPt = layoutCtx
      ? resolvePointAnchor(anchor.anchor, anchor.pageId, anchor.point, layoutCtx)
      : { visible: true, pageId: anchor.pageId, x: anchor.point.x, y: anchor.point.y, isCollapsedFallback: false };
    if (!resolvedPt.visible && !resolvedPt.isCollapsedFallback) continue;
    const f = framesById.get(resolvedPt.pageId ?? anchor.pageId);
    if (!f) continue;
    const ax = f.x + resolvedPt.x;
    const ay = f.y + resolvedPt.y;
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
      if (!resolvedPt.isCollapsedFallback || s % 2 === 1) {
        page.drawLine({
          start: { x: toPdfX(prevX), y: toPdfY(prevY) },
          end: { x: toPdfX(bx), y: toPdfY(by) },
          thickness: 1.4,
          color: rgb(0.76, 0.42, 0.24),
          opacity: resolvedPt.isCollapsedFallback ? 0.65 : 0.85,
        });
      }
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

function inlinesToPdfText(inlines: InlineNode[]): string {
  let out = "";
  for (const node of inlines) {
    switch (node.type) {
      case "text":
        out += node.text;
        break;
      case "link":
        out += inlinesToPdfText(node.children);
        break;
      case "footnote-ref":
        out += `[${node.label}]`;
        break;
      case "inline-math":
        out += node.fallbackText || node.tex || "[math]";
        break;
      case "inline-image":
        out += node.alt ? `[${node.alt}]` : "[image]";
        break;
      case "badge":
        out += `[${node.text}]`;
        break;
      default: {
        const _exhaustive: never = node;
        void _exhaustive;
      }
    }
  }
  return out;
}

function wrapCodeLines(code: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = toWinAnsiSafe(code);
  const rawLines = safe.split("\n");
  const out: string[] = [];
  for (const raw of rawLines) {
    if (raw.length === 0) {
      out.push("");
      continue;
    }
    let current = "";
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]!;
      const candidate = current + ch;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) out.push(current);
        current = ch;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

async function tryEmbedDataUrlImage(
  outDoc: PDFDocument,
  dataUrl: string | undefined,
): Promise<PDFImage | null> {
  if (!dataUrl) return null;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  try {
    const cleanB64 = match[2]!.replace(/\s+/g, "");
    const bytes = base64ToUint8Array(cleanB64);
    const kind = match[1]!.toLowerCase();
    if (kind === "png") {
      return await outDoc.embedPng(bytes);
    }
    return await outDoc.embedJpg(bytes);
  } catch {
    return null;
  }
}

interface BlockPdfRenderCtx {
  outDoc: PDFDocument;
  page: PDFPage;
  cursorY: number;
  paperLeft: number;
  paperBottom: number;
  paperW: number;
  paperH: number;
  marginIn: number;
  scale: number;
  bodyFont: PDFFont;
  boldFont: PDFFont;
  italicFont: PDFFont;
  serifFont: PDFFont;
  monoFont: PDFFont;
  blockDoc: MarginaliaBlockDocument;
  openDisclosures?: Record<string, boolean>;
  activeTabs?: Record<string, string>;
  embeddedImages: Map<string, PDFImage | null>;
  ensureSpace: (neededPt: number) => void;
}

function getBlocksForFrame(
  blockDoc: MarginaliaBlockDocument,
  frame: PageFrame,
  pageIdx: number,
): { blocks: Block[]; includeFootnotes: boolean } {
  const hasAnyPaginatedFrame = blockDoc.blocks.length > 0 && Boolean(frame.blockIds?.length);
  if (hasAnyPaginatedFrame && frame.blockIds) {
    const idSet = new Set(frame.blockIds);
    const ordered: Block[] = [];
    const byId = new Map(blockDoc.blocks.map((b) => [b.id, b]));
    for (const id of frame.blockIds) {
      const b = byId.get(id);
      if (b) ordered.push(b);
    }
    // Include any blocks whose id matched in document order if omitted
    if (ordered.length === 0) {
      for (const b of blockDoc.blocks) {
        if (idSet.has(b.id)) ordered.push(b);
      }
    }
    return { blocks: ordered, includeFootnotes: false };
  }
  return {
    blocks: pageIdx === 0 ? blockDoc.blocks : [],
    includeFootnotes: pageIdx === 0,
  };
}

async function renderBlockListToPdf(
  ctx: BlockPdfRenderCtx,
  blocks: Block[],
  leftX: number,
  availW: number,
): Promise<void> {
  const s = ctx.scale;

  for (const block of blocks) {
    switch (block.type) {
      case "heading": {
        const sizeMap: Record<number, number> = {
          1: 19,
          2: 15.5,
          3: 13.5,
          4: 12,
          5: 11,
          6: 10.5,
        };
        const fontSize = (sizeMap[block.level] ?? 13) * s;
        const lineH = fontSize * 1.32;
        const text = inlinesToPdfText(block.inlines).trim();
        if (!text) break;
        const lines = wrapTextToLines(text, ctx.boldFont, fontSize, availW);
        ctx.cursorY -= 4 * s;
        ctx.ensureSpace(lines.length * lineH + 8 * s);
        for (const line of lines) {
          if (line) {
            ctx.page.drawText(line, {
              x: leftX,
              y: ctx.cursorY,
              size: fontSize,
              font: ctx.boldFont,
              color: rgb(0.11, 0.1, 0.09),
            });
          }
          ctx.cursorY -= lineH;
        }
        ctx.cursorY -= 5 * s;
        break;
      }

      case "paragraph": {
        const fontSize = 11 * s;
        const lineH = 15.5 * s;
        const text = inlinesToPdfText(block.inlines).trim();
        if (!text) break;
        const lines = wrapTextToLines(text, ctx.serifFont, fontSize, availW);
        for (const line of lines) {
          ctx.ensureSpace(lineH + 4 * s);
          if (line) {
            ctx.page.drawText(line, {
              x: leftX,
              y: ctx.cursorY,
              size: fontSize,
              font: ctx.serifFont,
              color: rgb(0.14, 0.13, 0.12),
            });
          }
          ctx.cursorY -= lineH;
        }
        ctx.cursorY -= 6 * s;
        break;
      }

      case "divider": {
        ctx.ensureSpace(16 * s);
        ctx.cursorY -= 4 * s;
        ctx.page.drawLine({
          start: { x: leftX, y: ctx.cursorY },
          end: { x: leftX + availW, y: ctx.cursorY },
          thickness: Math.max(0.5, 0.75 * s),
          color: rgb(0.82, 0.8, 0.76),
        });
        ctx.cursorY -= 12 * s;
        break;
      }

      case "blockquote": {
        const startPage = ctx.page;
        const topY = ctx.cursorY + 6 * s;
        const indent = 14 * s;
        await renderBlockListToPdf(ctx, block.children, leftX + indent, Math.max(80, availW - indent));
        if (block.citation?.trim()) {
          const citSize = 9.5 * s;
          const citLines = wrapTextToLines(
            `-- ${block.citation.trim()}`,
            ctx.italicFont,
            citSize,
            Math.max(80, availW - indent),
          );
          for (const cl of citLines) {
            ctx.ensureSpace(13 * s);
            if (cl) {
              ctx.page.drawText(cl, {
                x: leftX + indent,
                y: ctx.cursorY,
                size: citSize,
                font: ctx.italicFont,
                color: rgb(0.42, 0.4, 0.36),
              });
            }
            ctx.cursorY -= 13 * s;
          }
        }
        if (ctx.page === startPage && topY > ctx.cursorY + 6 * s) {
          startPage.drawRectangle({
            x: leftX + 2 * s,
            y: ctx.cursorY + 6 * s,
            width: Math.max(1.5, 2.5 * s),
            height: topY - (ctx.cursorY + 6 * s),
            color: rgb(0.72, 0.46, 0.34),
          });
        }
        ctx.cursorY -= 5 * s;
        break;
      }

      case "callout": {
        const toneColors: Record<string, { bg: Rgb01; bar: Rgb01 }> = {
          note: { bg: { r: 0.953, g: 0.949, b: 0.933 }, bar: { r: 0.45, g: 0.48, b: 0.56 } },
          info: { bg: { r: 0.925, g: 0.953, b: 0.984 }, bar: { r: 0.25, g: 0.52, b: 0.78 } },
          tip: { bg: { r: 0.925, g: 0.965, b: 0.937 }, bar: { r: 0.24, g: 0.58, b: 0.39 } },
          warning: { bg: { r: 0.988, g: 0.949, b: 0.894 }, bar: { r: 0.82, g: 0.48, b: 0.16 } },
          quote: { bg: { r: 0.965, g: 0.945, b: 0.925 }, bar: { r: 0.68, g: 0.36, b: 0.26 } },
        };
        const pal = toneColors[block.tone] ?? toneColors.note!;
        ctx.ensureSpace(34 * s);
        const startPage = ctx.page;
        const padX = 12 * s;
        const topY = ctx.cursorY + 8 * s;
        ctx.cursorY -= 6 * s;
        if (block.title?.trim()) {
          const titleSize = 10.5 * s;
          const titleLines = wrapTextToLines(
            block.title.trim(),
            ctx.boldFont,
            titleSize,
            Math.max(80, availW - padX * 2),
          );
          for (const tl of titleLines) {
            ctx.ensureSpace(14 * s);
            if (tl) {
              ctx.page.drawText(tl, {
                x: leftX + padX,
                y: ctx.cursorY,
                size: titleSize,
                font: ctx.boldFont,
                color: rgb(pal.bar.r, pal.bar.g, pal.bar.b),
              });
            }
            ctx.cursorY -= 14 * s;
          }
          ctx.cursorY -= 2 * s;
        }
        await renderBlockListToPdf(
          ctx,
          block.children,
          leftX + padX,
          Math.max(80, availW - padX * 2),
        );
        if (ctx.page === startPage && topY > ctx.cursorY + 4 * s) {
          const boxBottom = ctx.cursorY + 4 * s;
          const boxH = topY - boxBottom;
          startPage.drawRectangle({
            x: leftX,
            y: boxBottom,
            width: availW,
            height: boxH,
            borderColor: rgb(pal.bar.r, pal.bar.g, pal.bar.b),
            borderWidth: 0.65,
          });
          startPage.drawRectangle({
            x: leftX,
            y: boxBottom,
            width: Math.max(2, 3 * s),
            height: boxH,
            color: rgb(pal.bar.r, pal.bar.g, pal.bar.b),
          });
        }
        ctx.cursorY -= 8 * s;
        break;
      }

      case "list": {
        const fontSize = 10.8 * s;
        const lineH = 15 * s;
        const startNum = block.start ?? 1;
        const markerW = 18 * s;
        for (let i = 0; i < block.items.length; i++) {
          const item = block.items[i]!;
          const marker =
            typeof item.checked === "boolean"
              ? item.checked
                ? "[x]"
                : "[ ]"
              : block.ordered
                ? `${startNum + i}.`
                : "*";
          const itemText = item.inlines ? inlinesToPdfText(item.inlines).trim() : "";
          if (itemText) {
            const lines = wrapTextToLines(
              itemText,
              ctx.serifFont,
              fontSize,
              Math.max(70, availW - markerW),
            );
            ctx.ensureSpace(lineH + 2 * s);
            ctx.page.drawText(toWinAnsiSafe(marker), {
              x: leftX + 2 * s,
              y: ctx.cursorY,
              size: fontSize,
              font: ctx.boldFont,
              color: rgb(0.32, 0.3, 0.27),
            });
            for (const line of lines) {
              ctx.ensureSpace(lineH);
              if (line) {
                ctx.page.drawText(line, {
                  x: leftX + markerW,
                  y: ctx.cursorY,
                  size: fontSize,
                  font: ctx.serifFont,
                  color: rgb(0.14, 0.13, 0.12),
                });
              }
              ctx.cursorY -= lineH;
            }
          }
          if (item.children.length > 0) {
            await renderBlockListToPdf(
              ctx,
              item.children,
              leftX + markerW,
              Math.max(70, availW - markerW),
            );
          }
        }
        ctx.cursorY -= 5 * s;
        break;
      }

      case "columns": {
        const colCount = Math.max(1, block.columns.length);
        if (colCount === 1 || availW < 240 * s) {
          for (const col of block.columns) {
            await renderBlockListToPdf(ctx, col, leftX, availW);
          }
        } else {
          const gap = 14 * s;
          const colW = (availW - gap * (colCount - 1)) / colCount;
          const startY = ctx.cursorY;
          const startPage = ctx.page;
          const startPaperBottom = ctx.paperBottom;
          const startPageIdx = ctx.outDoc.getPages().indexOf(startPage);
          let furthestPage = startPage;
          let furthestPageIdx = startPageIdx;
          let minEndY = startY;
          let endPaperBottom = startPaperBottom;
          for (let c = 0; c < colCount; c++) {
            ctx.page = startPage;
            ctx.cursorY = startY;
            ctx.paperBottom = startPaperBottom;
            await renderBlockListToPdf(
              ctx,
              block.columns[c]!,
              leftX + c * (colW + gap),
              colW,
            );
            const endPageIdx = ctx.outDoc.getPages().indexOf(ctx.page);
            if (endPageIdx > furthestPageIdx) {
              furthestPage = ctx.page;
              furthestPageIdx = endPageIdx;
              minEndY = ctx.cursorY;
              endPaperBottom = ctx.paperBottom;
            } else if (endPageIdx === furthestPageIdx && ctx.cursorY < minEndY) {
              minEndY = ctx.cursorY;
            }
          }
          ctx.page = furthestPage;
          ctx.paperBottom = endPaperBottom;
          ctx.cursorY = minEndY - 4 * s;
        }
        break;
      }

      case "table": {
        if (block.caption?.trim()) {
          const capLines = wrapTextToLines(block.caption.trim(), ctx.italicFont, 9.5 * s, availW);
          for (const cl of capLines) {
            ctx.ensureSpace(13 * s);
            if (cl) {
              ctx.page.drawText(cl, {
                x: leftX,
                y: ctx.cursorY,
                size: 9.5 * s,
                font: ctx.italicFont,
                color: rgb(0.38, 0.36, 0.33),
              });
            }
            ctx.cursorY -= 13 * s;
          }
        }
        const allRows = [
          ...block.headers.map((row) => ({ cells: row, isHeader: true })),
          ...block.rows.map((row) => ({ cells: row, isHeader: false })),
        ];
        const colCount = Math.max(
          1,
          ...allRows.map((r) => r.cells.length),
        );
        const colW = availW / colCount;
        const cellPad = 5 * s;
        const fontSize = 9.2 * s;
        const lineH = 12 * s;

        for (const row of allRows) {
          const font = row.isHeader ? ctx.boldFont : ctx.bodyFont;
          const wrappedCells = row.cells.map((cell) =>
            wrapTextToLines(
              inlinesToPdfText(cell).trim() || " ",
              font,
              fontSize,
              Math.max(24, colW - cellPad * 2),
            ),
          );
          const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
          const rowH = maxLines * lineH + cellPad * 1.6;
          ctx.ensureSpace(rowH + 2 * s);
          const rowTop = ctx.cursorY + lineH * 0.7;
          const rowBottom = rowTop - rowH;

          if (row.isHeader) {
            ctx.page.drawRectangle({
              x: leftX,
              y: rowBottom,
              width: availW,
              height: rowH,
              color: rgb(0.935, 0.925, 0.905),
              borderColor: rgb(0.78, 0.76, 0.72),
              borderWidth: 0.6,
            });
          } else {
            ctx.page.drawRectangle({
              x: leftX,
              y: rowBottom,
              width: availW,
              height: rowH,
              borderColor: rgb(0.84, 0.82, 0.78),
              borderWidth: 0.5,
            });
          }

          for (let c = 0; c < row.cells.length; c++) {
            const cellX = leftX + c * colW;
            if (c > 0) {
              ctx.page.drawLine({
                start: { x: cellX, y: rowBottom },
                end: { x: cellX, y: rowBottom + rowH },
                thickness: 0.5,
                color: rgb(0.84, 0.82, 0.78),
              });
            }
            const lines = wrappedCells[c] ?? [];
            let cy = rowBottom + rowH - cellPad - fontSize * 0.75;
            for (const line of lines) {
              if (line.trim()) {
                ctx.page.drawText(line, {
                  x: cellX + cellPad,
                  y: cy,
                  size: fontSize,
                  font,
                  color: rgb(0.14, 0.13, 0.12),
                });
              }
              cy -= lineH;
            }
          }
          ctx.cursorY = rowBottom - lineH * 0.7;
        }
        ctx.cursorY -= 8 * s;
        break;
      }

      case "code": {
        const fontSize = 8.8 * s;
        const lineH = 12 * s;
        const padX = 10 * s;
        const padY = 8 * s;
        const codeLines = wrapCodeLines(
          block.code,
          ctx.monoFont,
          fontSize,
          Math.max(80, availW - padX * 2),
        );
        const headerLabel = [block.language, block.caption].filter(Boolean).join(" -- ");
        const minBottomMargin = 26 * s;

        let lineIdx = 0;
        let isFirstSlice = true;
        while (lineIdx < codeLines.length || isFirstSlice) {
          const headerH = isFirstSlice && headerLabel ? 14 * s : 0;
          const minNeeded = padY * 2 + headerH + lineH;
          ctx.ensureSpace(minNeeded);

          const boxTop = ctx.cursorY + 6 * s;
          const availSliceH = Math.max(minNeeded, boxTop - (ctx.paperBottom + minBottomMargin));
          const maxLinesFit = Math.max(
            1,
            Math.floor((availSliceH - padY * 2 - headerH) / lineH),
          );
          const remaining = Math.max(0, codeLines.length - lineIdx);
          const sliceCount = remaining === 0 ? 0 : Math.min(remaining, maxLinesFit);
          const sliceH = sliceCount * lineH + padY * 2 + headerH;
          const boxBottom = boxTop - sliceH;

          ctx.page.drawRectangle({
            x: leftX,
            y: boxBottom,
            width: availW,
            height: sliceH,
            color: rgb(0.955, 0.949, 0.937),
            borderColor: rgb(0.83, 0.81, 0.77),
            borderWidth: 0.65,
          });

          let cy = ctx.cursorY - 2 * s;
          if (isFirstSlice && headerLabel) {
            ctx.page.drawText(toWinAnsiSafe(headerLabel), {
              x: leftX + padX,
              y: cy,
              size: 8 * s,
              font: ctx.boldFont,
              color: rgb(0.42, 0.4, 0.37),
            });
            cy -= 14 * s;
          }

          for (let i = 0; i < sliceCount; i++) {
            const cl = codeLines[lineIdx + i]!;
            if (cl) {
              ctx.page.drawText(cl, {
                x: leftX + padX,
                y: cy,
                size: fontSize,
                font: ctx.monoFont,
                color: rgb(0.16, 0.15, 0.14),
              });
            }
            cy -= lineH;
          }

          lineIdx += sliceCount;
          isFirstSlice = false;
          ctx.cursorY = boxBottom - 10 * s;
        }
        break;
      }

      case "math": {
        const text = (block.fallbackText || block.tex || "[Math]").trim();
        const fontSize = 10 * s;
        const lineH = 14 * s;
        const lines = wrapTextToLines(text, ctx.monoFont, fontSize, Math.max(80, availW - 20 * s));
        const boxH = lines.length * lineH + 14 * s;
        ctx.ensureSpace(boxH + 4 * s);
        const boxBottom = ctx.cursorY + 6 * s - boxH;
        ctx.page.drawRectangle({
          x: leftX,
          y: boxBottom,
          width: availW,
          height: boxH,
          color: rgb(0.965, 0.961, 0.949),
          borderColor: rgb(0.84, 0.82, 0.78),
          borderWidth: 0.55,
        });
        let cy = ctx.cursorY - 4 * s;
        for (const ml of lines) {
          if (ml) {
            ctx.page.drawText(ml, {
              x: leftX + 10 * s,
              y: cy,
              size: fontSize,
              font: ctx.monoFont,
              color: rgb(0.16, 0.15, 0.14),
            });
          }
          cy -= lineH;
        }
        ctx.cursorY = boxBottom - 10 * s;
        break;
      }

      case "image": {
        const asset = ctx.blockDoc.assets[block.assetId];
        const embedded = ctx.embeddedImages.get(block.assetId) ?? null;
        if (embedded) {
          const maxW = availW;
          const maxH = Math.min(260 * s, ctx.paperH * 0.45);
          const iw = embedded.width || block.naturalWidth || 320;
          const ih = embedded.height || block.naturalHeight || 200;
          const imgScale = Math.min(maxW / iw, maxH / ih, 1);
          const drawW = iw * imgScale;
          const drawH = ih * imgScale;
          ctx.ensureSpace(drawH + 22 * s);
          const imgBottom = ctx.cursorY + 4 * s - drawH;
          ctx.page.drawImage(embedded, {
            x: leftX,
            y: imgBottom,
            width: drawW,
            height: drawH,
          });
          ctx.cursorY = imgBottom - 12 * s;
        } else {
          const label = `[Image: ${block.alt || asset?.originalUrl || block.assetId}]`;
          const lines = wrapTextToLines(label, ctx.italicFont, 9.5 * s, Math.max(80, availW - 16 * s));
          const boxH = lines.length * 13 * s + 12 * s;
          ctx.ensureSpace(boxH + 6 * s);
          const boxBottom = ctx.cursorY + 4 * s - boxH;
          ctx.page.drawRectangle({
            x: leftX,
            y: boxBottom,
            width: availW,
            height: boxH,
            color: rgb(0.96, 0.955, 0.942),
            borderColor: rgb(0.82, 0.8, 0.76),
            borderWidth: 0.6,
          });
          let cy = ctx.cursorY - 5 * s;
          for (const l of lines) {
            if (l) {
              ctx.page.drawText(l, {
                x: leftX + 8 * s,
                y: cy,
                size: 9.5 * s,
                font: ctx.italicFont,
                color: rgb(0.36, 0.34, 0.31),
              });
            }
            cy -= 13 * s;
          }
          ctx.cursorY = boxBottom - 10 * s;
        }

        if (block.caption?.trim()) {
          const capLines = wrapTextToLines(block.caption.trim(), ctx.italicFont, 9 * s, availW);
          for (const cl of capLines) {
            ctx.ensureSpace(12 * s);
            if (cl) {
              ctx.page.drawText(cl, {
                x: leftX,
                y: ctx.cursorY,
                size: 9 * s,
                font: ctx.italicFont,
                color: rgb(0.4, 0.38, 0.35),
              });
            }
            ctx.cursorY -= 12 * s;
          }
          ctx.cursorY -= 4 * s;
        }
        break;
      }

      case "disclosure": {
        const isOpen = ctx.openDisclosures?.[block.id] ?? block.defaultOpen;
        const summaryText = inlinesToPdfText(block.summary).trim() || "Details";
        const prefix = isOpen ? "(v) " : "(>) ";
        const suffix = isOpen ? "" : " [Collapsed]";
        const headerLines = wrapTextToLines(
          `${prefix}${summaryText}${suffix}`,
          ctx.boldFont,
          10 * s,
          Math.max(80, availW - 16 * s),
        );
        const headerH = headerLines.length * 13.5 * s + 10 * s;
        ctx.ensureSpace(headerH + 6 * s);
        const headerBottom = ctx.cursorY + 6 * s - headerH;

        ctx.page.drawRectangle({
          x: leftX,
          y: headerBottom,
          width: availW,
          height: headerH,
          color: rgb(0.945, 0.937, 0.922),
          borderColor: rgb(0.81, 0.79, 0.75),
          borderWidth: 0.65,
        });

        let hy = ctx.cursorY - 3 * s;
        for (const hl of headerLines) {
          if (hl) {
            ctx.page.drawText(hl, {
              x: leftX + 8 * s,
              y: hy,
              size: 10 * s,
              font: ctx.boldFont,
              color: rgb(0.22, 0.2, 0.18),
            });
          }
          hy -= 13.5 * s;
        }
        ctx.cursorY = headerBottom - 10 * s;

        if (isOpen && block.children.length > 0) {
          await renderBlockListToPdf(
            ctx,
            block.children,
            leftX + 12 * s,
            Math.max(80, availW - 12 * s),
          );
        }
        ctx.cursorY -= 4 * s;
        break;
      }

      case "tabs": {
        if (block.tabs.length === 0) break;
        const activeTabId =
          ctx.activeTabs?.[block.id] ?? block.defaultTabId ?? block.tabs[0]!.id;
        const activeTab = block.tabs.find((t) => t.id === activeTabId) ?? block.tabs[0]!;
        const labelStrip = block.tabs
          .map((t) => (t.id === activeTab.id ? `[${t.label}]` : t.label))
          .join("   ");
        const stripLines = wrapTextToLines(labelStrip, ctx.boldFont, 9.5 * s, availW);
        ctx.ensureSpace(stripLines.length * 13 * s + 12 * s);
        for (const sl of stripLines) {
          if (sl) {
            ctx.page.drawText(sl, {
              x: leftX,
              y: ctx.cursorY,
              size: 9.5 * s,
              font: ctx.boldFont,
              color: rgb(0.32, 0.28, 0.24),
            });
          }
          ctx.cursorY -= 13 * s;
        }
        ctx.page.drawLine({
          start: { x: leftX, y: ctx.cursorY + 4 * s },
          end: { x: leftX + availW, y: ctx.cursorY + 4 * s },
          thickness: 0.6,
          color: rgb(0.8, 0.78, 0.74),
        });
        ctx.cursorY -= 8 * s;
        await renderBlockListToPdf(ctx, activeTab.children, leftX, availW);
        ctx.cursorY -= 4 * s;
        break;
      }

      case "svg-figure": {
        const text = `[Diagram: ${(block.fallbackText || block.caption || "SVG figure").trim()}]`;
        const lines = wrapTextToLines(text, ctx.italicFont, 9.5 * s, Math.max(80, availW - 16 * s));
        const boxH = lines.length * 13 * s + 12 * s;
        ctx.ensureSpace(boxH + 6 * s);
        const boxBottom = ctx.cursorY + 4 * s - boxH;
        ctx.page.drawRectangle({
          x: leftX,
          y: boxBottom,
          width: availW,
          height: boxH,
          color: rgb(0.96, 0.955, 0.942),
          borderColor: rgb(0.82, 0.8, 0.76),
          borderWidth: 0.6,
        });
        let cy = ctx.cursorY - 5 * s;
        for (const l of lines) {
          if (l) {
            ctx.page.drawText(l, {
              x: leftX + 8 * s,
              y: cy,
              size: 9.5 * s,
              font: ctx.italicFont,
              color: rgb(0.35, 0.33, 0.3),
            });
          }
          cy -= 13 * s;
        }
        ctx.cursorY = boxBottom - 10 * s;
        break;
      }

      case "raw-fragment": {
        const text = (block.fallbackText || "[Embedded content]").trim();
        const lines = wrapTextToLines(text, ctx.bodyFont, 9.5 * s, Math.max(80, availW - 16 * s));
        const boxH = lines.length * 13 * s + 12 * s;
        ctx.ensureSpace(boxH + 6 * s);
        const boxBottom = ctx.cursorY + 4 * s - boxH;
        ctx.page.drawRectangle({
          x: leftX,
          y: boxBottom,
          width: availW,
          height: boxH,
          color: rgb(0.968, 0.965, 0.953),
          borderColor: rgb(0.84, 0.82, 0.78),
          borderWidth: 0.55,
        });
        let cy = ctx.cursorY - 5 * s;
        for (const l of lines) {
          if (l) {
            ctx.page.drawText(l, {
              x: leftX + 8 * s,
              y: cy,
              size: 9.5 * s,
              font: ctx.bodyFont,
              color: rgb(0.24, 0.22, 0.2),
            });
          }
          cy -= 13 * s;
        }
        ctx.cursorY = boxBottom - 10 * s;
        break;
      }

      default: {
        const _exhaustive: never = block;
        void _exhaustive;
      }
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
    layoutCtx?: BlockLayoutContext;
    openDisclosures?: Record<string, boolean>;
    activeTabs?: Record<string, string>;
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
  const monoFont = await outDoc.embedFont(StandardFonts.Courier);

  if (options.mode !== "notes-summary") {
    const frames = bundle.frames.length > 0
      ? bundle.frames
      : [{ id: "p1", index: 0, x: 0, y: 0, width: 820, height: 1060, locked: true }];
    const framesById = new Map(frames.map((f) => [f.id, f]));
    const effectiveLayoutCtx =
      options.layoutCtx ??
      buildFallbackLayoutContext(
        framesById,
        bundle.blockDoc,
        options.openDisclosures,
        options.activeTabs,
      );

    // Pre-embed blockDoc image assets once
    const embeddedImages = new Map<string, PDFImage | null>();
    if (bundle.blockDoc) {
      for (const [assetId, asset] of Object.entries(bundle.blockDoc.assets ?? {})) {
        embeddedImages.set(assetId, await tryEmbedDataUrlImage(outDoc, asset.dataUrl));
      }
    }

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

      // Collect stickies & strokes belonging to this page (resolved via AnchorResolver)
      const pageStickies = allStickies.filter((s) => {
        const placed = resolveAnchoredPointPlacement(s, framesById, effectiveLayoutCtx);
        if (!placed.visible) return false;
        if (s.anchor && placed.resolvedPageId) return placed.resolvedPageId === frame.id;
        if (s.pageId === frame.id) return true;
        if (s.anchors?.some((a) => a.pageId === frame.id)) return true;
        if (s.space === "world") {
          const h = s.folded ? 32 : s.height;
          const midY = placed.y + h / 2;
          return midY >= frame.y - 40 && midY <= frame.y + frame.height + 40;
        }
        return false;
      });

      const pageStrokes = allStrokes.filter((st) => {
        const pts = getStrokeWorldPoints(st, framesById, effectiveLayoutCtx);
        if (!pts) return false;
        if (st.space === "page") return st.pageId === frame.id;
        return pts.some((p) => p.y >= frame.y - 40 && p.y <= frame.y + frame.height + 40);
      });

      const pageHighlights = allHighlights.filter((h) => h.pageId === frame.id);

      // Compute expanded bounding box so left/right margin stickies & ink NEVER clip!
      let minX = frame.x;
      let maxX = frame.x + frame.width;
      let minY = frame.y;
      let maxY = frame.y + frame.height;

      for (const s of pageStickies) {
        const box = getStickyWorldBox(s, framesById, effectiveLayoutCtx);
        if (!box) continue;
        minX = Math.min(minX, box.x - 18);
        maxX = Math.max(maxX, box.x + box.width + 18);
        minY = Math.min(minY, box.y - 18);
        maxY = Math.max(maxY, box.y + box.height + 18);
      }

      for (const st of pageStrokes) {
        const pts = getStrokeWorldPoints(st, framesById, effectiveLayoutCtx);
        if (!pts) continue;
        for (const p of pts) {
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

      const overflowPages: PDFPage[] = [];
      const pageChain: PDFPage[] = [pdfPage];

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
        // Warm tactile paper sheet for Web articles, Block-IR docs & Demo essay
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
        if (bundle.blockDoc) {
          const { blocks: frameBlocks, includeFootnotes } = getBlocksForFrame(
            bundle.blockDoc,
            frame,
            pageIdx,
          );
          const marginIn = 44 * scale;
          const availW = Math.max(120, paperW - marginIn * 2);
          const blockCtx: BlockPdfRenderCtx = {
            outDoc,
            page: pdfPage,
            cursorY: toPdfY(frame.y + 46),
            paperLeft,
            paperBottom,
            paperW,
            paperH,
            marginIn,
            scale,
            bodyFont,
            boldFont,
            italicFont,
            serifFont,
            monoFont,
            blockDoc: bundle.blockDoc,
            openDisclosures: options.openDisclosures,
            activeTabs: options.activeTabs,
            embeddedImages,
            ensureSpace: (neededPt: number) => {
              if (blockCtx.cursorY - neededPt < blockCtx.paperBottom + 26 * scale) {
                const currIdx = pageChain.indexOf(blockCtx.page);
                if (currIdx !== -1 && currIdx + 1 < pageChain.length) {
                  blockCtx.page = pageChain[currIdx + 1]!;
                  blockCtx.paperLeft = paperLeft;
                  blockCtx.paperBottom = 0;
                  blockCtx.cursorY = paperH - 46 * scale;
                  return;
                }
                const contPage = outDoc.addPage([pdfW, paperH]);
                if (hasExpandedMargins) {
                  contPage.drawRectangle({
                    x: 0,
                    y: 0,
                    width: pdfW,
                    height: paperH,
                    color: rgb(0.953, 0.945, 0.929),
                  });
                }
                contPage.drawRectangle({
                  x: paperLeft,
                  y: 0,
                  width: paperW,
                  height: paperH,
                  color: rgb(0.992, 0.988, 0.976),
                  borderColor: rgb(0.86, 0.84, 0.8),
                  borderWidth: 0.75,
                });
                overflowPages.push(contPage);
                pageChain.push(contPage);
                blockCtx.page = contPage;
                blockCtx.paperLeft = paperLeft;
                blockCtx.paperBottom = 0;
                blockCtx.cursorY = paperH - 46 * scale;
              }
            },
          };

          if (frameBlocks.length > 0) {
            await renderBlockListToPdf(blockCtx, frameBlocks, paperLeft + marginIn, availW);
          } else if (pageIdx === 0) {
            blockCtx.page.drawText(toWinAnsiSafe(bundle.meta.title), {
              x: paperLeft + marginIn,
              y: blockCtx.cursorY,
              size: 16 * scale,
              font: boldFont,
              color: rgb(0.12, 0.11, 0.1),
            });
          }

          const isLastFrame = pageIdx === frames.length - 1;
          const footnoteEntries = Object.entries(bundle.blockDoc.footnotes ?? {});
          if ((includeFootnotes || isLastFrame) && footnoteEntries.length > 0) {
            blockCtx.cursorY -= 8 * scale;
            blockCtx.ensureSpace(36 * scale);
            blockCtx.page.drawLine({
              start: { x: blockCtx.paperLeft + marginIn, y: blockCtx.cursorY + 8 * scale },
              end: { x: blockCtx.paperLeft + marginIn + availW, y: blockCtx.cursorY + 8 * scale },
              thickness: 0.65,
              color: rgb(0.8, 0.78, 0.74),
            });
            blockCtx.cursorY -= 6 * scale;
            blockCtx.page.drawText("Footnotes", {
              x: blockCtx.paperLeft + marginIn,
              y: blockCtx.cursorY,
              size: 10.5 * scale,
              font: boldFont,
              color: rgb(0.32, 0.3, 0.27),
            });
            blockCtx.cursorY -= 14 * scale;
            for (const [fnId, fnBlocks] of footnoteEntries) {
              blockCtx.ensureSpace(18 * scale);
              blockCtx.page.drawText(toWinAnsiSafe(`[${fnId}]`), {
                x: blockCtx.paperLeft + marginIn,
                y: blockCtx.cursorY,
                size: 9 * scale,
                font: boldFont,
                color: rgb(0.42, 0.38, 0.34),
              });
              await renderBlockListToPdf(
                blockCtx,
                fnBlocks,
                blockCtx.paperLeft + marginIn + 26 * scale,
                Math.max(80, availW - 26 * scale),
              );
            }
          }
        } else if (spans && spans.length > 0) {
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

      // 2. Render text highlights (translucent word-height bars, resolved via AnchorResolver)
      for (const hl of pageHighlights) {
        if (hl.source === "pen-underline") continue;
        const resolved = resolveHighlightRects(hl, effectiveLayoutCtx);
        if (!resolved.visible) continue;
        const c = parseHexToRgb01(hl.color, { r: 0.96, g: 0.84, b: 0.36 });
        for (const r of resolved.rects) {
          let targetPage = pdfPage;
          let targetY = toPdfY(frame.y + r.y + r.height);
          if (r.y > frame.height && overflowPages.length > 0) {
            const overflowIdx = Math.min(
              overflowPages.length - 1,
              Math.floor((r.y - frame.height) / frame.height),
            );
            targetPage = overflowPages[overflowIdx]!;
            const localOverflowY = r.y - (overflowIdx + 1) * frame.height;
            targetY = paperH - (localOverflowY + r.height) * scale;
          }
          targetPage.drawRectangle({
            x: toPdfX(frame.x + r.x),
            y: targetY,
            width: r.width * scale,
            height: r.height * scale,
            color: rgb(c.r, c.g, c.b),
            opacity: 0.34,
          });
        }
      }

      // 3. Render ink strokes, underlines & pointer arrows (resolved via AnchorResolver)
      for (const st of pageStrokes) {
        drawStrokeOnPdfPage(pdfPage, st, framesById, toPdfX, toPdfY, effectiveLayoutCtx);
      }

      // 4. Render Sticky Notes + elastic connector arrows + handwritten sticky ink
      for (const sticky of pageStickies) {
        drawStickyOnPdfPage(
          pdfPage,
          sticky,
          framesById,
          toPdfX,
          toPdfY,
          bodyFont,
          boldFont,
          effectiveLayoutCtx,
        );
      }

      // 5. Render freeform Text Boxes (typed or pen-to-text notes placed anywhere on page or margin)
      const pageTextBoxes = (bundle.textBoxes ?? []).filter((tb) => {
        if (!tb.text.trim()) return false;
        const placed = resolveAnchoredPointPlacement(tb, framesById, effectiveLayoutCtx);
        if (!placed.visible) return false;
        if (tb.anchor && placed.resolvedPageId) return placed.resolvedPageId === frame.id;
        if (tb.space === "page") return tb.pageId === frame.id;
        return placed.y >= frame.y - 40 && placed.y <= frame.y + frame.height + 40;
      });
      for (const tb of pageTextBoxes) {
        const placed = resolveAnchoredPointPlacement(tb, framesById, effectiveLayoutCtx);
        if (!placed.visible) continue;
        const wx = placed.x;
        const wy = placed.y;
        const tc = parseHexToRgb01(tb.color, { r: 0.12, g: 0.14, b: 0.16 });
        const fSize = Math.max(9, tb.fontSize * 0.85 * scale);
        const lines = wrapTextToLines(tb.text, bodyFont, fSize, Math.max(80, tb.width * scale));
        let targetPage = pdfPage;
        let cursorY = toPdfY(wy + tb.fontSize);
        if (wy > frame.y + frame.height && overflowPages.length > 0) {
          const overflowIdx = Math.min(
            overflowPages.length - 1,
            Math.floor((wy - (frame.y + frame.height)) / frame.height),
          );
          targetPage = overflowPages[overflowIdx]!;
          const localOverflowY = wy - (frame.y + (overflowIdx + 1) * frame.height);
          cursorY = paperH - (localOverflowY + tb.fontSize) * scale;
        }
        for (const line of lines) {
          if (line) {
            targetPage.drawText(line, {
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
