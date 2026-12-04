import * as stylex from "@stylexjs/stylex";
import { useMemo, useState } from "react";
import { PatchDiff } from "@pierre/diffs/react";
import type { FileSummary, Guide } from "../types";
import { github, type GhThread, type PullRequest, type TimelineItem } from "./api";
import { useReview } from "./review";
import { Avatar, Button, Chip, Icon, Markdown, displayName, splitPath, timeAgo, type IconName } from "./ui";
import { color, font } from "./tokens.stylex.ts";

// ── GitHub review threads ──

/** The last `count` lines of a thread's diff hunk, as a patch with its own header. */
function snippetPatch(path: string, hunk: string, count = 4): string | null {
  const [header, ...body] = hunk.split("\n");
  const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(header ?? "");
  if (!m) return null;
  let oldLine = Number(m[1]);
  let newLine = Number(m[2]);
  const rows = body.filter((l) => l.length > 0 && "+- ".includes(l[0]!)).map((l) => {
    const row = { text: l, old: oldLine, new: newLine };
    if (l[0] !== "+") oldLine++;
    if (l[0] !== "-") newLine++;
    return row;
  });
  const tail = rows.slice(-count);
  if (!tail.length) return null;
  const oc = tail.filter((r) => r.text[0] !== "+").length;
  const nc = tail.filter((r) => r.text[0] !== "-").length;
  return [`--- a/${path}`, `+++ b/${path}`, `@@ -${tail[0]!.old},${oc} +${tail[0]!.new},${nc} @@`, ...tail.map((r) => r.text)].join("\n") + "\n";
}

const SNIPPET_OPTIONS = {
  theme: { dark: "pierre-dark", light: "pierre-light" },
  themeType: "system" as const,
  diffStyle: "unified" as const,
  disableFileHeader: true,
  hunkSeparators: "simple" as const,
  overflow: "wrap" as const,
  unsafeCSS: `:host{--diffs-dark-bg:#1f2023;--diffs-light-bg:#f4f4f6;--diffs-font-family:'IBM Plex Mono',ui-monospace,monospace;--diffs-font-size:12.5px}`,
};

