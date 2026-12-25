export type PaperBgPresetId =
  | "theme"
  | "pure-white"
  | "warm-ivory"
  | "sepia-book"
  | "soft-slate"
  | "night-charcoal"
  | "custom";

export interface PaperBgConfig {
  preset: PaperBgPresetId;
  customHex?: string;
  tintPdfs: boolean;
}

export interface PaperBgPresetMeta {
  id: Exclude<PaperBgPresetId, "custom">;
  name: string;
  hex: string | null;
}

export interface PaperContrastTokens {
  paperBg: string;
  paperText: string;
  paperMuted: string;
  paperRule: string;
  isDarkPaper: boolean;
}

/** Default Fit Width margin ratio so book pages fill the viewport with wide themed margins inside the sheet. */
export const BOOK_FIT_MARGIN_RATIO = 0.04;

export const DEFAULT_PAPER_BG_CONFIG: PaperBgConfig = {
  preset: "theme",
  tintPdfs: false,
};

export const PAPER_BG_PRESETS: readonly PaperBgPresetMeta[] = [
  { id: "theme", name: "Match Theme", hex: null },
  { id: "pure-white", name: "Pure White", hex: "#FFFFFF" },
  { id: "warm-ivory", name: "Warm Ivory", hex: "#FAF6EE" },
  { id: "sepia-book", name: "Sepia Book", hex: "#F3E9D2" },
  { id: "soft-slate", name: "Soft Slate", hex: "#EDF1F5" },
  { id: "night-charcoal", name: "Night Charcoal", hex: "#1C1F24" },
];

const PAPER_CSS_PROPS = [
  "--paper-bg",
  "--paper-text",
  "--paper-muted",
  "--paper-rule",
] as const;

const LIGHT_TEXT_CANDIDATES = ["#1E2126", "#14161A", "#0A0B0D", "#000000"] as const;
const LIGHT_MUTED_CANDIDATES = [
  "#59554E",
  "#44413B",
  "#2F2D29",
  "#1A1917",
  "#000000",
] as const;

const DARK_TEXT_CANDIDATES = ["#ECE9E2", "#F5F3EE", "#FAF9F6", "#FFFFFF"] as const;
const DARK_MUTED_CANDIDATES = [
  "#A8A39A",
  "#C1BCB3",
  "#D8D4CC",
  "#ECEAE4",
  "#FFFFFF",
] as const;

/**
 * Normalizes a 3-digit or 6-digit hex color string (with or without leading `#`)
 * into canonical uppercase `#RRGGBB` format, or returns `null` if invalid.
 */
export function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim();
  const raw = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;

  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    const r = raw[0]!;
    const g = raw[1]!;
    const b = raw[2]!;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }

  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toUpperCase()}`;
  }

  return null;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;

  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

function srgbChannelToLinear(channel255: number): number {
  const c = channel255 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance in `[0, 1]`. */
export function getRelativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 1;
  const r = srgbChannelToLinear(rgb.r);
  const g = srgbChannelToLinear(rgb.g);
  const b = srgbChannelToLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio between two hex colors in `[1, 21]`. */
export function getContrastRatio(hexA: string, hexB: string): number {
  const lumA = getRelativeLuminance(hexA);
  const lumB = getRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function pickHighestContrastCandidate(
  bgHex: string,
  candidates: readonly string[],
  targetRatio: number,
  fallbackRatio = 4.5,
): string {
  for (const candidate of candidates) {
    if (getContrastRatio(bgHex, candidate) >= targetRatio) {
      return candidate;
    }
  }
  for (const candidate of candidates) {
    if (getContrastRatio(bgHex, candidate) >= fallbackRatio) {
      return candidate;
    }
  }
  return candidates[candidates.length - 1]!;
}

/**
 * Computes WCAG-aware paper foreground, muted caption, and divider rule tokens
 * so prose stays crisp and high-contrast on any chosen paper background color.
 */
export function computePaperContrastTokens(bgHex: string): PaperContrastTokens {
  const paperBg = normalizeHexColor(bgHex) ?? "#FFFFFF";
  const bgLum = getRelativeLuminance(paperBg);

  const contrastWithWhite = (1 + 0.05) / (bgLum + 0.05);
  const contrastWithBlack = (bgLum + 0.05) / 0.05;
  const isDarkPaper = contrastWithWhite > contrastWithBlack;

  if (isDarkPaper) {
    const paperText = pickHighestContrastCandidate(paperBg, DARK_TEXT_CANDIDATES, 7.0, 4.5);
    const paperMuted = pickHighestContrastCandidate(paperBg, DARK_MUTED_CANDIDATES, 4.5, 4.5);
    const paperRule =
      bgLum < 0.06 ? "rgba(244, 240, 232, 0.14)" : "rgba(255, 255, 255, 0.22)";

    return {
      paperBg,
      paperText,
      paperMuted,
      paperRule,
      isDarkPaper: true,
    };
  }

  const paperText = pickHighestContrastCandidate(paperBg, LIGHT_TEXT_CANDIDATES, 7.0, 4.5);
  const paperMuted = pickHighestContrastCandidate(paperBg, LIGHT_MUTED_CANDIDATES, 4.5, 4.5);
  const paperRule =
    bgLum > 0.5 ? "rgba(30, 27, 22, 0.15)" : "rgba(18, 16, 13, 0.24)";

  return {
    paperBg,
    paperText,
    paperMuted,
    paperRule,
    isDarkPaper: false,
  };
}

/** Resolves a `PaperBgConfig` to a normalized `#RRGGBB` string, or `null` when matching the theme. */
export function resolvePaperBgHex(config: PaperBgConfig): string | null {
  if (config.preset === "theme") return null;
  if (config.preset === "custom") {
    return config.customHex ? normalizeHexColor(config.customHex) : null;
  }
  const preset = PAPER_BG_PRESETS.find((item) => item.id === config.preset);
  return preset?.hex ?? null;
}

export interface PaperStyleRoot {
  style: {
    setProperty: (property: string, value: string) => void;
    removeProperty: (property: string) => string;
  };
  setAttribute: (name: string, value: string) => void;
}

/**
 * Applies a paper background configuration to `document.documentElement` (or a supplied root).
 * - When `preset === "theme"` (or custom hex is unset/invalid), clears custom inline paper
 *   overrides so the active theme family's paper tokens from `tokens.css` take effect.
 * - Otherwise sets `--paper-bg`, `--paper-text`, `--paper-muted`, `--paper-rule` inline.
 * - Always updates `data-paper-tint-pdf="true|false"`.
 */
export function applyPaperBackgroundToRoot(
  config: PaperBgConfig,
  root?: PaperStyleRoot | null,
): PaperContrastTokens | null {
  const target: PaperStyleRoot | null =
    root ?? (typeof document !== "undefined" ? document.documentElement : null);

  target?.setAttribute("data-paper-tint-pdf", config.tintPdfs ? "true" : "false");

  const resolvedHex = resolvePaperBgHex(config);
  if (!resolvedHex) {
    if (target) {
      for (const prop of PAPER_CSS_PROPS) {
        target.style.removeProperty(prop);
      }
    }
    return null;
  }

  const tokens = computePaperContrastTokens(resolvedHex);
  if (target) {
    target.style.setProperty("--paper-bg", tokens.paperBg);
    target.style.setProperty("--paper-text", tokens.paperText);
    target.style.setProperty("--paper-muted", tokens.paperMuted);
    target.style.setProperty("--paper-rule", tokens.paperRule);
  }
  return tokens;
}
