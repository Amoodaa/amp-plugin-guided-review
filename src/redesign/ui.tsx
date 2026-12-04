import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { color, font } from "./tokens.stylex.ts";

// ── Icons: 16px strokes, drawn to match Linear's line weight ──

const paths = {
  pr: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="12.5" r="1.5" />
      <path d="M4.5 5v6M11.5 11V6.5a2 2 0 0 0-2-2H7.5M9 3 7.5 4.5 9 6" />
    </>
  ),
  merged: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="8.5" r="1.5" />
      <path d="M4.5 5v6M4.5 5c0 2.4 2.4 3.5 5.5 3.5" />
    </>
  ),
  closed: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="12.5" r="1.5" />
      <path d="M4.5 5v6M10 3.5l3 3M13 3.5l-3 3" />
    </>
  ),
  check: <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />,
  chevronRight: <path d="M6.5 4.5 10 8l-3.5 3.5" />,
  chevronDown: <path d="M4.5 6.5 8 10l3.5-3.5" />,
  caret: <path d="M6 5l4 3-4 3z" fill="currentColor" stroke="none" />,
  link: (
    <path d="M7 9.2a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.7.7M9 6.8a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.7-.7" />
  ),
  send: <path d="M2.5 2.8 13.8 8 2.5 13.2l1.9-5.2zM4.4 8h4.6" />,
  comment: (
    <path d="M8 2.8c3.2 0 5.4 2 5.4 4.6S11.2 12 8 12c-.8 0-1.5-.1-2.2-.3L2.9 13l.8-2.5C3 9.7 2.6 8.6 2.6 7.4 2.6 4.8 4.8 2.8 8 2.8z" />
  ),
  file: <path d="M4 1.8h5l3.5 3.5v8.9h-8.5zM9 1.8v3.5h3.5" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r=".5" />
      <circle cx="8" cy="8" r=".5" />
      <circle cx="12.5" cy="8" r=".5" />
    </>
  ),
  x: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  checks: <path d="M2.5 4l1.3 1.3L6.2 3M2.5 10l1.3 1.3L6.2 9M8.5 4.3h5M8.5 10.3h5" />,
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  reply: <path d="M6.5 4.5 3 8l3.5 3.5M3 8h6.3A3.7 3.7 0 0 1 13 11.7v.8" />,
  external: <path d="M9 2.8h4.2V7M13.2 2.8 7.5 8.5M11.5 9.5v3.7H2.8V4.5h3.7" />,
  commit: (
    <>
      <circle cx="8" cy="8" r="2.4" />
      <path d="M1.8 8h3.8M10.4 8h3.8" />
    </>
  ),
  review: (
    <>
      <path d="M8 2.8c3.2 0 5.4 2 5.4 4.6S11.2 12 8 12c-.8 0-1.5-.1-2.2-.3L2.9 13l.8-2.5C3 9.7 2.6 8.6 2.6 7.4 2.6 4.8 4.8 2.8 8 2.8z" />
      <path d="M5.8 7.4 7.3 8.9 10.2 6" />
    </>
  ),
  issue: (
    <>
      <circle cx="8" cy="8" r="5.5" strokeDasharray="2 1.6" />
    </>
  ),
  sparkle: <path d="M8 2.5 9.3 6.7 13.5 8 9.3 9.3 8 13.5 6.7 9.3 2.5 8 6.7 6.7z" />,
  branch: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5" r="1.5" />
      <path d="M4.5 5v6M11.5 6.5c0 2.5-2 3.5-7 4.5" />
    </>
  ),
  dot: <circle cx="8" cy="8" r="3" fill="currentColor" stroke="none" />,
  ring: <circle cx="8" cy="8" r="3.5" />,
  undo: <path d="M5 6.5H10a3 3 0 0 1 0 6H6M5 6.5 7.5 4M5 6.5 7.5 9" />,
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16, style }: { name: IconName; size?: number; style?: stylex.StyleXStyles }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...stylex.props(s.icon, style)}
    >
      {paths[name]}
    </svg>
  );
}

export function Avatar({ login, url, size = 18 }: { login: string; url?: string | null; size?: number }) {
  if (url) return <img src={url} alt="" width={size} height={size} {...stylex.props(s.avatar, s.size(size))} />;
  const hue = [...login].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span {...stylex.props(s.avatar, s.size(size), s.initial(hue, size))} aria-hidden>
      {login.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label {...stylex.props(s.checkLabel, disabled && s.disabled)} onClick={(e) => e.stopPropagation()}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        {...stylex.props(s.checkInput)}
      />
      <span {...stylex.props(s.box, checked && s.boxOn)} aria-hidden>
        {checked && <Icon name="check" size={11} style={s.boxTick} />}
      </span>
      {label}
    </label>
  );
}