function GhThreadCard({ thread, onChange }: { thread: GhThread; onChange: (t: GhThread) => void }) {
  const ctx = useReview();
  const [open, setOpen] = useState(!thread.resolved);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const { name, dir } = splitPath(thread.path);
  const patch = useMemo(() => snippetPatch(thread.path, thread.diffHunk), [thread.path, thread.diffHunk]);

  const toggleResolved = async () => {
    const next = { ...thread, resolved: !thread.resolved };
    onChange(next);
    setOpen(!next.resolved);
    try {
      await github.resolve(thread.id, next.resolved);
    } catch (e) {
      onChange(thread);
      ctx.toast(String((e as Error).message));
    }
  };
  const sendReply = async () => {
    const body = reply.trim();
    if (!body || busy) return;
    setBusy(true);
    const optimistic = { id: `pending-${Date.now()}`, url: "", body, createdAt: new Date().toISOString(), author: { login: ctx.me?.displayName ?? "You", avatarUrl: null } };
    onChange({ ...thread, comments: [...thread.comments, optimistic] });
    setReply("");
    try {
      await github.reply(thread.id, body);
    } catch (e) {
      onChange(thread);
      setReply(body);
      ctx.toast(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  /** Hands the thread to Amp as a Prologue comment on the same line. */
  const sendToAmp = async () => {
    const first = thread.comments[0];
    await ctx.createComment({
      level: thread.line ? "line" : "file",
      filePath: thread.path,
      side: thread.side === "LEFT" ? "old" : "new",
      startLine: thread.line ?? undefined,
      endLine: thread.line ?? undefined,
      body: `From [${first?.author.login}'s GitHub review thread](${first?.url}):\n\n> ${(first?.body ?? "").split("\n").join("\n> ")}`,
    });
    ctx.toast("Added to the review; Send to Amp sends it");
  };

  return (
    <div {...stylex.props(o.thread)}>
      <div {...stylex.props(o.threadHead)}>
        <Icon name="comment" size={15} style={o.mutedIcon} />
        <span {...stylex.props(o.strong)}>{name}</span>
        <span {...stylex.props(o.muted, o.clip)}>{dir}</span>
        {thread.line != null && <span {...stylex.props(o.muted, o.nowrap)}>· Line {thread.line}</span>}
        {thread.outdated && <Chip tone="warn">Outdated</Chip>}
        {thread.resolved && <Chip tone="add">Resolved</Chip>}
        <span {...stylex.props(o.grow)} />
        {thread.canResolve && <Button icon={thread.resolved ? "undo" : "check"} title={thread.resolved ? "Unresolve" : "Resolve"} onClick={() => void toggleResolved()} />}
        <Button icon="send" title="Add to the review for Amp" onClick={() => void sendToAmp()} />
        <Button icon={open ? "chevronDown" : "chevronRight"} title={open ? "Collapse" : "Expand"} onClick={() => setOpen(!open)} />
      </div>
      {open && (
        <>
          {patch && (
            <div {...stylex.props(o.snippet)}>
              <PatchDiff patch={patch} options={SNIPPET_OPTIONS} />
            </div>
          )}
          {thread.comments.map((c) => (
            <div key={c.id} {...stylex.props(o.ghComment)}>
              <div {...stylex.props(o.row)}>
                <Avatar login={c.author.login} url={c.author.avatarUrl} size={20} />
                <span {...stylex.props(o.strong)}>{displayName(c.author.login)}</span>
                <span {...stylex.props(o.faint)}>{timeAgo(c.createdAt)}</span>
              </div>
              <div {...stylex.props(o.indent)}>
                <Markdown compact>{c.body}</Markdown>
              </div>
            </div>
          ))}
          {thread.canReply && (
            <div {...stylex.props(o.replyBox)}>
              <Avatar login={ctx.me?.displayName ?? "you"} size={20} />
              <input
                value={reply}
                placeholder="Leave a reply…"
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void sendReply()}
                {...stylex.props(o.input)}
              />
              <Button icon="send" title="Reply" variant={reply.trim() ? "primary" : "ghost"} disabled={busy} onClick={() => void sendReply()} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Activity ──

type Row =
  | { kind: "opened"; at: string; commits: number }
  | { kind: "commit"; at: string; commit: PullRequest["commits"][number] }
  | { kind: "item"; at: string; item: TimelineItem };

const people = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function Activity({ pr, setPr }: { pr: PullRequest; setPr: (pr: PullRequest) => void }) {
  const rows = useMemo(() => {
    const opened = Date.parse(pr.createdAt);
    const before = pr.commits.filter((c) => Date.parse(c.date) <= opened + 60_000);
    const list: Row[] = [{ kind: "opened", at: pr.createdAt, commits: Math.max(1, before.length) }];
    for (const c of pr.commits.slice(Math.max(1, before.length))) list.push({ kind: "commit", at: c.date, commit: c });
    for (const item of pr.timeline) list.push({ kind: "item", at: item.at, item });
    return list.sort((a, b) => a.at.localeCompare(b.at));
  }, [pr]);
  const threads = useMemo(() => new Map(pr.threads.map((x) => [x.id, x])), [pr.threads]);
  const updateThread = (next: GhThread) => setPr({ ...pr, threads: pr.threads.map((x) => (x.id === next.id ? next : x)) });
  // Reviews with a live (unresolved, current) thread open as cards; the rest stay one line.
  const [expanded, setExpanded] = useState<Set<string>>(
    () =>
      new Set(
        pr.timeline
          .filter((i): i is Extract<TimelineItem, { kind: "review" }> => i.kind === "review")
          .filter((r) => r.threadIds.some((id) => !threads.get(id)?.resolved && !threads.get(id)?.outdated))
          .map((r) => r.id),
      ),
  );
  const toggle = (id: string) => setExpanded((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  const line = (icon: IconName, text: React.ReactNode, at: string, key: string, tone?: stylex.StyleXStyles, onClick?: () => void) => (
    <div key={key} {...stylex.props(o.event, onClick && o.clickable)} onClick={onClick}>
      <Icon name={icon} size={15} style={tone ?? o.mutedIcon} />
      <span>
        {text} <span {...stylex.props(o.faint)}>· {timeAgo(at)}</span>
      </span>
    </div>
  );

  return (
    <section>
      <h3 {...stylex.props(o.sectionTitle)}>Activity</h3>
      <div {...stylex.props(o.events)}>
        {rows.map((row, i) => {
          if (row.kind === "opened")
            return line("pr", <>Opened by {pr.author.login} with {row.commits} commit{row.commits === 1 ? "" : "s"}</>, row.at, "opened", o.addIcon);
          if (row.kind === "commit") {
            const c = row.commit;
            const authored = people(c.authors);
            const by = c.committer && !c.authors.includes(c.committer) ? `${authored} authored and ${c.committer} committed` : `${authored} committed`;
            return line(
              "commit",
              <>
                {by} <code {...stylex.props(o.sha)}>{c.shortOid}</code> {c.headline}
              </>,
              row.at,
              c.oid,
            );
          }
          const item = row.item;
          if (item.kind === "review" && "threadIds" in item) {
            const ago = item.commitsAgo ? ` · ${item.commitsAgo} commit${item.commitsAgo === 1 ? "" : "s"} ago` : "";
            const reviewThreads = item.threadIds.map((id) => threads.get(id)).filter((x): x is GhThread => !!x);
            const addressed = item.commitsAgo !== null && item.commitsAgo > 0 && reviewThreads.every((x) => x.resolved || x.outdated);
            const verb = item.state === "APPROVED" ? "approved" : item.state === "CHANGES_REQUESTED" ? "requested changes" : addressed ? "review addressed" : "reviewed";
            if (!expanded.has(item.id) || (!reviewThreads.length && !item.body))
              return line("review", <>{displayName(item.author.login)} {verb}{ago}</>, row.at, item.id, undefined, () => toggle(item.id));
            return (
              <div key={item.id} {...stylex.props(o.reviewCard)}>
                <div {...stylex.props(o.reviewHead)} onClick={() => toggle(item.id)}>
                  <Avatar login={item.author.login} url={item.author.avatarUrl} size={20} />
                  <span {...stylex.props(o.strong)}>{displayName(item.author.login)}</span>
                  <span {...stylex.props(o.faint)}>{timeAgo(row.at)}</span>
                  <Chip>
                    <Icon name="comment" size={12} /> {verb === "review addressed" ? "Reviewed" : verb[0]!.toUpperCase() + verb.slice(1)}
                  </Chip>
                  {item.commitsAgo ? <span {...stylex.props(o.muted)}>{item.commitsAgo} commits ago</span> : null}
                  <span {...stylex.props(o.grow)} />
                  <a href={item.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} {...stylex.props(o.iconLink)} title="Open on GitHub">
                    <Icon name="external" size={15} />
                  </a>
                </div>
                {item.body && (
                  <div {...stylex.props(o.reviewBody)}>
                    <Markdown compact>{item.body}</Markdown>
                  </div>
                )}
                <div {...stylex.props(o.threads)}>
                  {reviewThreads.map((x) => (
                    <GhThreadCard key={x.id} thread={x} onChange={updateThread} />
                  ))}
                </div>
              </div>
            );
          }
          if (item.kind === "comment" && "body" in item)
            return (
              <div key={(item as { id: string }).id ?? i} {...stylex.props(o.reviewCard)}>
                <div {...stylex.props(o.reviewHead)}>
                  <Avatar login={item.author.login} url={item.author.avatarUrl} size={20} />
                  <span {...stylex.props(o.strong)}>{displayName(item.author.login)}</span>
                  <span {...stylex.props(o.faint)}>commented {timeAgo(item.at)}</span>
                </div>
                <div {...stylex.props(o.reviewBody)}>
                  <Markdown compact>{item.body}</Markdown>
                </div>
              </div>
            );
          const text: Record<string, string> = {
            merged: "merged this pull request",
            closed: "closed this pull request",
            reopened: "reopened this pull request",
            "ready-for-review": "marked this ready for review",
            "head-ref-force-pushed": "force-pushed the branch",
          };
          return line(item.kind === "merged" ? "merged" : "pr", <>{displayName(item.author.login)} {text[item.kind] ?? item.kind}</>, row.at, `${item.kind}-${i}`, item.kind === "merged" ? o.mergedIcon : undefined);
        })}
      </div>
    </section>
  );
}

// ── Sidebar ──

function SideGroup({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div {...stylex.props(o.sideGroup)}>
      <div {...stylex.props(o.sideTitle)}>
        {title}
        {action}
      </div>
      {children}
    </div>
  );
}

const STATUS: Record<PullRequest["state"], { label: string; icon: IconName; tone: "add" | "muted" | "merged" | "del" }> = {
  OPEN: { label: "Open", icon: "pr", tone: "add" },
  DRAFT: { label: "Draft", icon: "pr", tone: "muted" },
  MERGED: { label: "Merged", icon: "merged", tone: "merged" },
  CLOSED: { label: "Closed", icon: "closed", tone: "del" },
};

export interface FileGroup {
  title: string;
  files: FileSummary[];
}

/** Files grouped by guide section, then everything the guide didn't cover. */
export function groupFiles(files: FileSummary[], guide: Guide | null): FileGroup[] {
  if (!guide) return [{ title: "Changes", files }];
  const byPath = new Map(files.map((f) => [f.path, f]));
  const seen = new Set<string>();
  const groups = guide.sections.map((s) => ({
    title: s.title,
    files: s.files.flatMap((p) => {
      const f = byPath.get(p);
      if (!f || seen.has(p)) return [];
      seen.add(p);
      return [f];
    }),
  }));
  const rest = files.filter((f) => !seen.has(f.path));
  if (rest.length) groups.push({ title: "Other changes", files: rest });
  return groups.filter((g) => g.files.length);
}

function Sidebar({ pr, groups, openFile }: { pr: PullRequest; groups: FileGroup[]; openFile: (path: string) => void }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [checksOpen, setChecksOpen] = useState(false);
  const status = STATUS[pr.state];
  const failing = pr.checks.items.filter((c) => ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED"].includes(c.state));
  const pending = pr.checks.items.filter((c) => ["PENDING", "QUEUED", "IN_PROGRESS", "EXPECTED", "WAITING"].includes(c.state));
  const checks = !pr.checks.total
    ? { label: "No checks", tone: tones.muted }
    : failing.length
      ? { label: `${failing.length} failing`, tone: tones.del }
      : pending.length
        ? { label: `${pending.length} running`, tone: tones.warn }
        : { label: "All passed", tone: tones.add };
  return (
    <aside {...stylex.props(o.sidebar)}>
      <SideGroup title="Status">
        <div {...stylex.props(o.sideValue)}>
          <Icon name={status.icon} size={15} style={tones[status.tone]} />
          {status.label}
        </div>
      </SideGroup>
      <SideGroup title="Resolves">
        {pr.closingIssues.length ? (
          pr.closingIssues.map((i) => (
            <a key={i.number} href={i.url} target="_blank" rel="noreferrer" {...stylex.props(o.sideValue, o.link)}>
              <Icon name="issue" size={15} style={o.mutedIcon} />#{i.number} {i.title}
            </a>
          ))
        ) : (
          <a href={pr.url} target="_blank" rel="noreferrer" {...stylex.props(o.sideValue, o.sideMuted, o.link)}>
            <Icon name="plus" size={14} /> Link issue
          </a>
        )}
      </SideGroup>
      <SideGroup title="Reviewers">
        {pr.reviewers.length ? (
          pr.reviewers.map((r) => (
            <div key={r.login} {...stylex.props(o.sideValue)}>
              <Avatar login={r.login} url={r.avatarUrl} size={18} />
              {displayName(r.login)}
              <span {...stylex.props(o.grow)} />
              <span {...stylex.props(o.faint)} title={r.state}>
                <Icon name={r.state === "APPROVED" ? "check" : r.state === "REQUESTED" ? "ring" : "comment"} size={14} />
              </span>
            </div>
          ))
        ) : (
          <div {...stylex.props(o.sideValue, o.sideMuted)}>None</div>
        )}
      </SideGroup>
      <SideGroup title="Checks">
        <button {...stylex.props(o.sideValue, o.sideButton)} onClick={() => setChecksOpen(!checksOpen)}>
          <Icon name="checks" size={15} style={checks.tone} />
          {checks.label}
          <Icon name={checksOpen ? "chevronDown" : "chevronRight"} size={12} style={o.mutedIcon} />
        </button>
        {checksOpen &&
          pr.checks.items.map((c) => (
            <a key={c.name} href={c.url ?? undefined} target="_blank" rel="noreferrer" {...stylex.props(o.checkRow, o.link)}>
              <Icon name={c.state === "SUCCESS" ? "check" : c.state === "SKIPPED" || c.state === "NEUTRAL" ? "ring" : "x"} size={13} style={c.state === "SUCCESS" ? tones.add : c.state === "SKIPPED" || c.state === "NEUTRAL" ? tones.muted : tones.del} />
              {c.name}
            </a>
          ))}
      </SideGroup>
      <SideGroup title="Branch">
        <div {...stylex.props(o.sideValue)}>
          <Icon name="branch" size={15} style={pr.behindBy ? tones.warn : tones.add} />
          {pr.mergeable === "CONFLICTING"
            ? "Has conflicts"
            : pr.behindBy
              ? `${pr.behindBy} commit${pr.behindBy === 1 ? "" : "s"} behind ${pr.baseRefName}`
              : `Up to date with ${pr.baseRefName}`}
        </div>
      </SideGroup>
      <SideGroup title={`${pr.changedFiles} files changed`}>
        {groups.map((g, i) => {
          const adds = g.files.reduce((n, f) => n + f.additions, 0);
          const dels = g.files.reduce((n, f) => n + f.deletions, 0);
          const isOpen = open.has(i);
          return (
            <div key={g.title}>
              <button
                {...stylex.props(o.groupRow)}
                onClick={() => setOpen((s) => (s.has(i) ? new Set([...s].filter((x) => x !== i)) : new Set([...s, i])))}
              >
                <span {...stylex.props(o.groupTitle)}>{g.title}</span>
                <span {...stylex.props(o.faint)}>{g.files.length}</span>
                <Icon name="caret" size={10} style={[o.mutedIcon, isOpen && o.rotated]} />
                <span {...stylex.props(o.grow)} />
                {adds > 0 && <span {...stylex.props(o.add)}>+{adds.toLocaleString()}</span>}
                {dels > 0 && <span {...stylex.props(o.del)}>−{dels.toLocaleString()}</span>}
              </button>
              {isOpen &&
                g.files.map((f) => (
                  <button key={f.path} {...stylex.props(o.fileRow)} onClick={() => openFile(f.path)} title={f.path}>
                    <span {...stylex.props(o.fileName)}>{splitPath(f.path).name}</span>
                    <span {...stylex.props(o.grow)} />
                    {f.additions > 0 && <span {...stylex.props(o.add)}>+{f.additions}</span>}
                    {f.deletions > 0 && <span {...stylex.props(o.del)}>−{f.deletions}</span>}
                  </button>
                ))}
            </div>
          );
        })}
      </SideGroup>
    </aside>
  );
}

export function PrMeta({ pr }: { pr: PullRequest }) {
  return (
    <div {...stylex.props(o.meta)}>
      <Avatar login={pr.author.login} url={pr.author.avatarUrl} size={18} />
      <span {...stylex.props(o.strong)}>{pr.author.login}</span>
      <span {...stylex.props(o.faint)}>·</span>
      <code {...stylex.props(o.ref)}>{pr.baseRefName}</code>
      <span {...stylex.props(o.faint)}>←</span>
      <code {...stylex.props(o.ref)}>{pr.headRefName}</code>
    </div>
  );
}

export function Overview({
  pr,
  setPr,
  groups,
  openFile,
}: {
  pr: PullRequest;
  setPr: (pr: PullRequest) => void;
  groups: FileGroup[];
  openFile: (path: string) => void;
}) {
  return (
    <div {...stylex.props(o.layout)}>
      <header {...stylex.props(o.head)}>
        <h1 {...stylex.props(o.title)}>{pr.title}</h1>
        <PrMeta pr={pr} />
      </header>
      <article {...stylex.props(o.main)}>
        <div {...stylex.props(o.description)}>{pr.body ? <Markdown>{pr.body}</Markdown> : <span {...stylex.props(o.muted)}>No description.</span>}</div>
        <Activity pr={pr} setPr={setPr} />
      </article>
      <Sidebar pr={pr} groups={groups} openFile={openFile} />
    </div>
  );
}

const tones = stylex.create({
  add: { color: color.add },
  muted: { color: color.muted },
  merged: { color: color.merged },
  del: { color: color.del },
  warn: { color: color.warn },
});

/** Phones, a folded Fold and one Surface Duo screen. */
const PHONE = "@media (max-width: 760px)";
/** iPads in portrait and an unfolded Fold. */
const TABLET = "@media (min-width: 761px) and (max-width: 1100px)";
/** A Surface Duo or other dual-screen device spanned across both screens, side by side. */
const SPANNED = "@media (horizontal-viewport-segments: 2)";

const o = stylex.create({
  // Title and description on the left, sidebar on the right; on phones the sidebar sits under the title.
  layout: {
    columnGap: {
      default: 56,
      [TABLET]: 32,
      [SPANNED]: "calc(env(viewport-segment-left 1 0) - env(viewport-segment-right 0 0) + 36px)",
    },
    display: "grid",
    gridTemplateAreas: { default: '"head side" "body side"', [PHONE]: '"head" "side" "body"' },
    gridTemplateColumns: {
      default: "minmax(0, 1fr) 420px",
      [TABLET]: "minmax(0, 1fr) 260px",
      [PHONE]: "minmax(0, 1fr)",
      [SPANNED]: "calc(env(viewport-segment-right 0 0) - 54px) minmax(0, 1fr)",
    },
    gridTemplateRows: { default: "auto 1fr", [PHONE]: "auto" },
    marginInline: "auto",
    maxWidth: { default: 1440, [SPANNED]: "none" },
    paddingBottom: 120,
    paddingInline: { default: 64, [TABLET]: 32, [PHONE]: 16, [SPANNED]: 36 },
    paddingTop: { default: 36, [PHONE]: 20 },
    rowGap: { default: 0, [PHONE]: 20 },
  },
  head: { gridArea: "head", minWidth: 0 },
  main: { gridArea: "body", minWidth: 0 },
  title: { color: color.text, fontSize: { default: 26, [PHONE]: 21 }, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1.25, marginBlock: 0, marginBottom: 10 },
  meta: { alignItems: "center", color: color.muted, display: "flex", flexWrap: "wrap", fontSize: 13, gap: 6, marginBottom: 20 },
  ref: { color: color.muted, fontFamily: font.mono, fontSize: 12.5 },
  description: { marginBottom: 32 },
  sectionTitle: { color: color.muted, fontSize: 14, fontWeight: 500, marginBlock: 0, marginBottom: 14 },
  events: { display: "flex", flexDirection: "column", gap: 4 },
  event: { alignItems: "flex-start", color: color.muted, display: "flex", fontSize: 13, gap: 12, lineHeight: 1.45, paddingBlock: 6, paddingInline: 6 },
  clickable: { borderRadius: 6, cursor: "pointer", backgroundColor: { default: "transparent", ":hover": color.hover } },
  sha: { color: color.muted, fontFamily: font.mono, fontSize: 12 },
  mutedIcon: { color: color.muted, marginTop: 1 },
  addIcon: { color: color.add, marginTop: 1 },
  mergedIcon: { color: color.merged, marginTop: 1 },
  faint: { color: color.faint, fontSize: 13 },
  muted: { color: color.muted, fontSize: 13 },
  strong: { color: color.text, fontSize: 13, fontWeight: 600 },
  grow: { flexGrow: 1 },
  iconLink: { alignItems: "center", color: { default: color.muted, ":hover": color.text }, display: "inline-flex", padding: 6 },
  reviewCard: {
    backgroundColor: color.card,
    borderColor: color.border,
    borderRadius: 12,
    borderStyle: "solid",
    borderWidth: 1,
    marginBlock: 8,
    marginInline: -14,
    overflow: "clip",
  },
  reviewHead: { alignItems: "center", cursor: "pointer", display: "flex", gap: 8, paddingBlock: 12, paddingInline: 14 },
  reviewBody: { paddingBottom: 6, paddingInline: { default: 42, [PHONE]: 14 } },
  threads: { display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8, paddingInline: 6 },
  thread: {
    backgroundColor: color.raised,
    borderColor: color.border,
    borderRadius: 10,
    borderStyle: "solid",
    borderWidth: 1,
    overflow: "clip",
  },
  threadHead: { alignItems: "center", display: "flex", flexWrap: { default: "nowrap", [PHONE]: "wrap" }, gap: 6, paddingBlock: 6, paddingLeft: 12, paddingRight: 6 },
  clip: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  nowrap: { whiteSpace: "nowrap" },
  snippet: { borderRadius: 6, marginBottom: 6, marginInline: 12, overflow: "clip" },
  ghComment: { paddingBlock: 8, paddingInline: 12 },
  row: { alignItems: "center", display: "flex", gap: 8, marginBottom: 4 },
  indent: { paddingLeft: 28 },
  replyBox: {
    alignItems: "center",
    borderTopColor: color.border,
    borderTopStyle: "solid",
    borderTopWidth: 1,
    display: "flex",
    gap: 8,
    paddingBlock: 8,
    paddingInline: 12,
  },
  input: {
    backgroundColor: "transparent",
    borderWidth: 0,
    color: color.text,
    flexGrow: 1,
    fontFamily: font.sans,
    fontSize: 14,
    outline: "none",
    "::placeholder": { color: color.faint },
  },
  sidebar: {
    alignSelf: "start",
    borderBottomColor: color.border,
    borderBottomStyle: "solid",
    borderBottomWidth: { default: 0, [PHONE]: 1 },
    display: "flex",
    flexDirection: "column",
    gap: { default: 28, [PHONE]: 18 },
    gridArea: "side",
    minWidth: 0,
    paddingBottom: { default: 0, [PHONE]: 20 },
    position: { default: "sticky", [PHONE]: "static" },
    top: 36,
  },
  sideGroup: { display: "flex", flexDirection: "column", gap: 8 },
  sideTitle: { alignItems: "center", color: color.muted, display: "flex", fontSize: 13.5, justifyContent: "space-between", marginBottom: 4 },
  sideValue: { alignItems: "center", color: color.text, display: "flex", fontSize: 13.5, fontWeight: 500, gap: 10 },
  sideMuted: { color: color.muted, fontWeight: 400 },
  sideButton: { backgroundColor: "transparent", borderWidth: 0, cursor: "pointer", fontFamily: font.sans, padding: 0, textAlign: "left" },
  link: { textDecoration: "none" },
  checkRow: { alignItems: "center", color: color.muted, display: "flex", fontSize: 12.5, gap: 8, paddingLeft: 4 },
  groupRow: {
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderRadius: 6,
    borderWidth: 0,
    cursor: "pointer",
    display: "flex",
    fontFamily: font.sans,
    gap: 8,
    marginInline: -6,
    paddingBlock: 5,
    paddingInline: 6,
    textAlign: "left",
    width: "calc(100% + 12px)",
  },
  groupTitle: { color: color.text, fontSize: 13, fontWeight: 500, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  rotated: { transform: "rotate(90deg)" },
  add: { color: color.add, fontFamily: font.mono, fontSize: 12 },
  del: { color: color.del, fontFamily: font.mono, fontSize: 12 },
  fileRow: {
    alignItems: "center",
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderRadius: 6,
    borderWidth: 0,
    cursor: "pointer",
    display: "flex",
    fontFamily: font.sans,
    gap: 6,
    marginInline: -6,
    paddingBlock: 4,
    paddingLeft: 18,
    paddingRight: 6,
    textAlign: "left",
    width: "calc(100% + 12px)",
  },
  fileName: { color: color.muted, fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
});
