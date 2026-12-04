import "./base.css";
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import * as stylex from "@stylexjs/stylex";
import { PatchDiff } from "@pierre/diffs/react";
import type { Comment, DiffSummary, FileDiff } from "../types";

// Prototype of the redesigned review page: a Linear-style shell in StyleX, with diffs rendered
// by @pierre/diffs. It talks to the unchanged prologue-server API.

async function invoke<T>(command: string, args: object): Promise<T> {
  const response = await fetch(`/api/invoke/${command}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body === "string" ? body : command);
  return body as T;
}

interface Coords {
  repoPath: string;
  base: string;
  head: string;
  mode: "committed" | "all";
  reviewId: number;
}

/** The same coordinates boot_state picks for the first page load. */
async function loadCoords(): Promise<Coords> {
  const { start } = await (await fetch("/api/config")).json();
  const stored: string | undefined = start.activeReview?.baseRef;
  const base = stored && start.branchList.branches.includes(stored) ? stored : start.branchList.defaultBase;
  const mode = start.branchList.uncommitted ? "all" : "committed";
  const head: string = start.branchList.current;
  const repoPath: string = start.repo.path;
  const opened = await invoke<{ review: { id: number } }>("open_review", { repoPath, branch: head, baseRef: base, mode });
  return { repoPath, base, head, mode, reviewId: opened.review.id };
}

/** A unified patch for one file, from the server's hunks. */
function toPatch(diff: FileDiff): string {
  const oldPath = diff.status === "added" ? "/dev/null" : `a/${diff.oldPath ?? diff.path}`;
  const newPath = diff.status === "deleted" ? "/dev/null" : `b/${diff.path}`;
  const lines = [`diff --git a/${diff.oldPath ?? diff.path} b/${diff.path}`, `--- ${oldPath}`, `+++ ${newPath}`];
  for (const hunk of diff.hunks) {
    lines.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
    for (const line of hunk.lines) {
      const mark = line.kind === "addition" ? "+" : line.kind === "deletion" ? "-" : " ";
      lines.push(mark + line.content.replace(/\n$/, ""));
    }
  }
  return `${lines.join("\n")}\n`;
}

const colors = {
  bg: "#18191b",
  panel: "#1d1e21",
  border: "#2a2b2f",
  text: "#e6e6e8",
  muted: "#8a8b90",
  accent: "#5e6ad2",
  add: "#4cb782",
  del: "#eb5757",
};

const s = stylex.create({
  page: {
    backgroundColor: colors.bg,
    color: colors.text,
    fontFamily: "Inter, 'IBM Plex Sans', system-ui, sans-serif",
    fontSize: 13,
    minHeight: "100vh",
  },
  topbar: {
    alignItems: "center",
    borderBottomColor: colors.border,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
    display: "flex",
    gap: 8,
    height: 44,
    paddingInline: 20,
  },
  crumb: { color: colors.muted },
  title: { fontWeight: 500 },
  add: { color: colors.add, fontWeight: 500 },
  del: { color: colors.del, fontWeight: 500 },
  tabs: { display: "flex", gap: 6, paddingBlock: 12, paddingInline: 16 },
  tab: {
    backgroundColor: { default: "transparent", ":hover": "#26272b" },
    borderColor: colors.border,
    borderRadius: 999,
    borderStyle: "solid",
    borderWidth: 1,
    color: colors.muted,
    cursor: "pointer",
    fontSize: 13,
    paddingBlock: 4,
    paddingInline: 12,
    transitionDuration: "120ms",
    transitionProperty: "background-color",
  },
  tabActive: { backgroundColor: "#2c2d31", borderColor: "#2c2d31", color: colors.text, fontWeight: 500 },
  body: { display: "grid", gap: 24, gridTemplateColumns: "260px 1fr", paddingBlock: 8, paddingInline: 16 },
  files: { display: "flex", flexDirection: "column", gap: 2, position: "sticky", top: 8, alignSelf: "start" },
  file: {
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": "#222327" },
    borderRadius: 6,
    color: colors.text,
    display: "flex",
    gap: 8,
    justifyContent: "space-between",
    paddingBlock: 5,
    paddingInline: 8,
    textDecoration: "none",
  },
  fileName: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  diffs: { display: "flex", flexDirection: "column", gap: 16, minWidth: 0 },
  card: {
    borderColor: colors.border,
    borderRadius: 10,
    borderStyle: "solid",
    borderWidth: 1,
    overflow: "hidden",
  },
  comment: {
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderRadius: 8,
    borderStyle: "solid",
    borderWidth: 1,
    fontFamily: "Inter, 'IBM Plex Sans', system-ui, sans-serif",
    fontSize: 13,
    lineHeight: 1.5,
    marginBlock: 8,
    marginInline: 12,
    paddingBlock: 10,
    paddingInline: 12,
    whiteSpace: "pre-wrap",
  },
  author: { fontWeight: 600, marginRight: 6 },
  error: { color: colors.del, padding: 20 },
});

function FileCard({ coords, path, comments }: { coords: Coords; path: string; comments: Comment[] }) {
  const [diff, setDiff] = useState<FileDiff>();
  useEffect(() => {
    void invoke<FileDiff>("get_file_diff", { ...coords, ignoreWhitespace: false, path }).then(setDiff);
  }, [coords, path]);
  const patch = useMemo(() => (diff ? toPatch(diff) : undefined), [diff]);
  const annotations = useMemo(
    () =>
      comments
        .filter((c) => c.filePath === path && c.level === "line" && c.endLine != null)
        .map((c) => ({
          side: c.side === "old" ? ("deletions" as const) : ("additions" as const),
          lineNumber: c.endLine!,
          metadata: c,
        })),
    [comments, path],
  );
  if (!patch) return <div {...stylex.props(s.card)} style={{ height: 120 }} />;
  return (
    <div id={path} {...stylex.props(s.card)}>
      <PatchDiff<Comment>
        patch={patch}
        options={{ theme: "pierre-dark", themeType: "dark", diffStyle: "unified", lineDiffType: "word" }}
        lineAnnotations={annotations}
        renderAnnotation={(a) => (
          <div {...stylex.props(s.comment)}>
            <span {...stylex.props(s.author)}>{a.metadata.author}</span>
            {a.metadata.body}
          </div>
        )}
      />
    </div>
  );
}

function App() {
  const [coords, setCoords] = useState<Coords>();
  const [summary, setSummary] = useState<DiffSummary>();
  const [comments, setComments] = useState<Comment[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    loadCoords()
      .then(async (c) => {
        setCoords(c);
        const [sum, list] = await Promise.all([
          invoke<DiffSummary>("get_diff_summary", { ...c, ignoreWhitespace: false }),
          invoke<Comment[]>("list_comments", { reviewId: c.reviewId }),
        ]);
        setSummary(sum);
        setComments(list);
      })
      .catch((e) => setError(String(e)));
  }, []);
  if (error) return <div {...stylex.props(s.page, s.error)}>{error}</div>;
  return (
    <div {...stylex.props(s.page)}>
      <header {...stylex.props(s.topbar)}>
        <span {...stylex.props(s.crumb)}>{coords?.base ?? "…"} ›</span>
        <span {...stylex.props(s.title)}>{coords?.head ?? "Loading"}</span>
        {summary && <span {...stylex.props(s.add)}>+{summary.totalAdditions}</span>}
        {summary && <span {...stylex.props(s.del)}>−{summary.totalDeletions}</span>}
      </header>
      <nav {...stylex.props(s.tabs)}>
        {["Overview", "Guide", "Diff"].map((t) => (
          <button key={t} {...stylex.props(s.tab, t === "Diff" && s.tabActive)}>
            {t}
          </button>
        ))}
      </nav>
      {coords && summary && (
        <main {...stylex.props(s.body)}>
          <aside {...stylex.props(s.files)}>
            {summary.files.map((f) => (
              <a key={f.path} href={`#${f.path}`} {...stylex.props(s.file)}>
                <span {...stylex.props(s.fileName)}>{f.path}</span>
                <span {...stylex.props(s.add)}>+{f.additions}</span>
              </a>
            ))}
          </aside>
          <section {...stylex.props(s.diffs)}>
            {summary.files.map((f) => (
              <FileCard key={f.path} coords={coords} path={f.path} comments={comments} />
            ))}
          </section>
        </main>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
