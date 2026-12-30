import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  extractBlockPlainText,
  extractInlinesPlainText,
  type Block,
  type BookmarkEntry,
  type CameraState,
  type MarginaliaBlockDocument,
  type PageFrame,
  type StickyNote,
  type TextBoxNote,
  type TextHighlight,
} from "@marginalia/shared";
import { STICKY_PALETTE } from "../state/studioState";
import "../styles/minimap.css";

export const MINIMAP_WIDTH = 88;
export const MINIMAP_PAD_X = 8;
export const MINIMAP_PAD_Y = 8;
export const MINIMAP_MIN_LENS_H = 14;
export const MINIMAP_MIN_LENS_W = 14;
export const MINIMAP_MAX_SCALE = 0.18;

const EMPTY_DISCLOSURES: Record<string, boolean> = {};
const EMPTY_TABS: Record<string, string> = {};

export interface MinimapWorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface MinimapPageRect {
  frameId: string;
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  frame: PageFrame;
}

export interface MinimapViewportLens {
  top: number;
  height: number;
  left: number;
  width: number;
}

export interface MinimapLayout {
  worldBounds: MinimapWorldBounds;
  scale: number;
  offsetX: number;
  offsetY: number;
  scrollTop: number;
  trackHeight: number;
  maxScrollTop: number;
  pageRects: MinimapPageRect[];
  viewportLens: MinimapViewportLens;
  minimapYToWorldY: (localY: number) => number;
  scrubYToWorldY: (lensCenterLocalY: number) => number;
  worldYToMinimapY: (worldY: number) => number;
  worldXToMinimapX: (worldX: number) => number;
}

function clampLensAxis(
  rawStart: number,
  rawEnd: number,
  limit: number,
  minSize: number,
): { start: number; size: number } {
  const safeLimit = Math.max(0, limit);
  const safeMin = Math.min(minSize, safeLimit);
  const cStart = Math.max(0, Math.min(safeLimit, rawStart));
  const cEnd = Math.max(0, Math.min(safeLimit, rawEnd));
  const clippedSpan = cEnd - cStart;
  if (clippedSpan >= safeMin) {
    return { start: cStart, size: clippedSpan };
  }
  const rawCenter = (rawStart + rawEnd) / 2;
  const start = Math.max(0, Math.min(safeLimit - safeMin, rawCenter - safeMin / 2));
  return { start, size: safeMin };
}

/**
 * Pure geometry helper computing the VS Code-style windowed document minimap layout:
 * - World bounds spanning all page frames
 * - Width-fit capped scale (`MINIMAP_MAX_SCALE`) independent of total document height
 * - Virtual track height & proportional `scrollTop` showing before/after context around the viewport
 * - Viewport-relative miniature rectangles per `PageFrame` and clamped translucent viewport lens
 * - Exact `minimapYToWorldY(localY)` and drift-free `scrubYToWorldY(lensCenterLocalY)` mappings
 */
