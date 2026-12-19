import type { InkStroke, InkToolKind, PageFrame, TextHighlight } from "@marginalia/shared";

export type ActiveTool = InkToolKind | "arrow" | "eraser" | "hand";
export type DockEdge = "bottom" | "left" | "right";
export type ThemeMode = "light" | "dark";
export type BoardMode = "continuous" | "freeform";

export interface InkPreset {
  color: string;
  label: string;
}

export const PEN_SWATCHES_LIGHT: InkPreset[] = [
  { color: "#1F2328", label: "Deep Ink" },
  { color: "#B84430", label: "Margin Crimson" },
  { color: "#2457A6", label: "Fountain Cobalt" },
  { color: "#296B4E", label: "Pine Ink" },
];

export const PEN_SWATCHES_DARK: InkPreset[] = [
  { color: "#EDE8DF", label: "Chalk Ink" },
  { color: "#E6735C", label: "Warm Vermilion" },
  { color: "#6CA4F2", label: "Sky Cobalt" },
  { color: "#6AD1A0", label: "Sage Ink" },
];

export const HIGHLIGHTER_SWATCHES: InkPreset[] = [
  { color: "#F6D55C", label: "Warm Butter" },
  { color: "#8EDBB8", label: "Mint Wash" },
  { color: "#F5A6B4", label: "Rose Wash" },
  { color: "#9CC9F8", label: "Sky Wash" },
];

export interface AnnotationSnapshot {
  strokes: InkStroke[];
  highlights: TextHighlight[];
}

export interface HistoryState {
  past: AnnotationSnapshot[];
  present: AnnotationSnapshot;
  future: AnnotationSnapshot[];
}

export function createEmptyHistory(
  initial: AnnotationSnapshot = { strokes: [], highlights: [] },
): HistoryState {
  return { past: [], present: initial, future: [] };
}

export function pushHistory(history: HistoryState, next: AnnotationSnapshot): HistoryState {
  const past = [...history.past.slice(-59), history.present];
  return { past, present: next, future: [] };
}

export function undoHistory(history: HistoryState): HistoryState {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1]!;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future.slice(0, 59)],
  };
}

export function redoHistory(history: HistoryState): HistoryState {
  if (history.future.length === 0) return history;
  const next = history.future[0]!;
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export function resetContinuousLayout(frames: PageFrame[]): PageFrame[] {
  let y = 0;
  return frames.map((frame, index) => {
    const next = { ...frame, index, x: 0, y, locked: true };
    y += frame.height + 34;
    return next;
  });
}
