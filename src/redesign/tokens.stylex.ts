import * as stylex from "@stylexjs/stylex";

/**
 * Follows the system color scheme. Plugins can't read Amp's theme, but a portal page in Amp
 * inherits the embedding page's color scheme, so this matches Amp wherever Amp declares its own.
 */
const LIGHT = "@media (prefers-color-scheme: light)";

/** Palettes modelled on Linear's review screens, dark and light. */
export const color = stylex.defineVars({
  bg: { default: "#191a1c", [LIGHT]: "#fcfcfd" },
  raised: { default: "#1f2023", [LIGHT]: "#f4f4f6" },
  card: { default: "#1c1d20", [LIGHT]: "#ffffff" },
  hover: { default: "#25262a", [LIGHT]: "#eeeff2" },
  active: { default: "#2d2e33", [LIGHT]: "#e6e7eb" },
  border: { default: "#2a2b30", [LIGHT]: "#e4e5e9" },
  borderStrong: { default: "#36373d", [LIGHT]: "#d3d5da" },
  text: { default: "#e3e4e6", [LIGHT]: "#1b1c1f" },
  muted: { default: "#8b8d94", [LIGHT]: "#6b6f76" },
  faint: { default: "#5f6168", [LIGHT]: "#a0a3a9" },
  accent: { default: "#5e6ad2", [LIGHT]: "#5e6ad2" },
  accentHover: { default: "#6c78e3", [LIGHT]: "#4f5bc4" },
  /** Links and accent text, which need more contrast than the accent fill. */
  accentText: { default: "#9aa4f2", [LIGHT]: "#4f5bc4" },
  add: { default: "#4cb782", [LIGHT]: "#2f9e64" },
  del: { default: "#eb5757", [LIGHT]: "#d6454f" },
  warn: { default: "#e2b93d", [LIGHT]: "#a47c0a" },
  merged: { default: "#8f7ee7", [LIGHT]: "#7a62d9" },
  code: { default: "#26272b", [LIGHT]: "#f1f2f4" },
  /** Menus and popovers above the page. */
  popover: { default: "#202125", [LIGHT]: "#ffffff" },
  shadow: { default: "rgba(0,0,0,.45)", [LIGHT]: "rgba(20,22,30,.14)" },
  overlay: { default: "rgba(0,0,0,.45)", [LIGHT]: "rgba(20,22,30,.25)" },
});

export const font = stylex.defineVars({
  sans: "'Inter Variable', Inter, system-ui, -apple-system, sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
});