export function computeMinimapLayout(
  frames: PageFrame[],
  camera: CameraState,
  viewportW: number,
  viewportH: number,
  mapWidth: number,
  mapHeight: number,
): MinimapLayout {
  const safeMapW = Math.max(1, mapWidth);
  const safeMapH = Math.max(1, mapHeight);
  const safeVpW = Math.max(0, viewportW);
  const safeVpH = Math.max(0, viewportH);

  const padX = Math.min(MINIMAP_PAD_X, Math.max(0, (safeMapW - 4) / 2));
  const padY = Math.min(MINIMAP_PAD_Y, Math.max(0, (safeMapH - 4) / 2));
  const innerW = Math.max(1, safeMapW - padX * 2);
  const innerH = Math.max(1, safeMapH - padY * 2);

  if (frames.length === 0) {
    return {
      worldBounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
      scale: 1,
      offsetX: padX,
      offsetY: padY,
      scrollTop: 0,
      trackHeight: safeMapH,
      maxScrollTop: 0,
      pageRects: [],
      viewportLens: { top: 0, height: 0, left: 0, width: 0 },
      minimapYToWorldY: () => 0,
      scrubYToWorldY: () => 0,
      worldYToMinimapY: () => padY,
      worldXToMinimapX: () => padX,
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!;
    if (f.x < minX) minX = f.x;
    if (f.y < minY) minY = f.y;
    if (f.x + f.width > maxX) maxX = f.x + f.width;
    if (f.y + f.height > maxY) maxY = f.y + f.height;
  }

  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const worldBounds: MinimapWorldBounds = { minX, minY, maxX, maxY, width, height };

  const scale = Math.min(MINIMAP_MAX_SCALE, innerW / width);
  const contentW = width * scale;
  const offsetX = (safeMapW - contentW) / 2;
  const offsetY = padY;
  const contentTrackH = height * scale;
  const trackHeight = Math.max(safeMapH, contentTrackH + padY * 2);
  const maxScrollTop = Math.max(0, trackHeight - safeMapH);

  const safeCamScale = Math.max(0.05, Number.isFinite(camera.scale) ? camera.scale : 1);
  const visLeftW = -camera.x / safeCamScale;
  const visTopW = -camera.y / safeCamScale;
  const visRightW = (safeVpW - camera.x) / safeCamScale;
  const visBottomW = (safeVpH - camera.y) / safeCamScale;
  const visSpanW = Math.max(0, visBottomW - visTopW);
  const rawLensH = visSpanW * scale;

  let scrollTop = 0;
  if (maxScrollTop > 0 && contentTrackH > rawLensH) {
    const scrollRangeDoc = contentTrackH - rawLensH;
    const progress = Math.max(0, Math.min(1, ((visTopW - minY) * scale) / scrollRangeDoc));
    scrollTop = progress * maxScrollTop;
  }

  const worldXToMinimapX = (wx: number): number => offsetX + (wx - minX) * scale;
  const worldYToMinimapY = (wy: number): number => offsetY + (wy - minY) * scale - scrollTop;
  const minimapYToWorldY = (localY: number): number => {
    const raw = minY + (localY + scrollTop - offsetY) / scale;
    return Math.max(minY, Math.min(maxY, raw));
  };
  const scrubYToWorldY = (lensCenterLocalY: number): number => {
    if (maxScrollTop <= 0 || contentTrackH <= rawLensH) {
      return minimapYToWorldY(lensCenterLocalY);
    }
    const topLens = clampLensAxis(padY, padY + rawLensH, safeMapH, MINIMAP_MIN_LENS_H);
    const minCenter = topLens.start + topLens.size / 2;
    const botLens = clampLensAxis(
      safeMapH - padY - rawLensH,
      safeMapH - padY,
      safeMapH,
      MINIMAP_MIN_LENS_H,
    );
    const maxCenter = botLens.start + botLens.size / 2;
    const p =
      maxCenter - minCenter > 1
        ? Math.max(0, Math.min(1, (lensCenterLocalY - minCenter) / (maxCenter - minCenter)))
        : Math.max(0, Math.min(1, (lensCenterLocalY - padY) / Math.max(1, innerH)));
    const centerWorldOffset = (rawLensH / 2 + p * (contentTrackH - rawLensH)) / scale;
    return Math.max(minY, Math.min(maxY, minY + centerWorldOffset));
  };

  const pageRects: MinimapPageRect[] = frames.map((frame) => ({
    frameId: frame.id,
    pageIndex: frame.index,
    x: worldXToMinimapX(frame.x),
    y: worldYToMinimapY(frame.y),
    width: frame.width * scale,
    height: frame.height * scale,
    frame,
  }));

  const rawLeft = worldXToMinimapX(visLeftW);
  const rawRight = worldXToMinimapX(visRightW);
  const rawTop = worldYToMinimapY(visTopW);
  const rawBottom = worldYToMinimapY(visBottomW);

  const horiz = clampLensAxis(rawLeft, rawRight, safeMapW, MINIMAP_MIN_LENS_W);
  const vert = clampLensAxis(rawTop, rawBottom, safeMapH, MINIMAP_MIN_LENS_H);

  return {
    worldBounds,
    scale,
    offsetX,
    offsetY,
    scrollTop,
    trackHeight,
    maxScrollTop,
    pageRects,
    viewportLens: {
      top: vert.start,
      height: vert.size,
      left: horiz.start,
      width: horiz.size,
    },
    minimapYToWorldY,
    scrubYToWorldY,
    worldYToMinimapY,
    worldXToMinimapX,
  };
}

/**
 * Finds the page rect containing `localY`, or the vertically nearest page rect when hovering
 * inside a page gap or above/below the stack.
 */
export function findMinimapPageAtY(
  pageRects: MinimapPageRect[],
  localY: number,
): MinimapPageRect | null {
  if (pageRects.length === 0) return null;
  let nearest = pageRects[0]!;
  let nearestDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < pageRects.length; i++) {
    const r = pageRects[i]!;
    if (localY >= r.y && localY <= r.y + r.height) {
      return r;
    }
    const dist = localY < r.y ? r.y - localY : localY - (r.y + r.height);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = r;
    }
  }
  return nearest;
}

interface MinimapThemeTokens {
  paperBg: string;
  paperBorder: string;
  paperText: string;
  paperMuted: string;
  paperRule: string;
  accent: string;
}

function readThemeTokens(): MinimapThemeTokens {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {
      paperBg: "#fffdf8",
      paperBorder: "rgba(78, 66, 48, 0.14)",
      paperText: "#1f2328",
      paperMuted: "#6b655c",
      paperRule: "rgba(78, 66, 48, 0.14)",
      accent: "#b84430",
    };
  }
  const styles = window.getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string): string => {
    const value = styles.getPropertyValue(name).trim();
    return value || fallback;
  };
  return {
    paperBg: read("--paper-bg", "#fffdf8"),
    paperBorder: read("--paper-border", "rgba(78, 66, 48, 0.14)"),
    paperText: read("--paper-text", "#1f2328"),
    paperMuted: read("--paper-muted", "#6b655c"),
    paperRule: read("--paper-rule", "rgba(78, 66, 48, 0.14)"),
    accent: read("--accent", "#b84430"),
  };
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface DensitySlot {
  kind: "heading" | "prose" | "band" | "figure" | "divider";
  weight: number;
  lines: number;
  widthRatio: number;
  indentRatio: number;
}

