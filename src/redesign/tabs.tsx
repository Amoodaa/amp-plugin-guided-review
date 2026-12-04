import * as stylex from "@stylexjs/stylex";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FileSummary, Guide } from "../types";
import type { PullRequest } from "./api";
import { PrMeta, type FileGroup } from "./overview";
import { FileCard, useReview } from "./review";
import { Button, Checkbox, Icon, Markdown, Spinner, splitPath } from "./ui";
import { color, font } from "./tokens.stylex.ts";

export const fileAnchor = (tab: string, path: string) => `${tab}:${path}`;

export function scrollToFile(tab: string, path: string) {
  scrollPinned(fileAnchor(tab, path));
}

/**
 * Jumps to the element instantly and keeps it at the top while the lazy diffs around it render
 * and change height, until the reader scrolls or about two seconds pass.
 */
function scrollPinned(id: string) {
  const el = document.getElementById(id);
  const scroller = el?.closest("main");
  if (!el || !scroller) return;
  el.scrollIntoView({ block: "start" });
  const resize = new ResizeObserver(() => el.scrollIntoView({ block: "start" }));
  for (const child of scroller.children) resize.observe(child);
  const stop = () => {
    resize.disconnect();
    for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) scroller.removeEventListener(type, stop);
  };
  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) scroller.addEventListener(type, stop, { passive: true });
  setTimeout(stop, 2000);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Index of the section whose top most recently passed the upper third of the scroller. */
function useCurrentSection(count: number, scroller: React.RefObject<HTMLElement | null>) {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => {
      const line = el.getBoundingClientRect().top + el.clientHeight / 3;
      let index = 0;
      for (let i = 0; i < count; i++) {
        const top = document.getElementById(`section-${i}`)?.getBoundingClientRect().top;
        if (top !== undefined && top <= line) index = i;
      }
      setCurrent(index);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    return () => el.removeEventListener("scroll", update);
  }, [count, scroller]);
  return current;
}

