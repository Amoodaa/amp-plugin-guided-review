import * as stylex from "@stylexjs/stylex";

/** Dark palette modelled on Linear's review screens. */
export const color = stylex.defineVars({
  bg: "#191a1c",
  raised: "#1f2023",
  card: "#1c1d20",
  hover: "#25262a",
  active: "#2d2e33",
  border: "#2a2b30",
  borderStrong: "#36373d",
  text: "#e3e4e6",
  muted: "#8b8d94",
  faint: "#5f6168",
  accent: "#5e6ad2",
  accentHover: "#6c78e3",
  add: "#4cb782",
  del: "#eb5757",
  warn: "#e2b93d",
  merged: "#8f7ee7",
  code: "#26272b",
});

export const font = stylex.defineVars({
  sans: "'Inter Variable', Inter, system-ui, -apple-system, sans-serif",
  mono: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
});