function blockToDensitySlot(block: Block, indentRatio: number): DensitySlot {
  const textLen = extractBlockPlainText(block).trim().length;
  switch (block.type) {
    case "heading": {
      const ratio = Math.min(0.86, Math.max(0.34, 0.32 + textLen / 70));
      return {
        kind: "heading",
        weight: block.level <= 2 ? 2.4 : 1.8,
        lines: 1,
        widthRatio: ratio,
        indentRatio,
      };
    }
    case "divider":
      return {
        kind: "divider",
        weight: 0.7,
        lines: 1,
        widthRatio: 0.9,
        indentRatio: Math.max(indentRatio, 0.05),
      };
    case "image":
    case "svg-figure":
    case "raw-fragment":
      return {
        kind: "figure",
        weight:
          block.type === "raw-fragment" && block.intrinsicHeight
            ? Math.min(20, Math.max(3.8, block.intrinsicHeight / 45))
            : 3.8,
        lines: 1,
        widthRatio: 0.88,
        indentRatio: Math.max(indentRatio, 0.06),
      };
    case "code": {
      const lineCount = Math.max(2, block.code.split("\n").length);
      const lines = Math.min(24, lineCount);
      return {
        kind: "band",
        weight: Math.min(28, Math.max(2.0, lines * 1.15)),
        lines,
        widthRatio: 0.92,
        indentRatio: Math.max(indentRatio, 0.04),
      };
    }
    case "table": {
      const rowCount = Math.max(2, block.headers.length + block.rows.length);
      const lines = Math.min(24, rowCount);
      return {
        kind: "band",
        weight: Math.min(28, Math.max(2.2, rowCount * 1.25)),
        lines,
        widthRatio: 0.92,
        indentRatio: Math.max(indentRatio, 0.04),
      };
    }
    case "math":
      return {
        kind: "band",
        weight: Math.min(12, Math.max(2.4, 2.0 + textLen / 120)),
        lines: 2,
        widthRatio: 0.88,
        indentRatio: Math.max(indentRatio, 0.04),
      };
    default: {
      const lines = Math.max(1, Math.min(24, Math.ceil(Math.max(1, textLen) / 90)));
      return {
        kind: "prose",
        weight: lines * 1.05 + 0.55,
        lines,
        widthRatio: Math.min(0.96, Math.max(0.45, 0.5 + (textLen % 75) / 150)),
        indentRatio,
      };
    }
  }
}

function flattenBlocksForDensity(
  blocks: Block[],
  openDisclosures: Record<string, boolean>,
  activeTabs: Record<string, string>,
  indentLevel = 0,
  out: DensitySlot[] = [],
): DensitySlot[] {
  const baseIndent = Math.min(0.24, indentLevel * 0.06);
  const childIndent = Math.min(0.24, (indentLevel + 1) * 0.06);

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    switch (block.type) {
      case "disclosure": {
        const summaryLen = extractInlinesPlainText(block.summary).trim().length;
        out.push({
          kind: "heading",
          weight: 1.6,
          lines: 1,
          widthRatio: Math.min(0.86, Math.max(0.36, 0.34 + summaryLen / 80)),
          indentRatio: baseIndent,
        });
        const isOpen = openDisclosures[block.id] ?? block.defaultOpen;
        if (isOpen && block.children.length > 0) {
          flattenBlocksForDensity(
            block.children,
            openDisclosures,
            activeTabs,
            indentLevel + 1,
            out,
          );
        }
        break;
      }
      case "tabs": {
        out.push({
          kind: "heading",
          weight: 1.4,
          lines: 1,
          widthRatio: Math.min(0.85, Math.max(0.35, block.tabs.length * 0.2)),
          indentRatio: baseIndent,
        });
        const targetTabId = activeTabs[block.id] ?? block.defaultTabId;
        const activeTab = block.tabs.find((t) => t.id === targetTabId) ?? block.tabs[0];
        if (activeTab && activeTab.children.length > 0) {
          flattenBlocksForDensity(
            activeTab.children,
            openDisclosures,
            activeTabs,
            indentLevel + 1,
            out,
          );
        }
        break;
      }
      case "callout": {
        if (block.title && block.title.trim().length > 0) {
          const titleLen = block.title.trim().length;
          out.push({
            kind: "heading",
            weight: 1.4,
            lines: 1,
            widthRatio: Math.min(0.82, Math.max(0.32, 0.3 + titleLen / 70)),
            indentRatio: childIndent,
          });
        }
        if (block.children.length > 0) {
          flattenBlocksForDensity(
            block.children,
            openDisclosures,
            activeTabs,
            indentLevel + 1,
            out,
          );
        }
        break;
      }
      case "blockquote": {
        if (block.children.length > 0) {
          flattenBlocksForDensity(
            block.children,
            openDisclosures,
            activeTabs,
            indentLevel + 1,
            out,
          );
        }
        if (block.citation && block.citation.trim().length > 0) {
          const citLen = block.citation.trim().length;
          out.push({
            kind: "prose",
            weight: 1.1,
            lines: 1,
            widthRatio: Math.min(0.7, Math.max(0.25, citLen / 70)),
            indentRatio: childIndent,
          });
        }
        break;
      }
      case "columns": {
        for (let c = 0; c < block.columns.length; c++) {
          const col = block.columns[c]!;
          if (col.length > 0) {
            flattenBlocksForDensity(col, openDisclosures, activeTabs, indentLevel, out);
          }
        }
        break;
      }
      case "list": {
        for (let j = 0; j < block.items.length; j++) {
          const item = block.items[j]!;
          if (item.inlines && item.inlines.length > 0) {
            const itemLen = extractInlinesPlainText(item.inlines).trim().length;
            if (itemLen > 0) {
              const lines = Math.max(1, Math.min(12, Math.ceil(itemLen / 85)));
              out.push({
                kind: "prose",
                weight: lines * 1.05 + 0.35,
                lines,
                widthRatio: Math.min(0.92, Math.max(0.45, 0.48 + (itemLen % 70) / 140)),
                indentRatio: childIndent,
              });
            }
          }
          if (item.children.length > 0) {
            flattenBlocksForDensity(
              item.children,
              openDisclosures,
              activeTabs,
              indentLevel + 1,
              out,
            );
          }
        }
        break;
      }
      default:
        out.push(blockToDensitySlot(block, baseIndent));
        break;
    }
  }
  return out;
}

