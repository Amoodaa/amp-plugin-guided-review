import * as stylex from "@stylexjs/stylex";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { PatchDiff } from "@pierre/diffs/react";
import type { DiffLineAnnotation, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import type { Comment, CommentState, FileDiff, FileSummary, NewCommentInput } from "../types";
import { invoke, type Coords } from "./api";
import { Avatar, Button, Checkbox, Icon, Markdown, splitPath, timeAgo, useDismiss, useMedia } from "./ui";
import { color, font } from "./tokens.stylex.ts";

// ── Shared review state, provided by the App ──

export interface ReviewCtx {
  coords: Coords;
  reviewId: number | null;
  diffStyle: "unified" | "split";
  comments: Comment[];
  me: { displayName: string } | null;
  getDiff(path: string): Promise<FileDiff>;
  isReviewed(file: FileSummary): boolean;
  setReviewed(files: FileSummary[], on: boolean): void;
  createComment(input: NewCommentInput): Promise<void>;
  setCommentState(id: number, state: CommentState): Promise<void>;
  githubUrl(path: string): string | null;
  toast(message: string): void;
}

export const Review = createContext<ReviewCtx>(null as unknown as ReviewCtx);
export const useReview = () => useContext(Review);

// ── Patches and file contents for @pierre/diffs ──

const strip = (s: string) => s.replace(/\r?\n$/, "");

/** The server's hunks as one file's unified patch. */
export function toPatch(diff: FileDiff): string {
  const oldName = diff.oldPath ?? diff.path;
  const lines = [
    `diff --git a/${oldName} b/${diff.path}`,
    `--- ${diff.status === "added" ? "/dev/null" : `a/${oldName}`}`,
    `+++ ${diff.status === "deleted" ? "/dev/null" : `b/${diff.path}`}`,
  ];
  for (const hunk of diff.hunks) {
    lines.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
    for (const line of hunk.lines) {
      lines.push((line.kind === "addition" ? "+" : line.kind === "deletion" ? "-" : " ") + strip(line.content));
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * The old side of a file from its new side and the hunks: outside the hunks both sides are the
 * same lines, so swapping each hunk's new lines for its old ones rebuilds the old file.
 */
export function oldFromNew(newText: string, diff: FileDiff): string {
  const next = newText.split("\n");
  const out: string[] = [];
  let i = 0;
  for (const hunk of diff.hunks) {
    const first = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1;
    while (i < first) out.push(next[i++]!);
    for (const line of hunk.lines) {
      if (line.kind === "context") {
        out.push(strip(line.content));
        i++;
      } else if (line.kind === "addition") i++;
      else out.push(strip(line.content));
    }
  }
  while (i < next.length) out.push(next[i++]!);
  return out.join("\n");
}

const DIFF_CSS = `:host{--diffs-dark-bg:#1c1d20;--diffs-light-bg:#ffffff;--diffs-font-family:'IBM Plex Mono',ui-monospace,monospace;--diffs-font-size:12.5px;--diffs-header-font-family:'Inter Variable',Inter,system-ui,sans-serif}`;

// ── Threads on diff lines ──

type Note =
  | { kind: "thread"; root: Comment; replies: Comment[] }
  | { kind: "composer"; range: SelectedLineRange };

export function threadsOf(comments: Comment[]) {
  const replies = new Map<number, Comment[]>();
  for (const c of comments) if (c.parentId !== null) replies.set(c.parentId, [...(replies.get(c.parentId) ?? []), c]);
  return comments
    .filter((c) => c.parentId === null)
    .map((root) => ({ root, replies: (replies.get(root.id) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }));
}

function Composer({
  placeholder,
  onSubmit,
  onCancel,
  autoFocus,
}: {
  placeholder: string;
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const { me } = useReview();
  const input = useRef<HTMLTextAreaElement>(null);
  // The diff mounts annotations after the click that opened this, so focus once it settles.
  useEffect(() => {
    if (!autoFocus) return;
    const id = window.setTimeout(() => input.current?.focus(), 60);
    return () => window.clearTimeout(id);
  }, [autoFocus]);
  const submit = async () => {
    if (!body.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(body.trim());
      setBody("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div {...stylex.props(t.composer)}>
      <Avatar login={me?.displayName ?? "you"} size={20} />
      <textarea
        ref={input}
        rows={body.includes("\n") || body.length > 70 ? 3 : 1}
        value={body}
        placeholder={placeholder}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
            e.preventDefault();
            void submit();
          }
          if (e.key === "Escape") onCancel?.();
        }}
        {...stylex.props(t.textarea)}
      />
      {onCancel && <Button icon="x" title="Cancel" onClick={onCancel} />}
      <Button icon="send" title="Comment (Enter)" variant={body.trim() ? "primary" : "ghost"} disabled={busy} onClick={() => void submit()} />
    </div>
  );
}

export function CommentBody({ c }: { c: Comment }) {
  const agent = /^(agent|amp)$/i.test(c.author);
  return (
    <div {...stylex.props(t.comment)}>
      <div {...stylex.props(t.commentHead)}>
        <Avatar login={agent ? "Amp" : c.author === "reviewer" ? "You" : c.author} size={20} />
        <span {...stylex.props(t.author)}>{agent ? "Amp" : c.author === "reviewer" ? "You" : c.author}</span>
        <span {...stylex.props(t.faint)}>{timeAgo(c.createdAt)}</span>
      </div>
      <div {...stylex.props(t.commentText)}>
        <Markdown compact>{c.body}</Markdown>
      </div>
    </div>
  );
}

/**
 * Reads its comments from the review state by root id: the diff caches annotation elements per
 * line, so data passed through the annotation itself would go stale.
 */
function Thread({ rootId }: { rootId: number }) {
  const ctx = useReview();
  const thread = useMemo(() => threadsOf(ctx.comments).find((x) => x.root.id === rootId), [ctx.comments, rootId]);
  if (!thread) return null;
  return <ThreadView root={thread.root} replies={thread.replies} />;
}

function ThreadView({ root, replies }: { root: Comment; replies: Comment[] }) {
  const ctx = useReview();
  const resolved = root.state !== "open";
  const [open, setOpen] = useState(!resolved);
  return (
    <div {...stylex.props(t.thread)} data-thread={root.id}>
      <div {...stylex.props(t.threadBar)}>
        <span {...stylex.props(t.faint)}>
          {root.startLine !== root.endLine ? `Lines ${root.startLine}–${root.endLine}` : `Line ${root.endLine}`}
          {resolved && " · Resolved"}
        </span>
        <span {...stylex.props(t.grow)} />
        <Button
          icon={resolved ? "undo" : "check"}
          title={resolved ? "Reopen" : "Resolve"}
          onClick={() => void ctx.setCommentState(root.id, resolved ? "open" : "resolved")}
        />
        <Button icon={open ? "chevronDown" : "chevronRight"} title={open ? "Collapse" : "Expand"} onClick={() => setOpen(!open)} />
      </div>
      {open && (
        <>
          {[root, ...replies].map((c) => (
            <CommentBody key={c.id} c={c} />
          ))}
          {!resolved && (
            <Composer
              placeholder="Leave a reply…"
              onSubmit={(body) => ctx.createComment({ level: root.level, parentId: root.id, body })}
            />
          )}
        </>
      )}
    </div>
  );
}

// ── A file's card: header, Reviewed checkbox, and the lazily loaded diff ──

/** True once the element is within `margin` of the viewport; stays true. */
export function useNearViewport<T extends Element>(margin = "1200px 0px") {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [margin, near]);
  return [ref, near] as const;
}

const estimate = (f: FileSummary) => Math.min(60 + (f.additions + f.deletions + 4) * 24, 3000);

export function FileCard({ file, anchor }: { file: FileSummary; anchor: string }) {
  const ctx = useReview();
  const reviewed = ctx.isReviewed(file);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const isOpen = expanded ?? !reviewed;
  useEffect(() => setExpanded(null), [reviewed]);
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const [diff, setDiff] = useState<FileDiff>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (near && isOpen && !file.binary) ctx.getDiff(file.path).then(setDiff, (e: Error) => setError(e.message));
  }, [near, isOpen, file.path, file.binary, ctx]);
  const [composer, setComposer] = useState<SelectedLineRange | null>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useDismiss(menu, useCallback(() => setMenu(false), []));
  const { name, dir } = splitPath(file.path);
  const fileComments = useMemo(() => ctx.comments.filter((c) => c.filePath === file.path), [ctx.comments, file.path]);
  const threads = useMemo(() => threadsOf(fileComments).filter((x) => x.root.level === "line" && x.root.endLine != null), [fileComments]);

  const patch = useMemo(() => (diff ? toPatch(diff) : undefined), [diff]);
  const notes = useMemo(() => {
    const list: DiffLineAnnotation<Note>[] = threads.map((x) => ({
      side: x.root.side === "old" ? "deletions" : "additions",
      lineNumber: x.root.endLine!,
      metadata: { kind: "thread", ...x },
    }));
    if (composer) {
      list.push({
        side: (composer.endSide ?? composer.side) === "deletions" ? "deletions" : "additions",
        lineNumber: composer.end,
        metadata: { kind: "composer", range: composer },
      });
    }
    return list;
  }, [threads, composer]);

  const coords = ctx.coords;
  const phone = useMedia("(max-width: 760px)");
  const touch = useMedia("(hover: none)");
  const options = useMemo(
    () => ({
      theme: { dark: "pierre-dark", light: "pierre-light" },
      themeType: "system" as const,
      diffStyle: ctx.diffStyle,
      lineDiffType: "word-alt" as const,
      hunkSeparators: "line-info" as const,
      // Wrapped code at phone width is a column of fragments; scroll sideways there instead.
      overflow: phone ? ("scroll" as const) : ("wrap" as const),
      disableFileHeader: true,
      unsafeCSS: DIFF_CSS,
      enableGutterUtility: true,
      enableLineSelection: true,
      onGutterUtilityClick: (range: SelectedLineRange) => setComposer(range),
      // A tap on a line number comments on that line where there is no hover to show the gutter button.
      onLineSelectionEnd: (range: SelectedLineRange | null) => range && (touch || range.start !== range.end) && setComposer(range),
      // Expanding unchanged lines needs whole files; the server has the new side, and the old one
      // follows from it and the hunks.
      loadDiffFiles: async (_meta: FileDiffMetadata) => {
        const current = await ctx.getDiff(file.path);
        const newText =
          file.status === "deleted"
            ? ""
            : await invoke<string>("get_file_content", { repoPath: coords.repoPath, head: coords.head, mode: coords.mode, path: file.path });
        const newFile = { name: file.path, contents: newText };
        if (file.status === "added") return { oldFile: { name: file.path, contents: "" }, newFile };
        return { oldFile: { name: current.oldPath ?? file.path, contents: oldFromNew(newText, current) }, newFile };
      },
    }),
    [ctx, coords, file.path, file.status, phone, touch],
  );

  const submitComposer = async (body: string) => {
    if (!composer) return;
    const side = (composer.endSide ?? composer.side) === "deletions" ? "old" : "new";
    await ctx.createComment({
      level: "line",
      filePath: file.path,
      side,
      startLine: Math.min(composer.start, composer.end),
      endLine: Math.max(composer.start, composer.end),
      body,
    });
    setComposer(null);
  };

  return (
    <div ref={ref} id={anchor} data-file={file.path} {...stylex.props(t.card)}>
      <div {...stylex.props(t.head)} onClick={() => setExpanded(!isOpen)}>
        <Icon name="file" size={15} style={t.faintIcon} />
        <span {...stylex.props(t.fileName, file.status === "added" && t.added, file.status === "deleted" && t.deleted)}>{name}</span>
        <span {...stylex.props(t.dir)}>{dir}</span>
        <span {...stylex.props(t.grow)} />
        {threads.length > 0 && (
          <span {...stylex.props(t.count)}>
            <Icon name="comment" size={13} /> {threads.length}
          </span>
        )}
        {file.additions > 0 && <span {...stylex.props(t.addNum)}>+{file.additions}</span>}
        {file.deletions > 0 && <span {...stylex.props(t.delNum)}>−{file.deletions}</span>}
        <Checkbox label={<span {...stylex.props(t.wideOnly)}>Reviewed</span>} checked={reviewed} onChange={(on) => ctx.setReviewed([file], on)} />
        <div ref={menuRef} {...stylex.props(t.menuWrap)} onClick={(e) => e.stopPropagation()}>
          <Button icon="more" title="File actions" onClick={() => setMenu(!menu)} />
          {menu && (
            <div {...stylex.props(t.menu)} role="menu">
              <button
                {...stylex.props(t.menuItem)}
                onClick={() => {
                  void navigator.clipboard?.writeText(file.path);
                  ctx.toast("Path copied");
                  setMenu(false);
                }}
              >
                Copy path
              </button>
              {ctx.githubUrl(file.path) && (
                <a {...stylex.props(t.menuItem)} href={ctx.githubUrl(file.path)!} target="_blank" rel="noreferrer">
                  View file on GitHub
                </a>
              )}
            </div>
          )}
        </div>
      </div>
      {isOpen && (
        <div {...stylex.props(t.body)} style={patch ? undefined : { minHeight: estimate(file) }}>
          {file.binary ? (
            <div {...stylex.props(t.placeholder)}>Binary file</div>
          ) : error ? (
            <div {...stylex.props(t.placeholder)}>{error}</div>
          ) : patch ? (
            <PatchDiff<Note>
              patch={patch}
              options={options}
              lineAnnotations={notes}
              renderAnnotation={(a) =>
                a.metadata.kind === "composer" ? (
                  <div {...stylex.props(t.inline)}>
                    <Composer autoFocus placeholder="Leave a comment…" onSubmit={submitComposer} onCancel={() => setComposer(null)} />
                  </div>
                ) : (
                  <div {...stylex.props(t.inline)}>
                    <Thread rootId={a.metadata.root.id} />
                  </div>
                )
              }
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Phones, a folded Fold and one Surface Duo screen. */
const PHONE = "@media (max-width: 760px)";

const t = stylex.create({
  card: {
    backgroundColor: color.card,
    borderColor: color.border,
    borderRadius: 10,
    borderStyle: "solid",
    borderWidth: 1,
    overflow: "clip",
    scrollMarginTop: 16,
  },
  head: {
    alignItems: "center",
    cursor: "pointer",
    display: "flex",
    gap: { default: 8, [PHONE]: 6 },
    height: 40,
    paddingInline: { default: 14, [PHONE]: 10 },
    position: "sticky",
    top: 0,
    zIndex: 2,
    backgroundColor: color.card,
    userSelect: "none",
  },
  faintIcon: { color: color.faint },
  fileName: { color: color.text, fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  wideOnly: { display: { default: null, [PHONE]: "none" } },
  added: { color: color.add },
  deleted: { color: color.del, textDecoration: "line-through" },
  dir: { color: color.muted, flexShrink: 100, fontSize: 13, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  grow: { flexGrow: 1 },
  count: { alignItems: "center", color: color.muted, display: "inline-flex", fontSize: 12, gap: 3 },
  addNum: { color: color.add, fontFamily: font.mono, fontSize: 12 },
  delNum: { color: color.del, fontFamily: font.mono, fontSize: 12 },
  menuWrap: { position: "relative" },
  menu: {
    backgroundColor: color.raised,
    borderColor: color.borderStrong,
    borderRadius: 8,
    borderStyle: "solid",
    borderWidth: 1,
    boxShadow: `0 8px 24px ${color.shadow}`,
    display: "flex",
    flexDirection: "column",
    minWidth: 180,
    padding: 4,
    position: "absolute",
    right: 0,
    top: 32,
    zIndex: 10,
  },
  menuItem: {
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderRadius: 5,
    borderWidth: 0,
    color: color.text,
    cursor: "pointer",
    fontFamily: font.sans,
    fontSize: 13,
    paddingBlock: 6,
    paddingInline: 8,
    textAlign: "left",
    textDecoration: "none",
  },
  body: { borderTopColor: color.border, borderTopStyle: "solid", borderTopWidth: 1, minWidth: 0 },
  placeholder: { color: color.muted, fontSize: 13, padding: 16 },
  inline: { fontFamily: font.sans, paddingBlock: 6, paddingInline: 10 },
  thread: {
    backgroundColor: color.raised,
    borderColor: color.border,
    borderRadius: 8,
    borderStyle: "solid",
    borderWidth: 1,
    maxWidth: 760,
  },
  threadBar: { alignItems: "center", display: "flex", gap: 2, paddingBlock: 2, paddingLeft: 12, paddingRight: 4 },
  faint: { color: color.faint, fontSize: 12 },
  comment: { paddingBlock: 8, paddingInline: 12 },
  commentHead: { alignItems: "center", display: "flex", gap: 8, marginBottom: 4 },
  author: { color: color.text, fontSize: 13, fontWeight: 600 },
  commentText: { paddingLeft: 28 },
  composer: {
    alignItems: "center",
    borderTopColor: color.border,
    borderTopStyle: "solid",
    borderTopWidth: 1,
    display: "flex",
    gap: 8,
    paddingBlock: 8,
    paddingInline: 12,
  },
  textarea: {
    backgroundColor: "transparent",
    borderWidth: 0,
    color: color.text,
    flexGrow: 1,
    fontFamily: font.sans,
    fontSize: 14,
    lineHeight: 1.5,
    outline: "none",
    resize: "none",
    "::placeholder": { color: color.faint },
  },
});