/** The section jump rail on the left edge: ticks, and the list of sections on hover. */
function SectionRail({ groups, current, summaries }: { groups: FileGroup[]; current: number; summaries: string[] }) {
  const [open, setOpen] = useState(false);
  const jump = (i: number) => {
    scrollPinned(`section-${i}`);
    setOpen(false);
  };
  return (
    <div {...stylex.props(g.rail)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} data-testid="section-rail">
      <div {...stylex.props(g.ticks)} onClick={() => setOpen(true)}>
        {groups.map((_, i) => (
          <span key={i} {...stylex.props(g.tick, i === current && g.tickOn)} />
        ))}
      </div>
      {open && (
        <div {...stylex.props(g.jump)} role="menu">
          {groups.map((grp, i) => (
            <button key={i} role="menuitem" {...stylex.props(g.jumpItem, i === current && g.jumpOn)} onClick={() => jump(i)}>
              <span {...stylex.props(g.jumpTitle)}>
                {i + 1}. {grp.title}
              </span>
              {summaries[i] && <span {...stylex.props(g.jumpSummary)}>{summaries[i]}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function GuideTab({
  pr,
  title,
  guide,
  groups,
  scroller,
  onGenerate,
  generating,
  available,
}: {
  pr: PullRequest | null | undefined;
  title: string;
  guide: Guide | null;
  groups: FileGroup[];
  scroller: React.RefObject<HTMLElement | null>;
  onGenerate: () => void;
  generating: boolean;
  available: boolean;
}) {
  const ctx = useReview();
  const current = useCurrentSection(groups.length, scroller);
  const summaries = useMemo(() => groups.map((grp) => guide?.sections.find((s) => s.title === grp.title)?.summary ?? ""), [groups, guide]);
  const plain = (text: string) => text.replace(/[`*_]/g, "").split(/(?<=\.)\s/)[0] ?? text;
  return (
    <div {...stylex.props(g.page)}>
      <header {...stylex.props(g.header)}>
        <h1 {...stylex.props(g.title)}>{title}</h1>
        {pr && <PrMeta pr={pr} />}
      </header>
      {!guide && (
        <div {...stylex.props(g.empty)}>
          <Icon name="sparkle" size={18} style={g.accent} />
          <div>
            <div {...stylex.props(g.emptyTitle)}>No review guide yet</div>
            <div {...stylex.props(g.muted)}>A guide splits the change into sections you can review one at a time.</div>
          </div>
          <span {...stylex.props(g.grow)} />
          <Button variant="primary" disabled={generating || !available} onClick={onGenerate}>
            {generating ? <Spinner size={12} /> : <Icon name="sparkle" size={14} />}
            {generating ? "Generating…" : "Generate guide"}
          </Button>
        </div>
      )}
      <SectionRail groups={groups} current={current} summaries={summaries.map(plain)} />
      {groups.map((grp, i) => {
        const done = grp.files.every((f) => ctx.isReviewed(f));
        return (
          <section key={grp.title} id={`section-${i}`} {...stylex.props(g.section)}>
            <div {...stylex.props(g.aside)}>
              <h2 {...stylex.props(g.sectionTitle)}>{grp.title}</h2>
              <div {...stylex.props(g.counter)}>
                <span>
                  <b {...stylex.props(g.counterNow)}>{pad(i + 1)}</b> / {pad(groups.length)}
                </span>
                <Checkbox label="Reviewed" checked={done} onChange={(on) => ctx.setReviewed(grp.files, on)} />
              </div>
              {summaries[i] && (
                <div {...stylex.props(g.summary)}>
                  <Markdown>{summaries[i]!}</Markdown>
                </div>
              )}
              <div {...stylex.props(g.fileList)}>
                {grp.files.map((f) => (
                  <SectionFile key={f.path} file={f} />
                ))}
              </div>
            </div>
            <div {...stylex.props(g.cards)}>
              {grp.files.map((f) => (
                <FileCard key={f.path} file={f} anchor={fileAnchor("guide", f.path)} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function SectionFile({ file }: { file: FileSummary }) {
  const ctx = useReview();
  const reviewed = ctx.isReviewed(file);
  const { name, dir } = splitPath(file.path);
  return (
    <button {...stylex.props(g.sideFile, reviewed && g.sideFileDone)} onClick={() => scrollToFile("guide", file.path)} title={file.path}>
      <Icon name="file" size={14} style={g.faintIcon} />
      <span {...stylex.props(g.sideName, file.status === "added" && g.addText)}>{name}</span>
      <span {...stylex.props(g.sideDir)}>{dir.replace(/\/$/, "")}</span>
      <span {...stylex.props(g.grow)} />
      {reviewed ? <Icon name="check" size={14} style={g.faintIcon} /> : file.additions > 0 && <span {...stylex.props(g.addNum)}>+{file.additions}</span>}
    </button>
  );
}

export function DiffTab({ files }: { files: FileSummary[] }) {
  const ctx = useReview();
  const [filter, setFilter] = useState("");
  const shown = useMemo(() => files.filter((f) => f.path.toLowerCase().includes(filter.toLowerCase())), [files, filter]);
  const reviewedCount = files.filter((f) => ctx.isReviewed(f)).length;
  const input = useRef<HTMLInputElement>(null);
  // On narrow screens the tree folds behind a toggle above the diffs and closes once a file is picked.
  const [treeOpen, setTreeOpen] = useState(false);
  return (
    <div {...stylex.props(g.diffLayout)}>
      <button {...stylex.props(g.treeToggle)} onClick={() => setTreeOpen(!treeOpen)} aria-expanded={treeOpen}>
        <Icon name="file" size={14} />
        Files
        <span {...stylex.props(g.muted)}>
          {reviewedCount} / {files.length} reviewed
        </span>
        <span {...stylex.props(g.grow)} />
        <Icon name={treeOpen ? "chevronDown" : "chevronRight"} size={14} />
      </button>
      <nav {...stylex.props(g.tree, treeOpen && g.treeShown)}>
        <div {...stylex.props(g.treeHead)}>
          <span>
            {reviewedCount} / {files.length} reviewed
          </span>
        </div>
        <input ref={input} value={filter} placeholder="Filter files" onChange={(e) => setFilter(e.target.value)} {...stylex.props(g.filter)} />
        {shown.map((f) => {
          const { name, dir } = splitPath(f.path);
          return (
            <button key={f.path} {...stylex.props(g.treeRow, ctx.isReviewed(f) && g.sideFileDone)} onClick={() => {
                setTreeOpen(false);
                scrollToFile("diff", f.path);
              }}
              title={f.path}
            >
              <span {...stylex.props(g.treeName)}>
                <span {...stylex.props(g.treeDir)}>{dir}</span>
                {name}
              </span>
              {f.additions > 0 && <span {...stylex.props(g.addNum)}>+{f.additions}</span>}
              {f.deletions > 0 && <span {...stylex.props(g.delNum)}>−{f.deletions}</span>}
            </button>
          );
        })}
      </nav>
      <div {...stylex.props(g.cards)}>
        {shown.map((f) => (
          <FileCard key={f.path} file={f} anchor={fileAnchor("diff", f.path)} />
        ))}
      </div>
    </div>
  );
}

/** Phones, a folded Fold and one Surface Duo screen. */
const PHONE = "@media (max-width: 760px)";
/** iPads in portrait and an unfolded Fold: still one column for the guide, with room to spare. */
const TABLET = "@media (min-width: 761px) and (max-width: 1100px)";
const NARROW = "@media (max-width: 1100px)";
/** A Surface Duo or other dual-screen device spanned across both screens, side by side. */
const SPANNED = "@media (horizontal-viewport-segments: 2)";

const g = stylex.create({
  // On phones the left padding leaves room for the section rail.
  page: {
    marginInline: "auto",
    maxWidth: { default: 1600, [SPANNED]: "none" },
    paddingBottom: 200,
    paddingLeft: { default: 36, [TABLET]: 32, [PHONE]: 24 },
    paddingRight: { default: 36, [TABLET]: 32, [PHONE]: 12 },
    paddingTop: { default: 36, [PHONE]: 20 },
  },
  header: { marginBottom: { default: 32, [PHONE]: 20 }, maxWidth: { default: null, [SPANNED]: "calc(env(viewport-segment-right 0 0) - 54px)" } },
  title: { color: color.text, fontSize: { default: 26, [PHONE]: 21 }, fontWeight: 600, letterSpacing: "-0.02em", marginBlock: 0, marginBottom: 10 },
  empty: {
    alignItems: "center",
    backgroundColor: color.card,
    borderColor: color.border,
    borderRadius: 10,
    borderStyle: "solid",
    borderWidth: 1,
    display: "flex",
    gap: 14,
    marginBottom: 32,
    padding: 16,
  },
  emptyTitle: { color: color.text, fontSize: 14, fontWeight: 500, marginBottom: 2 },
  accent: { color: color.accent },
  muted: { color: color.muted, fontSize: 13 },
  grow: { flexGrow: 1 },
  // Summary beside its diffs; stacked above them once the diffs would get too narrow to read.
  section: {
    columnGap: { default: 28, [SPANNED]: "calc(env(viewport-segment-left 1 0) - env(viewport-segment-right 0 0) + 36px)" },
    display: "grid",
    gridTemplateColumns: {
      default: "380px minmax(0, 1fr)",
      [NARROW]: "minmax(0, 1fr)",
      [SPANNED]: "calc(env(viewport-segment-right 0 0) - 54px) minmax(0, 1fr)",
    },
    marginBottom: { default: 72, [PHONE]: 48 },
    rowGap: 16,
    scrollMarginTop: 24,
  },
  aside: { alignSelf: "start", position: { default: "sticky", [NARROW]: "static" }, top: 24 },
  sectionTitle: { color: color.text, fontSize: { default: 21, [PHONE]: 18 }, fontWeight: 600, letterSpacing: "-0.01em", lineHeight: 1.3, marginBlock: 0, marginBottom: 8 },
  counter: { alignItems: "center", color: color.muted, display: "flex", fontFamily: font.mono, fontSize: 12.5, gap: 18, marginBottom: 24 },
  counterNow: { color: color.text, fontWeight: 500 },
  summary: { marginBottom: 20 },
  fileList: { display: "flex", flexDirection: "column", gap: 2 },
  sideFile: {
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderRadius: 7,
    borderWidth: 0,
    color: color.text,
    cursor: "pointer",
    display: "flex",
    fontFamily: font.sans,
    gap: 8,
    paddingBlock: 6,
    paddingInline: 8,
    textAlign: "left",
  },
  sideFileDone: { backgroundColor: { default: color.raised, ":hover": color.hover } },
  sideName: { fontSize: 13, whiteSpace: "nowrap" },
  addText: { color: color.add },
  sideDir: { color: color.muted, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  faintIcon: { color: color.faint },
  addNum: { color: color.add, fontFamily: font.mono, fontSize: 12, flexShrink: 0 },
  delNum: { color: color.del, fontFamily: font.mono, fontSize: 12, flexShrink: 0 },
  cards: { display: "flex", flexDirection: "column", gap: 16, minWidth: 0 },
  rail: { left: 0, paddingBlock: 12, paddingLeft: 6, paddingRight: 14, position: "fixed", top: "45%", zIndex: 20 },
  ticks: { display: "flex", flexDirection: "column", gap: 7 },
  tick: { backgroundColor: color.faint, borderRadius: 1, height: 1.5, width: 9 },
  tickOn: { backgroundColor: color.text, width: 14 },
  jump: {
    backgroundColor: color.popover,
    borderColor: color.borderStrong,
    borderRadius: 10,
    borderStyle: "solid",
    borderWidth: 1,
    boxShadow: `0 12px 40px ${color.shadow}`,
    display: "flex",
    flexDirection: "column",
    gap: 2,
    left: 6,
    padding: 6,
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    width: "min(340px, calc(100vw - 24px))",
  },
  jumpItem: {
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderRadius: 7,
    borderWidth: 0,
    color: color.muted,
    cursor: "pointer",
    display: "flex",
    flexDirection: "column",
    fontFamily: font.sans,
    gap: 2,
    paddingBlock: 6,
    paddingInline: 10,
    textAlign: "left",
  },
  jumpOn: { color: color.text },
  jumpTitle: { fontSize: 13, fontWeight: 500 },
  jumpSummary: {
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
    color: color.faint,
    display: "-webkit-box",
    fontSize: 12,
    lineHeight: 1.35,
    overflow: "hidden",
  },
  diffLayout: {
    columnGap: { default: 20, [SPANNED]: "calc(env(viewport-segment-left 1 0) - env(viewport-segment-right 0 0) + 40px)" },
    display: "grid",
    gridTemplateColumns: {
      default: "300px minmax(0, 1fr)",
      [PHONE]: "minmax(0, 1fr)",
      [TABLET]: "240px minmax(0, 1fr)",
      [SPANNED]: "calc(env(viewport-segment-right 0 0) - 40px) minmax(0, 1fr)",
    },
    paddingBottom: 200,
    paddingInline: { default: 20, [PHONE]: 8 },
    paddingTop: { default: 16, [PHONE]: 8 },
    rowGap: 8,
  },
  treeToggle: {
    alignItems: "center",
    backgroundColor: color.raised,
    borderColor: color.border,
    borderRadius: 8,
    borderStyle: "solid",
    borderWidth: 1,
    color: color.text,
    cursor: "pointer",
    display: { default: "none", [PHONE]: "flex" },
    fontFamily: font.sans,
    fontSize: 13,
    fontWeight: 500,
    gap: 8,
    paddingBlock: 9,
    paddingInline: 12,
  },
  tree: {
    alignSelf: "start",
    display: { default: "flex", [PHONE]: "none" },
    flexDirection: "column",
    gap: 1,
    maxHeight: { default: "calc(100vh - 130px)", [PHONE]: "55vh" },
    minWidth: 0,
    overflowY: "auto",
    position: { default: "sticky", [PHONE]: "static" },
    top: 16,
  },
  treeShown: { display: "flex" },
  treeHead: { color: color.muted, display: { default: "block", [PHONE]: "none" }, fontSize: 12.5, paddingBottom: 8, paddingInline: 8 },
  filter: {
    backgroundColor: color.raised,
    borderColor: color.border,
    borderRadius: 7,
    borderStyle: "solid",
    borderWidth: 1,
    color: color.text,
    fontFamily: font.sans,
    fontSize: 13,
    marginBottom: 8,
    outline: "none",
    paddingBlock: 6,
    paddingInline: 10,
    "::placeholder": { color: color.faint },
  },
  treeRow: {
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderRadius: 6,
    borderWidth: 0,
    color: color.text,
    cursor: "pointer",
    display: "flex",
    fontFamily: font.sans,
    fontSize: 13,
    gap: 6,
    paddingBlock: 5,
    paddingInline: 8,
    textAlign: "left",
  },
  treeName: { flexGrow: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  treeDir: { color: color.muted },
});