function drawBlockDocDensity(
  ctx: CanvasRenderingContext2D,
  rect: MinimapPageRect,
  blocks: Block[],
  openDisclosures: Record<string, boolean>,
  activeTabs: Record<string, string>,
  tokens: MinimapThemeTokens,
  mapHeight: number,
): void {
  const padX = Math.max(2, rect.width * 0.1);
  const padY = Math.max(2, Math.min(8, rect.width * 0.085, rect.height * 0.06));
  const innerW = rect.width - padX * 2;
  const innerH = rect.height - padY * 2;
  if (innerW < 4 || innerH < 4 || blocks.length === 0) return;

  const slots = flattenBlocksForDensity(blocks, openDisclosures, activeTabs);
  const totalWeight = slots.reduce((sum, s) => sum + s.weight, 0);
  if (totalWeight <= 0) return;

  const startX = rect.x + padX;
  let cursorY = rect.y + padY;

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    const slotH = (slot.weight / totalWeight) * innerH;
    if (cursorY + slotH < -2 || cursorY > mapHeight + 2) {
      cursorY += slotH;
      continue;
    }

    const x = startX + innerW * slot.indentRatio;
    const availW = innerW * (1 - slot.indentRatio);

    if (slot.kind === "heading") {
      ctx.globalAlpha = 0.48;
      ctx.fillStyle = tokens.paperText;
      const barH = Math.max(1.2, Math.min(2.4, slotH * 0.55));
      ctx.fillRect(x, cursorY + Math.max(0, (slotH - barH) * 0.45), availW * slot.widthRatio, barH);
    } else if (slot.kind === "divider") {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = tokens.paperRule;
      ctx.fillRect(x, cursorY + slotH * 0.5, availW * slot.widthRatio, 0.75);
    } else if (slot.kind === "figure") {
      const boxH = Math.max(2.5, slotH - 1.5);
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = tokens.paperMuted;
      ctx.fillRect(x, cursorY + 0.5, availW * slot.widthRatio, boxH);
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = tokens.paperMuted;
      ctx.lineWidth = 0.75;
      ctx.strokeRect(
        x + 0.35,
        cursorY + 0.85,
        Math.max(1, availW * slot.widthRatio - 0.7),
        Math.max(1, boxH - 0.7),
      );
    } else if (slot.kind === "band") {
      const boxH = Math.max(2, slotH - 1.2);
      ctx.globalAlpha = 0.13;
      ctx.fillStyle = tokens.paperText;
      ctx.fillRect(x, cursorY + 0.4, availW * slot.widthRatio, boxH);
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = tokens.paperMuted;
      const bandLines = Math.min(slot.lines, Math.max(1, Math.floor(boxH / 2.2)));
      const step = boxH / Math.max(1, bandLines + 0.4);
      const lineH = Math.max(0.85, Math.min(1.2, step * 0.45));
      for (let l = 0; l < bandLines; l++) {
        const ly = cursorY + 1 + l * step;
        if (ly + lineH < -2 || ly > mapHeight + 2) continue;
        const w = 0.48 + ((i + l) % 4) * 0.11;
        ctx.fillRect(x + 1.5, ly, Math.max(2, availW * Math.min(0.84, w)), lineH);
      }
    } else {
      ctx.fillStyle = tokens.paperMuted;
      const maxLinesFit = Math.max(1, Math.floor(slotH / 2.1));
      const lineCount = Math.min(slot.lines, maxLinesFit);
      const step = slotH / Math.max(1, lineCount + 0.35);
      const lineH = Math.max(0.85, Math.min(1.4, step * 0.48));
      for (let l = 0; l < lineCount; l++) {
        const ly = cursorY + l * step;
        if (ly + lineH < -2 || ly > mapHeight + 2) continue;
        const isLast = l === lineCount - 1 && lineCount > 1;
        const wFactor = isLast ? slot.widthRatio * 0.68 : 0.84 + ((i + l) % 3) * 0.05;
        ctx.globalAlpha = 0.28;
        ctx.fillRect(x, ly, availW * Math.min(1, wFactor), lineH);
      }
    }

    cursorY += slotH;
  }
}