export function Button({
  children,
  onClick,
  variant = "ghost",
  disabled,
  title,
  icon,
  type = "button",
  style,
}: {
  children?: ReactNode;
  onClick?: (e: React.MouseEvent) => void;
  variant?: "primary" | "ghost" | "subtle" | "danger";
  disabled?: boolean;
  title?: string;
  icon?: IconName;
  type?: "button" | "submit";
  style?: stylex.StyleXStyles;
}) {
  return (
    <button
      type={type}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      {...stylex.props(s.button, s[variant], !children && s.iconOnly, disabled && s.disabled, style)}
    >
      {icon && <Icon name={icon} size={15} />}
      {children}
    </button>
  );
}

export function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" | "add" | "accent" | "merged" | "del" }) {
  return <span {...stylex.props(s.chip, s[`chip_${tone}`])}>{children}</span>;
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <span {...stylex.props(s.spinner, s.size(size))} aria-label="Loading" />;
}

/** "3h ago" style; days and older show the date. */
export function timeAgo(iso: string): string {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** GitHub bot logins people know by another name. */
export const displayName = (login: string) => ({ "chatgpt-codex-connector": "Codex", "chatgpt-codex-connector[bot]": "Codex" })[login] ?? login.replace(/\[bot\]$/, "");

export const formatCount = (n: number) => n.toLocaleString("en-US");

export function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { name: path, dir: "" } : { name: path.slice(i + 1), dir: path.slice(0, i + 1) };
}

/** Whether a CSS media query matches, updating when it changes (rotation, folding, resizing). */
export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** Closes when the pointer goes down outside `ref` or Escape is pressed. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, close]);
  return ref;
}

// ── Markdown, styled element by element (StyleX has no descendant selectors) ──

