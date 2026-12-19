export type ThemeFamilyId =
  | "studio-paper"
  | "celadon-ochre"
  | "pine-parchment"
  | "indigo-sand"
  | "plum-linen";

export type ThemeAppearance = "light" | "dark";

export interface ThemeFamilyMeta {
  id: ThemeFamilyId;
  name: string;
  lightInkDefaults: Array<{ color: string; label: string }>;
  darkInkDefaults: Array<{ color: string; label: string }>;
}

/**
 * Five harmonious Light/Dark reading studio families:
 * Studio Paper (original default) + four paired families derived from
 * A Dictionary of Color Combinations (used purely as CSS theme values).
 */
export const THEME_FAMILIES: ThemeFamilyMeta[] = [
  {
    id: "studio-paper",
    name: "Studio Paper",
    lightInkDefaults: [
      { color: "#1F2328", label: "Deep Ink" },
      { color: "#B84430", label: "Margin Crimson" },
      { color: "#2457A6", label: "Fountain Cobalt" },
      { color: "#296B4E", label: "Pine Ink" },
    ],
    darkInkDefaults: [
      { color: "#EDE8DF", label: "Chalk Ink" },
      { color: "#E6735C", label: "Warm Vermilion" },
      { color: "#6CA4F2", label: "Sky Cobalt" },
      { color: "#6AD1A0", label: "Sage Ink" },
    ],
  },
  {
    id: "celadon-ochre",
    name: "Celadon & Ochre",
    lightInkDefaults: [
      { color: "#1B3644", label: "Slate Teal" },
      { color: "#B85E00", label: "Warm Ochre" },
      { color: "#A90636", label: "Deep Carmine" },
      { color: "#417777", label: "Sea Pine" },
    ],
    darkInkDefaults: [
      { color: "#EBD999", label: "Pale Ochre" },
      { color: "#9FC2B2", label: "Soft Celadon" },
      { color: "#D99E73", label: "Warm Clay" },
      { color: "#FF616B", label: "Coral Ink" },
    ],
  },
  {
    id: "pine-parchment",
    name: "Pine & Parchment",
    lightInkDefaults: [
      { color: "#172713", label: "Forest Ink" },
      { color: "#9B5348", label: "Rosewood" },
      { color: "#5E4017", label: "Raw Umber" },
      { color: "#324E2A", label: "Moss Green" },
    ],
    darkInkDefaults: [
      { color: "#F5F5B8", label: "Vellum Ink" },
      { color: "#D99E73", label: "Warm Sand" },
      { color: "#B3D9A3", label: "Soft Fern" },
      { color: "#F59994", label: "Blush Clay" },
    ],
  },
  {
    id: "indigo-sand",
    name: "Indigo & Sand",
    lightInkDefaults: [
      { color: "#0D2B52", label: "Prussian Indigo" },
      { color: "#B85E00", label: "Burnished Brass" },
      { color: "#0057BA", label: "Cobalt Ink" },
      { color: "#5C7287", label: "Harbor Slate" },
    ],
    darkInkDefaults: [
      { color: "#E6E9F0", label: "Moonlit Ink" },
      { color: "#96BFE6", label: "Sky Mist" },
      { color: "#FFB852", label: "Amber Gold" },
      { color: "#A6E6DB", label: "Pale Aqua" },
    ],
  },
  {
    id: "plum-linen",
    name: "Plum & Linen",
    lightInkDefaults: [
      { color: "#3A2030", label: "Mulberry Ink" },
      { color: "#6B2E63", label: "Deep Plum" },
      { color: "#9B5348", label: "Terracotta" },
      { color: "#5C2C45", label: "Burgundy" },
    ],
    darkInkDefaults: [
      { color: "#EFE6EA", label: "Linen Ink" },
      { color: "#D1B0B3", label: "Dusty Rose" },
      { color: "#EBD999", label: "Soft Buff" },
      { color: "#BFABCC", label: "Muted Lavender" },
    ],
  },
];

export function getThemeFamily(id: ThemeFamilyId): ThemeFamilyMeta {
  return THEME_FAMILIES.find((t) => t.id === id) ?? THEME_FAMILIES[0]!;
}