function drawGenericProseDensity(
  ctx: CanvasRenderingContext2D,
  rect: MinimapPageRect,
  tokens: MinimapThemeTokens,
  mapHeight: number,
): void {
  const padX = Math.max(2, rect.width * 0.11);
  const padY = Math.max(2.5, Math.min(8, rect.width * 0.095, rect.height * 0.075));
  const innerW = rect.width - padX * 2;
  const innerH = rect.height - padY * 2;
  if (innerW < 4 || innerH < 4) return;

  const startX = rect.x + padX;
  const startY = rect.y + padY;

  if (rect.frame.contentKind === "image") {
    ctx.globalAlpha = 0.15;
    ctx.fillStyle = tokens.paperMuted;
    ctx.fillRect(startX, startY, innerW, innerH);
    return;
  }

  let seed = hashSeed(`${rect.frameId}:${rect.pageIndex}`);
  const nextRand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  let y = startY;
  const endY = startY + innerH;

  // Title/running-head bar near top of page 1 (or labeled pages)
  if (rect.pageIndex === 0 && innerH > 14) {
    const headingH = Math.max(1.5, Math.min(2.6, innerH * 0.04));
    if (y + headingH >= -2 && y <= mapHeight + 2) {
      ctx.globalAlpha = 0.44;
      ctx.fillStyle = tokens.paperText;
      ctx.fillRect(startX, y, innerW * 0.68, headingH);
    }
    y += headingH + Math.max(2.2, innerH * 0.045);
  }

  const lineStride = Math.max(2.6, Math.min(3.8, innerH / 16));
  const lineH = Math.max(0.85, Math.min(1.35, lineStride * 0.42));
  let lineInParagraph = 0;
  let paragraphLen = 3 + (seed % 3);

  ctx.fillStyle = tokens.paperMuted;
  while (y + lineH <= endY) {
    const isParaEnd = lineInParagraph === paragraphLen - 1;
    const widthRatio = isParaEnd ? 0.44 + nextRand() * 0.34 : 0.82 + nextRand() * 0.16;
    if (y > mapHeight + 2) break;
    if (y + lineH >= -2) {
      ctx.globalAlpha = 0.25;
      ctx.fillRect(startX, y, innerW * widthRatio, lineH);
    }

    lineInParagraph++;
    if (isParaEnd) {
      y += lineStride * 1.65;
      lineInParagraph = 0;
      paragraphLen = 2 + Math.floor(nextRand() * 4);
    } else {
      y += lineStride;
    }
  }
}

function resolveBookmarkWorldY(
  bookmark: BookmarkEntry,
  framesById: Map<string, PageFrame>,
  frames: PageFrame[],
  customResolver?: (bm: BookmarkEntry) => number | null,
): number {
  if (customResolver) {
    const customY = customResolver(bookmark);
    if (typeof customY === "number" && Number.isFinite(customY)) {
      return customY;
    }
  }
  const frame = framesById.get(bookmark.pageId) ?? frames[bookmark.pageIndex];
  if (frame && typeof bookmark.lineY === "number" && Number.isFinite(bookmark.lineY)) {
    return frame.y + Math.max(0, Math.min(frame.height, bookmark.lineY));
  }
  const camScale = Math.max(0.05, Number.isFinite(bookmark.scale) ? bookmark.scale : 1);
  const camWorldY = -bookmark.cameraY / camScale;

  if (frame) {
    if (
      Number.isFinite(camWorldY) &&
      camWorldY >= frame.y - 80 &&
      camWorldY <= frame.y + frame.height + 80
    ) {
      return Math.max(frame.y, Math.min(frame.y + frame.height, camWorldY));
    }
    return frame.y + Math.min(24, frame.height * 0.1);
  }
  return Number.isFinite(camWorldY) ? camWorldY : 0;
}

export interface DocumentMinimapProps {
  frames: PageFrame[];
  camera: CameraState;
  viewportWidth?: number;
  viewportHeight?: number;
  highlights?: TextHighlight[];
  stickies?: StickyNote[];
  textBoxes?: TextBoxNote[];
  bookmarks?: BookmarkEntry[];
  /** Optional reflow-aware resolver returning world Y for a line-anchored bookmark */
  resolveBookmarkY?: (bookmark: BookmarkEntry) => number | null;
  blockDoc?: MarginaliaBlockDocument;
  openDisclosures?: Record<string, boolean>;
  activeTabs?: Record<string, string>;
  /** Shifts minimap left so it never overlaps HighlightsDrawer */
  drawerOpen?: boolean;
  /** Shifts minimap left so it never overlaps the Pencil-Only vertical scrollbar */
  pencilOnly?: boolean;
  /** Optional theme/appearance key to trigger immediate repaint on theme change */
  themeKey?: string;
  /** Called in real time on click or vertical drag (mouse, touch, or pen) */
  onScrubWorldY: (worldY: number) => void;
  className?: string;
}