export function Markdown({ children, compact }: { children: string; compact?: boolean }) {
  return (
    <div {...stylex.props(md.root, compact && md.compact)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // GitHub bodies carry HTML (<details>, <sub>, badges); render it, then sanitize it.
        rehypePlugins={[rehypeRaw, [rehypeSanitize, defaultSchema]]}
        components={{
          p: (p) => <p {...stylex.props(md.p)}>{p.children}</p>,
          a: (p) => (
            <a href={p.href} target="_blank" rel="noreferrer" {...stylex.props(md.a)}>
              {p.children}
            </a>
          ),
          code: (p) =>
            /language-|\n/.test(String(p.className ?? "") + String(p.children)) ? (
              <code {...stylex.props(md.blockCode)}>{p.children}</code>
            ) : (
              <code {...stylex.props(md.code)}>{p.children}</code>
            ),
          pre: (p) => <pre {...stylex.props(md.pre)}>{p.children}</pre>,
          ul: (p) => <ul {...stylex.props(md.list)}>{p.children}</ul>,
          ol: (p) => <ol {...stylex.props(md.list)}>{p.children}</ol>,
          li: (p) => <li {...stylex.props(md.li)}>{p.children}</li>,
          h1: (p) => <h3 {...stylex.props(md.h)}>{p.children}</h3>,
          h2: (p) => <h3 {...stylex.props(md.h)}>{p.children}</h3>,
          h3: (p) => <h4 {...stylex.props(md.h)}>{p.children}</h4>,
          h4: (p) => <h4 {...stylex.props(md.h)}>{p.children}</h4>,
          strong: (p) => <strong {...stylex.props(md.strong)}>{p.children}</strong>,
          blockquote: (p) => <blockquote {...stylex.props(md.quote)}>{p.children}</blockquote>,
          img: (p) => <img src={p.src} alt={p.alt ?? ""} {...stylex.props(md.img)} />,
          hr: () => <hr {...stylex.props(md.hr)} />,
          table: (p) => <table {...stylex.props(md.table)}>{p.children}</table>,
          th: (p) => <th {...stylex.props(md.cell, md.th)}>{p.children}</th>,
          td: (p) => <td {...stylex.props(md.cell)}>{p.children}</td>,
          details: (p) => <details {...stylex.props(md.details)}>{p.children}</details>,
          summary: (p) => <summary {...stylex.props(md.summary)}>{p.children}</summary>,
          sub: (p) => <span>{p.children}</span>,
        }}
      >
        {children.replace(/<!--[\s\S]*?-->/g, "").trim()}
      </ReactMarkdown>
    </div>
  );
}

const spin = stylex.keyframes({ to: { transform: "rotate(360deg)" } });

const s = stylex.create({
  icon: { flexShrink: 0 },
  avatar: {
    alignItems: "center",
    borderRadius: 999,
    display: "inline-flex",
    flexShrink: 0,
    justifyContent: "center",
    objectFit: "cover",
  },
  size: (size: number) => ({ height: size, width: size }),
  initial: (hue: number, size: number) => ({
    backgroundColor: `hsl(${hue} 35% 38%)`,
    color: "#fff",
    fontSize: Math.round(size * 0.55),
    fontWeight: 600,
  }),
  checkLabel: {
    alignItems: "center",
    color: color.muted,
    cursor: "pointer",
    display: "inline-flex",
    fontSize: 13,
    gap: 7,
    position: "relative",
    userSelect: "none",
  },
  checkInput: { height: 1, opacity: 0, position: "absolute", width: 1 },
  box: {
    alignItems: "center",
    borderColor: { default: color.borderStrong, ":hover": color.muted },
    borderRadius: 4,
    borderStyle: "solid",
    borderWidth: 1.5,
    boxSizing: "border-box",
    display: "inline-flex",
    height: 14,
    justifyContent: "center",
    transitionDuration: "100ms",
    transitionProperty: "background-color, border-color",
    width: 14,
  },
  boxOn: { backgroundColor: color.accent, borderColor: color.accent },
  boxTick: { color: "#fff", strokeWidth: 2.4 },
  button: {
    alignItems: "center",
    backgroundColor: "transparent",
    borderColor: "transparent",
    borderRadius: 7,
    borderStyle: "solid",
    borderWidth: 1,
    color: color.muted,
    cursor: "pointer",
    display: "inline-flex",
    fontFamily: font.sans,
    fontSize: 13,
    fontWeight: 500,
    gap: 6,
    height: 28,
    paddingInline: 10,
    transitionDuration: "100ms",
    transitionProperty: "background-color, color, border-color",
    whiteSpace: "nowrap",
  },
  iconOnly: { justifyContent: "center", paddingInline: 0, width: 28 },
  primary: {
    backgroundColor: { default: color.accent, ":hover": color.accentHover },
    color: "#fff",
  },
  ghost: {
    backgroundColor: { default: "transparent", ":hover": color.hover },
    color: { default: color.muted, ":hover": color.text },
  },
  subtle: {
    backgroundColor: { default: color.raised, ":hover": color.hover },
    borderColor: color.border,
    color: color.text,
  },
  danger: { backgroundColor: { default: "#c8434b", ":hover": "#d6525a" }, color: "#fff" },
  disabled: { cursor: "default", opacity: 0.45, pointerEvents: "none" },
  chip: {
    alignItems: "center",
    borderRadius: 5,
    display: "inline-flex",
    fontSize: 12,
    fontWeight: 500,
    gap: 4,
    height: 20,
    paddingInline: 6,
    whiteSpace: "nowrap",
  },
  chip_neutral: { backgroundColor: color.hover, color: color.muted },
  chip_warn: { backgroundColor: "rgba(226,185,61,0.12)", color: color.warn },
  chip_add: { backgroundColor: "rgba(76,183,130,0.12)", color: color.add },
  chip_del: { backgroundColor: "rgba(235,87,87,0.12)", color: color.del },
  chip_accent: { backgroundColor: "rgba(94,106,210,0.16)", color: color.accentText },
  chip_merged: { backgroundColor: "rgba(143,126,231,0.15)", color: color.merged },
  spinner: {
    animationDuration: "700ms",
    animationIterationCount: "infinite",
    animationName: spin,
    animationTimingFunction: "linear",
    borderColor: color.borderStrong,
    borderRadius: 999,
    borderStyle: "solid",
    borderTopColor: color.text,
    borderWidth: 2,
    boxSizing: "border-box",
    display: "inline-block",
  },
});

const md = stylex.create({
  root: { color: color.text, fontSize: 15, lineHeight: 1.65, overflowWrap: "anywhere" },
  compact: { fontSize: 14, lineHeight: 1.6 },
  p: { marginBlock: 0, marginBottom: 12 },
  a: { color: color.accentText, textDecoration: { default: "none", ":hover": "underline" } },
  code: {
    backgroundColor: color.code,
    borderColor: color.border,
    borderRadius: 4,
    borderStyle: "solid",
    borderWidth: 1,
    fontFamily: font.mono,
    fontSize: "0.86em",
    paddingBlock: 1,
    paddingInline: 4,
  },
  blockCode: { fontFamily: font.mono, fontSize: 13 },
  pre: {
    backgroundColor: color.code,
    borderRadius: 8,
    marginBlock: 0,
    marginBottom: 12,
    overflowX: "auto",
    paddingBlock: 10,
    paddingInline: 12,
  },
  list: { marginBlock: 0, marginBottom: 12, paddingLeft: 22 },
  li: { marginBottom: 6 },
  h: { fontSize: 15, fontWeight: 600, marginBlock: 0, marginBottom: 8, marginTop: 18 },
  strong: { fontWeight: 600 },
  quote: {
    borderLeftColor: color.borderStrong,
    borderLeftStyle: "solid",
    borderLeftWidth: 3,
    color: color.muted,
    marginInline: 0,
    paddingLeft: 12,
  },
  img: { maxWidth: "100%", verticalAlign: "middle" },
  hr: { borderColor: color.border, borderStyle: "solid", borderWidth: 0, borderTopWidth: 1, marginBlock: 16 },
  table: { borderCollapse: "collapse", fontSize: 13, marginBottom: 12 },
  cell: {
    borderColor: color.border,
    borderStyle: "solid",
    borderWidth: 1,
    paddingBlock: 4,
    paddingInline: 8,
    textAlign: "left",
  },
  th: { fontWeight: 600 },
  details: { marginBottom: 12 },
  summary: { color: color.muted, cursor: "pointer" },
});
