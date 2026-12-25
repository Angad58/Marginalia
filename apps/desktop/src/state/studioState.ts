import type {
  InkStroke,
  PageFrame,
  StickyColor,
  StickyNote,
  TextBoxNote,
  TextHighlight,
} from "@marginalia/shared";
import type { ThemeAppearance, ThemeFamilyId } from "../styles/themes";

export type PencilMode = "thin" | "graphite";
export type EraserMode = "stroke" | "partial";
export type ActiveTool =
  | "select"
  | "pencil-tool"
  | "highlighter"
  | "arrow"
  | "sticky"
  | "textbox"
  | "eraser"
  | "hand";
export type DockEdge = "bottom" | "left" | "right";
export type ThemeMode = ThemeAppearance;
export type BoardMode = "continuous" | "freeform";

export interface InkPreset {
  color: string;
  label: string;
}

/** 5 quick static ink colors on the pill: Black, Red, Blue, Green, White */
export const STATIC_PEN_COLORS: InkPreset[] = [
  { color: "#1F2328", label: "Ink Black" },
  { color: "#C9303E", label: "Crimson Red" },
  { color: "#2457A6", label: "Cobalt Blue" },
  { color: "#296B4E", label: "Forest Green" },
  { color: "#F7F5F0", label: "Chalk White" },
];

/** Full built-in Color Grid (5 core + 5 extra studio colors) */
export const GRID_PEN_COLORS: InkPreset[] = [
  ...STATIC_PEN_COLORS,
  { color: "#D97706", label: "Warm Amber" },
  { color: "#7C3AED", label: "Royal Violet" },
  { color: "#0D9488", label: "Deep Teal" },
  { color: "#E11D48", label: "Rose Carmine" },
  { color: "#64748B", label: "Graphite Slate" },
];

export const DEFAULT_HIGHLIGHTER_SIZE = 18;

export const HIGHLIGHTER_SWATCHES: InkPreset[] = [
  { color: "#F6D55C", label: "Warm Butter" },
  { color: "#8EDBB8", label: "Mint Wash" },
  { color: "#F5A6B4", label: "Rose Wash" },
  { color: "#9CC9F8", label: "Sky Wash" },
  { color: "#F7F5F0", label: "Soft White" },
];

export const GRID_HIGHLIGHTER_COLORS: InkPreset[] = [
  ...HIGHLIGHTER_SWATCHES,
  { color: "#FDBA74", label: "Apricot Wash" },
  { color: "#D8B4FE", label: "Lavender Wash" },
  { color: "#99F6E4", label: "Seafoam Wash" },
  { color: "#FCA5A5", label: "Coral Wash" },
  { color: "#CBD5E1", label: "Mist Grey" },
];

export const STICKY_PALETTE: Record<
  StickyColor,
  { bg: string; header: string; border: string; text: string; label: string }
> = {
  butter: {
    bg: "#FBF3C6",
    header: "#F4E59E",
    border: "rgba(154, 128, 36, 0.28)",
    text: "#2C2612",
    label: "Warm Butter",
  },
  sage: {
    bg: "#E0EFE3",
    header: "#CCE2D1",
    border: "rgba(56, 108, 72, 0.26)",
    text: "#1B2E20",
    label: "Soft Sage",
  },
  blush: {
    bg: "#F9E2E6",
    header: "#F1CDD4",
    border: "rgba(152, 68, 86, 0.25)",
    text: "#351A20",
    label: "Muted Blush",
  },
  sky: {
    bg: "#DFEBF8",
    header: "#C9DDF3",
    border: "rgba(44, 96, 152, 0.25)",
    text: "#16293E",
    label: "Sky Mist",
  },
  cream: {
    bg: "#FAF5EC",
    header: "#EFE6D6",
    border: "rgba(122, 102, 74, 0.25)",
    text: "#2A241C",
    label: "Archival Cream",
  },
};

export interface AnnotationSnapshot {
  strokes: InkStroke[];
  highlights: TextHighlight[];
  stickies: StickyNote[];
  textBoxes: TextBoxNote[];
}

export interface HistoryState {
  past: AnnotationSnapshot[];
  present: AnnotationSnapshot;
  future: AnnotationSnapshot[];
}

export interface StoredThemePrefs {
  family: ThemeFamilyId;
  appearance: ThemeAppearance;
  dockEdge: DockEdge;
}

export function createEmptyHistory(
  initial: Partial<AnnotationSnapshot> = {},
): HistoryState {
  return {
    past: [],
    present: {
      strokes: initial.strokes ?? [],
      highlights: initial.highlights ?? [],
      stickies: (initial.stickies ?? []).map((s) => ({
        ...s,
        anchors: s.anchors ?? [],
      })),
      textBoxes: initial.textBoxes ?? [],
    },
    future: [],
  };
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