export const DocumentMinimap: React.FC<DocumentMinimapProps> = React.memo(
  ({
    frames,
    camera,
    viewportWidth,
    viewportHeight,
    highlights = [],
    stickies = [],
    textBoxes = [],
    bookmarks = [],
    resolveBookmarkY,
    blockDoc,
    openDisclosures = EMPTY_DISCLOSURES,
    activeTabs = EMPTY_TABS,
    drawerOpen = false,
    pencilOnly = false,
    themeKey,
    onScrubWorldY,
    className,
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const scrubStateRef = useRef<{ pointerId: number; grabOffsetY: number } | null>(null);

    const [windowSize, setWindowSize] = useState(() => ({
      w: typeof window !== "undefined" ? window.innerWidth : 1280,
      h: typeof window !== "undefined" ? window.innerHeight : 800,
    }));
    const [mapHeight, setMapHeight] = useState(() =>
      Math.max(160, (typeof window !== "undefined" ? window.innerHeight : 800) - 80),
    );
    const [themeRevision, setThemeRevision] = useState(0);
    const [isScrubbing, setIsScrubbing] = useState(false);
    const [hoverTip, setHoverTip] = useState<{ localY: number; pageNumber: number } | null>(null);

    const effectiveVpW = viewportWidth ?? windowSize.w;
    const effectiveVpH = viewportHeight ?? windowSize.h;

    useEffect(() => {
      if (viewportWidth !== undefined && viewportHeight !== undefined) return;
      const onResize = () => {
        setWindowSize({ w: window.innerWidth, h: window.innerHeight });
      };
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }, [viewportWidth, viewportHeight]);

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const syncHeight = () => {
        const nextH = Math.round(el.clientHeight);
        if (nextH > 0) setMapHeight(nextH);
      };
      syncHeight();
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(syncHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }, [frames.length]);

    // Observe theme attribute changes on <html> so canvas repaints immediately on theme switch
    useEffect(() => {
      if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
      const mo = new MutationObserver(() => {
        setThemeRevision((v) => v + 1);
      });
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme", "data-theme-family"],
      });
      return () => mo.disconnect();
    }, []);

    const layout = useMemo(
      () =>
        computeMinimapLayout(
          frames,
          camera,
          effectiveVpW,
          effectiveVpH,
          MINIMAP_WIDTH,
          mapHeight,
        ),
      [frames, camera, effectiveVpW, effectiveVpH, mapHeight],
    );

    const layoutRef = useRef(layout);
    layoutRef.current = layout;

    const geomContextRef = useRef({
      frames,
      camera,
      effectiveVpW,
      effectiveVpH,
      mapHeight,
    });
    geomContextRef.current = {
      frames,
      camera,
      effectiveVpW,
      effectiveVpH,
      mapHeight,
    };

    const onScrubRef = useRef(onScrubWorldY);
    onScrubRef.current = onScrubWorldY;

    // Group blocks per frame only when frames or blockDoc change
    const blocksByFrameId = useMemo(() => {
      const result = new Map<string, Block[]>();
      if (!blockDoc || blockDoc.blocks.length === 0 || frames.length === 0) return result;

      const blockById = new Map<string, Block>();
      for (let i = 0; i < blockDoc.blocks.length; i++) {
        const b = blockDoc.blocks[i]!;
        blockById.set(b.id, b);
      }

      const hasExplicitMapping = frames.some((f) => f.blockIds && f.blockIds.length > 0);
      if (hasExplicitMapping) {
        for (const frame of frames) {
          const list: Block[] = [];
          if (frame.blockIds) {
            for (const bid of frame.blockIds) {
              const found = blockById.get(bid);
              if (found) list.push(found);
            }
          }
          if (list.length > 0) result.set(frame.id, list);
        }
      } else {
        const perFrame = Math.max(1, Math.ceil(blockDoc.blocks.length / frames.length));
        for (let i = 0; i < frames.length; i++) {
          const slice = blockDoc.blocks.slice(i * perFrame, (i + 1) * perFrame);
          if (slice.length > 0) result.set(frames[i]!.id, slice);
        }
      }
      return result;
    }, [blockDoc, frames]);

    // Paint visible minimap window + text density + annotation & bookmark ticks on viewport-sized HiDPI canvas.
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || frames.length === 0) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const targetW = Math.round(MINIMAP_WIDTH * dpr);
      const targetH = Math.round(mapHeight * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, MINIMAP_WIDTH, mapHeight);

      const tokens = readThemeTokens();
      const currentLayout = layoutRef.current;
      const framesById = new Map(frames.map((f) => [f.id, f]));

      // 1. Miniature themed paper sheets + text density lines (culled to visible window)
      for (let i = 0; i < currentLayout.pageRects.length; i++) {
        const rect = currentLayout.pageRects[i]!;
        const drawW = Math.max(2, rect.width);
        const drawH = Math.max(2, rect.height);
        if (rect.y + drawH < -2 || rect.y > mapHeight + 2) continue;

        // Paper sheet fill
        ctx.globalAlpha = 1;
        ctx.fillStyle = tokens.paperBg;
        ctx.fillRect(rect.x, rect.y, drawW, drawH);

        // Miniature text-density texture
        const frameBlocks = blocksByFrameId.get(rect.frameId);
        if (frameBlocks && frameBlocks.length > 0) {
          drawBlockDocDensity(ctx, rect, frameBlocks, openDisclosures, activeTabs, tokens, mapHeight);
        } else {
          drawGenericProseDensity(ctx, rect, tokens, mapHeight);
        }

        // Crisp HiDPI paper sheet border
        ctx.globalAlpha = 1;
        ctx.strokeStyle = tokens.paperBorder;
        ctx.lineWidth = 1;
        const bx = Math.round(rect.x) + 0.5;
        const by = Math.round(rect.y) + 0.5;
        ctx.strokeRect(bx, by, Math.max(1, Math.round(drawW) - 1), Math.max(1, Math.round(drawH) - 1));
      }

      // 2. TextHighlight ticks (in-page color bars + crisp left gutter tick)
      for (let i = 0; i < highlights.length; i++) {
        const hl = highlights[i]!;
        const frame = framesById.get(hl.pageId);
        if (!frame) continue;

        let minTickY = Number.POSITIVE_INFINITY;
        let maxTickY = Number.NEGATIVE_INFINITY;
        ctx.fillStyle = hl.color;

        for (let j = 0; j < hl.rects.length; j++) {
          const r = hl.rects[j]!;
          const mx = currentLayout.worldXToMinimapX(frame.x + r.x);
          const my = currentLayout.worldYToMinimapY(frame.y + r.y);
          const mw = Math.max(4, r.width * currentLayout.scale);
          const mh = Math.max(2, r.height * currentLayout.scale);
          if (my + mh >= -2 && my <= mapHeight + 2) {
            ctx.globalAlpha = 0.72;
            ctx.fillRect(mx, my, mw, mh);
          }
          if (my < minTickY) minTickY = my;
          if (my + mh > maxTickY) maxTickY = my + mh;
        }

        if (Number.isFinite(minTickY) && maxTickY >= -2 && minTickY <= mapHeight + 2) {
          ctx.globalAlpha = 0.95;
          ctx.fillRect(2, minTickY, 3, Math.max(2.5, maxTickY - minTickY));
        }
      }

      // 3. StickyNote colored badges (culled when offscreen)
      for (let i = 0; i < stickies.length; i++) {
        const sticky = stickies[i]!;
        const frame =
          sticky.space === "page" && sticky.pageId ? framesById.get(sticky.pageId) : undefined;
        const wx = (frame?.x ?? 0) + sticky.x;
        const wy = (frame?.y ?? 0) + sticky.y;
        const palette = STICKY_PALETTE[sticky.color] ?? STICKY_PALETTE.butter;

        const size = Math.max(4.5, Math.min(7.5, sticky.width * currentLayout.scale));
        const mx = Math.max(2, Math.min(MINIMAP_WIDTH - size - 2, currentLayout.worldXToMinimapX(wx)));
        const my = currentLayout.worldYToMinimapY(wy);
        if (my + size < -2 || my > mapHeight + 2) continue;

        ctx.globalAlpha = 0.96;
        ctx.fillStyle = palette.header;
        ctx.fillRect(mx, my, size, size);
        ctx.strokeStyle = palette.text;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 0.75;
        ctx.strokeRect(mx + 0.35, my + 0.35, size - 0.7, size - 0.7);
      }

      // 4. TextBoxNote ticks (culled when offscreen)
      for (let i = 0; i < textBoxes.length; i++) {
        const tb = textBoxes[i]!;
        const frame = tb.space === "page" && tb.pageId ? framesById.get(tb.pageId) : undefined;
        const wx = (frame?.x ?? 0) + tb.x;
        const wy = (frame?.y ?? 0) + tb.y;

        const tickW = Math.max(6, Math.min(16, tb.width * currentLayout.scale));
        const mx = Math.max(2, Math.min(MINIMAP_WIDTH - tickW - 2, currentLayout.worldXToMinimapX(wx)));
        const my = currentLayout.worldYToMinimapY(wy);
        if (my + 2.2 < -2 || my > mapHeight + 2) continue;

        ctx.globalAlpha = 0.88;
        ctx.fillStyle = tb.color || tokens.paperText;
        ctx.fillRect(mx, my, tickW, 2.2);
      }

      // 5. BookmarkEntry accent ribbon flags on the right edge (culled when offscreen)
      for (let i = 0; i < bookmarks.length; i++) {
        const bm = bookmarks[i]!;
        const worldY = resolveBookmarkWorldY(bm, framesById, frames, resolveBookmarkY);
        const my = currentLayout.worldYToMinimapY(worldY);
        if (my < -8 || my > mapHeight + 8) continue;
        const isAuto = bm.kind === "auto";

        // Subtle horizontal hairline extending left from the flag
        ctx.globalAlpha = isAuto ? 0.2 : 0.35;
        ctx.fillStyle = tokens.accent;
        ctx.fillRect(MINIMAP_WIDTH - 17, my - 0.5, 8, 1);

        // Crisp notched bookmark pennant flush with right edge
        const rightEdge = MINIMAP_WIDTH - 1;
        const leftEdge = MINIMAP_WIDTH - 9;
        const halfH = 3.5;

        ctx.globalAlpha = isAuto ? 0.55 : 0.96;
        ctx.fillStyle = tokens.accent;
        ctx.beginPath();
        ctx.moveTo(rightEdge, my - halfH);
        ctx.lineTo(leftEdge, my - halfH);
        ctx.lineTo(leftEdge + 2.4, my);
        ctx.lineTo(leftEdge, my + halfH);
        ctx.lineTo(rightEdge, my + halfH);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }, [
      frames,
      mapHeight,
      layout.scrollTop,
      highlights,
      stickies,
      textBoxes,
      bookmarks,
      resolveBookmarkY,
      blocksByFrameId,
      openDisclosures,
      activeTabs,
      themeKey,
      themeRevision,
    ]);

    const updateHoverFromClientY = useCallback((clientY: number) => {
      const el = containerRef.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const localY = Math.max(0, Math.min(box.height, clientY - box.top));
      const page = findMinimapPageAtY(layoutRef.current.pageRects, localY);
      if (page) {
        setHoverTip({
          localY: Math.max(14, Math.min(Math.max(14, box.height - 14), localY)),
          pageNumber: page.pageIndex + 1,
        });
      }
    }, []);

    const scrubToClientY = useCallback((clientY: number, grabOffsetY: number) => {
      const el = containerRef.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const rawCenterY = clientY - box.top - grabOffsetY;
      const clampedCenterY = Math.max(0, Math.min(box.height, rawCenterY));
      const targetWorldY = layoutRef.current.scrubYToWorldY(clampedCenterY);
      onScrubRef.current(targetWorldY);
    }, []);

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        const el = e.currentTarget;
        const box = el.getBoundingClientRect();
        const localY = e.clientY - box.top;
        const currentLayout = layoutRef.current;
        const lens = currentLayout.viewportLens;

        // Grabbing inside the lens preserves relative pointer offset for drift-free scrubbing;
        // clicking outside jumps directly to the clicked world position, then computes the
        // projected post-jump lens center so continued dragging remains smooth without drift.
        const insideLens = localY >= lens.top && localY <= lens.top + lens.height;
        let grabOffsetY = insideLens ? localY - (lens.top + lens.height / 2) : 0;

        if (!insideLens) {
          const clampedClickY = Math.max(0, Math.min(box.height, localY));
          const targetWorldY = currentLayout.minimapYToWorldY(clampedClickY);
          onScrubRef.current(targetWorldY);

          const ctx = geomContextRef.current;
          const safeCamScale = Math.max(
            0.05,
            Number.isFinite(ctx.camera.scale) ? ctx.camera.scale : 1,
          );
          const projectedCamera: CameraState = {
            ...ctx.camera,
            y: ctx.effectiveVpH * 0.5 - targetWorldY * safeCamScale,
          };
          const projectedLayout = computeMinimapLayout(
            ctx.frames,
            projectedCamera,
            ctx.effectiveVpW,
            ctx.effectiveVpH,
            MINIMAP_WIDTH,
            box.height > 0 ? box.height : ctx.mapHeight,
          );
          const projectedCenter =
            projectedLayout.viewportLens.top + projectedLayout.viewportLens.height / 2;
          grabOffsetY = localY - projectedCenter;
        }

        scrubStateRef.current = { pointerId: e.pointerId, grabOffsetY };
        setIsScrubbing(true);

        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if synthetic event without active pointer
        }

        updateHoverFromClientY(e.clientY);
      },
      [updateHoverFromClientY],
    );

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        updateHoverFromClientY(e.clientY);
        const active = scrubStateRef.current;
        if (!active || active.pointerId !== e.pointerId) return;
        e.preventDefault();
        scrubToClientY(e.clientY, active.grabOffsetY);
      },
      [scrubToClientY, updateHoverFromClientY],
    );

    const endScrub = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      const active = scrubStateRef.current;
      if (!active || active.pointerId !== e.pointerId) return;
      scrubStateRef.current = null;
      setIsScrubbing(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore capture release errors
      }
    }, []);

    const handlePointerLeave = useCallback(() => {
      if (!scrubStateRef.current) {
        setHoverTip(null);
      }
    }, []);

    if (frames.length === 0) return null;

    const canScrollUp = layout.scrollTop > 1;
    const canScrollDown = layout.maxScrollTop - layout.scrollTop > 1;

    const rootClasses = [
      "doc-minimap",
      pencilOnly ? "doc-minimap--pencil-scrollbar" : "",
      drawerOpen ? "doc-minimap--drawer-open" : "",
      isScrubbing ? "doc-minimap--scrubbing" : "",
      canScrollUp ? "doc-minimap--can-scroll-up" : "",
      canScrollDown ? "doc-minimap--can-scroll-down" : "",
      className ?? "",
    ]
      .filter(Boolean)
      .join(" ");

    const { viewportLens } = layout;

    return (
      <div
        ref={containerRef}
        className={rootClasses}
        role="slider"
        aria-label="Document minimap"
        aria-orientation="vertical"
        aria-valuemin={1}
        aria-valuemax={frames.length}
        aria-valuenow={
          findMinimapPageAtY(layout.pageRects, viewportLens.top + viewportLens.height / 2)
            ?.pageIndex !== undefined
            ? findMinimapPageAtY(layout.pageRects, viewportLens.top + viewportLens.height / 2)!
                .pageIndex + 1
            : 1
        }
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onPointerLeave={handlePointerLeave}
      >
        <div className="doc-minimap-stage">
          <canvas ref={canvasRef} className="doc-minimap-canvas" />
          <div
            className="doc-minimap-lens"
            style={{
              transform: `translate3d(${viewportLens.left.toFixed(1)}px, ${viewportLens.top.toFixed(1)}px, 0)`,
              width: `${Math.max(0, viewportLens.width).toFixed(1)}px`,
              height: `${Math.max(0, viewportLens.height).toFixed(1)}px`,
            }}
          >
            {viewportLens.height >= 22 && <span className="doc-minimap-lens-grip" />}
          </div>
        </div>

        {hoverTip && (
          <div
            className="doc-minimap-tooltip"
            style={{ top: `${hoverTip.localY.toFixed(1)}px` }}
            aria-hidden="true"
          >
            Page {hoverTip.pageNumber}
          </div>
        )}
      </div>
    );
  },
);

DocumentMinimap.displayName = "DocumentMinimap";
