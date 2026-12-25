import { describe, expect, it } from "vitest";
import {
  BOOK_FIT_MARGIN_RATIO,
  PAPER_BG_PRESETS,
  applyPaperBackgroundToRoot,
  computePaperContrastTokens,
  getContrastRatio,
  normalizeHexColor,
  resolvePaperBgHex,
  type PaperBgConfig,
  type PaperStyleRoot,
} from "./paperBackground";

function createMockRoot(): {
  root: PaperStyleRoot;
  styles: Map<string, string>;
  attrs: Map<string, string>;
} {
  const styles = new Map<string, string>();
  const attrs = new Map<string, string>();

  const root: PaperStyleRoot = {
    style: {
      setProperty(property: string, value: string) {
        styles.set(property, value);
      },
      removeProperty(property: string) {
        const prev = styles.get(property) ?? "";
        styles.delete(property);
        return prev;
      },
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value);
    },
  };

  return { root, styles, attrs };
}

describe("paperBackground", () => {
  it("exports BOOK_FIT_MARGIN_RATIO = 0.04 and clean preset definitions", () => {
    expect(BOOK_FIT_MARGIN_RATIO).toBe(0.04);
    expect(PAPER_BG_PRESETS).toEqual([
      { id: "theme", name: "Match Theme", hex: null },
      { id: "pure-white", name: "Pure White", hex: "#FFFFFF" },
      { id: "warm-ivory", name: "Warm Ivory", hex: "#FAF6EE" },
      { id: "sepia-book", name: "Sepia Book", hex: "#F3E9D2" },
      { id: "soft-slate", name: "Soft Slate", hex: "#EDF1F5" },
      { id: "night-charcoal", name: "Night Charcoal", hex: "#1C1F24" },
    ]);
  });

  it("normalizes 3-digit and 6-digit hex colors and rejects invalid values", () => {
    expect(normalizeHexColor("#faf6ee")).toBe("#FAF6EE");
    expect(normalizeHexColor("f3e9d2")).toBe("#F3E9D2");
    expect(normalizeHexColor(" #abc ")).toBe("#AABBCC");
    expect(normalizeHexColor("0f8")).toBe("#00FF88");

    expect(normalizeHexColor("")).toBeNull();
    expect(normalizeHexColor("#12")).toBeNull();
    expect(normalizeHexColor("#12345")).toBeNull();
    expect(normalizeHexColor("#GGGGGG")).toBeNull();
    expect(normalizeHexColor("rgb(255, 255, 255)")).toBeNull();
  });

  it("computes high-contrast light-paper tokens for bright presets", () => {
    for (const hex of ["#FFFFFF", "#FAF6EE", "#F3E9D2", "#EDF1F5"]) {
      const tokens = computePaperContrastTokens(hex);
      expect(tokens.paperBg).toBe(hex);
      expect(tokens.isDarkPaper).toBe(false);
      expect(getContrastRatio(tokens.paperBg, tokens.paperText)).toBeGreaterThanOrEqual(7);
      expect(getContrastRatio(tokens.paperBg, tokens.paperMuted)).toBeGreaterThanOrEqual(4.5);
      expect(tokens.paperRule).toMatch(/^rgba\(/);
    }
  });

  it("computes high-contrast dark-paper tokens for Night Charcoal and dark custom hexes", () => {
    for (const hex of ["#1C1F24", "#000000", "#102030", "#2A1F1A"]) {
      const tokens = computePaperContrastTokens(hex);
      expect(tokens.paperBg).toBe(hex);
      expect(tokens.isDarkPaper).toBe(true);
      expect(getContrastRatio(tokens.paperBg, tokens.paperText)).toBeGreaterThanOrEqual(7);
      expect(getContrastRatio(tokens.paperBg, tokens.paperMuted)).toBeGreaterThanOrEqual(4.5);
      expect(tokens.paperRule).toMatch(/^rgba\(/);
    }
  });

  it("guarantees WCAG AA (>= 4.5:1) contrast for text and muted captions on challenging custom hexes", () => {
    const trickyColors = [
      "#757575",
      "#767676",
      "#808080",
      "#666666",
      "#FF0000",
      "#00FF00",
      "#0000FF",
      "#FFFF00",
      "#B84430",
      "#405416",
      "#008AA1",
      "#D99E73",
    ];

    for (const hex of trickyColors) {
      const tokens = computePaperContrastTokens(hex);
      expect(getContrastRatio(tokens.paperBg, tokens.paperText)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(tokens.paperBg, tokens.paperMuted)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("falls back safely on invalid hex input in computePaperContrastTokens", () => {
    const tokens = computePaperContrastTokens("not-a-color");
    expect(tokens.paperBg).toBe("#FFFFFF");
    expect(tokens.isDarkPaper).toBe(false);
    expect(getContrastRatio(tokens.paperBg, tokens.paperText)).toBeGreaterThanOrEqual(7);
  });

  it("resolves preset and custom paper background configs accurately", () => {
    expect(resolvePaperBgHex({ preset: "theme", tintPdfs: false })).toBeNull();
    expect(resolvePaperBgHex({ preset: "warm-ivory", tintPdfs: false })).toBe("#FAF6EE");
    expect(
      resolvePaperBgHex({ preset: "custom", customHex: " #f8f4e8 ", tintPdfs: true }),
    ).toBe("#F8F4E8");
    expect(
      resolvePaperBgHex({ preset: "custom", customHex: "invalid", tintPdfs: false }),
    ).toBeNull();
  });

  it("applies inline CSS overrides and data-paper-tint-pdf, and clears overrides for Match Theme", () => {
    const { root, styles, attrs } = createMockRoot();

    // Apply Sepia Book with PDF tinting enabled
    const sepiaConfig: PaperBgConfig = { preset: "sepia-book", tintPdfs: true };
    const sepiaTokens = applyPaperBackgroundToRoot(sepiaConfig, root);
    expect(sepiaTokens).not.toBeNull();
    expect(styles.get("--paper-bg")).toBe("#F3E9D2");
    expect(styles.get("--paper-text")).toBe(sepiaTokens?.paperText);
    expect(styles.get("--paper-muted")).toBe(sepiaTokens?.paperMuted);
    expect(styles.get("--paper-rule")).toBe(sepiaTokens?.paperRule);
    expect(attrs.get("data-paper-tint-pdf")).toBe("true");

    // Apply custom dark hex with PDF tinting disabled
    const customDarkConfig: PaperBgConfig = {
      preset: "custom",
      customHex: "#1b222c",
      tintPdfs: false,
    };
    const darkTokens = applyPaperBackgroundToRoot(customDarkConfig, root);
    expect(darkTokens?.isDarkPaper).toBe(true);
    expect(styles.get("--paper-bg")).toBe("#1B222C");
    expect(attrs.get("data-paper-tint-pdf")).toBe("false");

    // Return to Match Theme: inline paper overrides must be cleared
    const themeConfig: PaperBgConfig = { preset: "theme", tintPdfs: false };
    const cleared = applyPaperBackgroundToRoot(themeConfig, root);
    expect(cleared).toBeNull();
    expect(styles.has("--paper-bg")).toBe(false);
    expect(styles.has("--paper-text")).toBe(false);
    expect(styles.has("--paper-muted")).toBe(false);
    expect(styles.has("--paper-rule")).toBe(false);
    expect(attrs.get("data-paper-tint-pdf")).toBe("false");
  });

  it("applies directly to document.documentElement when root argument is omitted", () => {
    const { root, styles, attrs } = createMockRoot();
    const prevDoc = globalThis.document;
    Object.defineProperty(globalThis, "document", {
      value: { documentElement: root },
      configurable: true,
      writable: true,
    });

    try {
      applyPaperBackgroundToRoot({ preset: "soft-slate", tintPdfs: true });
      expect(styles.get("--paper-bg")).toBe("#EDF1F5");
      expect(attrs.get("data-paper-tint-pdf")).toBe("true");

      applyPaperBackgroundToRoot({ preset: "theme", tintPdfs: true });
      expect(styles.size).toBe(0);
      expect(attrs.get("data-paper-tint-pdf")).toBe("true");
    } finally {
      Object.defineProperty(globalThis, "document", {
        value: prevDoc,
        configurable: true,
        writable: true,
      });
    }
  });
});
