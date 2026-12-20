export type ThemeFamilyId =
  | "studio-paper"
  | "olive-chestnut"
  | "harbor-persimmon"
  | "walnut-verdigris"
  | "vellum-crimson";

export type ThemeAppearance = "light" | "dark";

export interface ThemeFamilyMeta {
  id: ThemeFamilyId;
  name: string;
  /** Optional quick reference colors derived from the theme (never overwrites user's chosen ink) */
  suggestedColors: string[];
}

/**
 * Five paired Light/Dark reading studio families:
 * Studio Paper (default) + four three-color families from Part II of A Dictionary of Color Combinations.
 */
export const THEME_FAMILIES: ThemeFamilyMeta[] = [
  {
    id: "studio-paper",
    name: "Studio Paper",
    suggestedColors: ["#1F2328", "#B84430", "#2457A6", "#296B4E"],
  },
  {
    id: "olive-chestnut",
    name: "Olive & Chestnut",
    suggestedColors: ["#6C2B11", "#D99E73", "#405416"],
  },
  {
    id: "harbor-persimmon",
    name: "Harbor & Persimmon",
    suggestedColors: ["#1B3644", "#008AA1", "#FA9442"],
  },
  {
    id: "walnut-verdigris",
    name: "Walnut & Verdigris",
    suggestedColors: ["#5E4017", "#417777", "#BAA600"],
  },
  {
    id: "vellum-crimson",
    name: "Vellum & Crimson",
    suggestedColors: ["#A10B2B", "#B5D1CC", "#FFF59E"],
  },
];

export function getThemeFamily(id: ThemeFamilyId): ThemeFamilyMeta {
  return THEME_FAMILIES.find((t) => t.id === id) ?? THEME_FAMILIES[0]!;
}
