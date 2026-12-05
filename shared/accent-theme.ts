export const accentThemeIds = ["arctic-teal", "rose-pink", "ember-orange", "crimson-red"] as const;
export type AccentTheme = typeof accentThemeIds[number];
export const DEFAULT_ACCENT_THEME: AccentTheme = "arctic-teal";
export const accentThemes = [
  { id: "arctic-teal", label: "Arctic Teal", hex: "#54D3D2", foreground: "#081A2B", text: "#54D3D2", rgb: "84, 211, 210", hsl: "180 59% 58%" },
  { id: "rose-pink", label: "Rose Pink", hex: "#EC4899", foreground: "#081A2B", text: "#F78AC0", rgb: "236, 72, 153", hsl: "330 81% 60%" },
  { id: "ember-orange", label: "Ember Orange", hex: "#F4773B", foreground: "#081A2B", text: "#FFAD80", rgb: "244, 119, 59", hsl: "19 89% 59%" },
  { id: "crimson-red", label: "Crimson Red", hex: "#DC2626", foreground: "#FFFFFF", text: "#FF8585", rgb: "220, 38, 38", hsl: "0 72% 51%" },
] as const;
export function isAccentTheme(value: unknown): value is AccentTheme {
  return typeof value === "string" && (accentThemeIds as readonly string[]).includes(value);
}
