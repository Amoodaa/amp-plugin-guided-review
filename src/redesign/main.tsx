import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/400.css";
import "./base.css";
import * as stylex from "@stylexjs/stylex";
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { WorkerPoolContextProvider } from "@pierre/diffs/react";
import DiffsWorker from "@pierre/diffs/worker/worker.js?worker";
import type { Comment, CommentState, FileDiff, Guide, NewCommentInput, ReviewedFile } from "../types";
import { boot, github, invoke, subscribe, upstream, type Boot, type PullRequest, type Upstream } from "./api";
import { Overview, groupFiles } from "./overview";
import { Review, type ReviewCtx } from "./review";
import { DiffTab, GuideTab, scrollToFile } from "./tabs";
import { Button, Icon, Spinner, formatCount, useDismiss } from "./ui";
import { color, font } from "./tokens.stylex.ts";

type Tab = "overview" | "guide" | "diff";

interface AmpSendRecord {
  commentIds: number[];
  state: "sending" | "sent" | "failed";
}

function App({ initial }: { initial: Boot }) {
  const { coords, ampWebhook, me } = initial;
  const [data, setData] = useState(initial.data);
  const [comments, setComments] = useState<Comment[]>(initial.data.comments);
  const [reviewed, setReviewedFiles] = useState<ReviewedFile[]>(initial.data.reviewedFiles);
  const [guide, setGuide] = useState<Guide | null>(initial.data.guide);
  // The last GitHub payload paints the page at once; the live fetch below replaces it.
  const prCacheKey = `guided-review:pr:${coords.repoPath}:${coords.head}`;
  const [pr, setPr] = useState<PullRequest | null | undefined>(() => {
    try {
      return JSON.parse(localStorage.getItem(prCacheKey) ?? "null") ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(location.search).get("tab") as Tab) || "overview");
  const [toast, setToast] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [sends, setSends] = useState<AmpSendRecord[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [release, setRelease] = useState<Upstream>({});
  const [requesting, setRequesting] = useState(false);
  const scroller = useRef<HTMLElement>(null);
  const reviewId = data.review?.id ?? null;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((t) => (t === message ? null : t)), 3200);
  }, []);

  // ── Data: one load at boot, then refetch only what an event says changed ──
  const diffs = useRef(new Map<string, Promise<FileDiff>>());
  useEffect(() => {
    for (const d of initial.data.fileDiffs) diffs.current.set(d.path, Promise.resolve(d));
  }, [initial.data.fileDiffs]);

  const refreshComments = useCallback(() => {
    if (reviewId === null) return;
    void invoke<Comment[]>("list_comments", { reviewId }).then(setComments);
    if (ampWebhook) void invoke<AmpSendRecord[]>("amp_sends", { reviewId }).then(setSends).catch(() => {});
  }, [reviewId, ampWebhook]);

  const reload = useCallback(async () => {
    const next = await invoke<Boot["data"]>("load_review", { ...coords, branch: coords.head, ignoreWhitespace: false });
    diffs.current.clear();
    for (const d of next.fileDiffs) diffs.current.set(d.path, Promise.resolve(d));
    setData(next);
    setComments(next.comments);
    setReviewedFiles(next.reviewedFiles);
    setGuide(next.guide);
  }, [coords]);

  useEffect(() => {
    refreshComments();
    void invoke("start_watching", { repoPath: coords.repoPath }).catch(() => {});
    return subscribe({ "comments-changed": refreshComments, "repo-changed": () => void reload() });
  }, [coords.repoPath, refreshComments, reload]);

  useEffect(() => {
    github.pr().then(
      (p) => {
        setPr(p ?? null);
        if (!p && !new URLSearchParams(location.search).get("tab")) setTab("guide");
      },
      (e: Error) => {
        setPr((cached) => cached ?? null);
        showToast(`GitHub: ${e.message}`);
      },
    );
  }, [showToast]);

  // A newer Prologue than this UI was built for: offer a thread that updates it, and after one
  // starts, poll until the plugin records it so the banner links to it.
  useEffect(() => {
    let stop = false;
    const check = () => void upstream.status().then((u) => !stop && setRelease(u));
    check();
    const timer = window.setInterval(check, requesting ? 4000 : 5 * 60_000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [requesting]);
  useEffect(() => {
    if (release.updateThread) setRequesting(false);
  }, [release.updateThread]);
  const requestUpdate = async () => {
    setRequesting(true);
    try {
      await upstream.requestUpdate();
    } catch (e) {
      setRequesting(false);
      showToast((e as Error).message);
    }
  };

  useEffect(() => {
    if (pr) localStorage.setItem(prCacheKey, JSON.stringify(pr));
    else if (pr === null) localStorage.removeItem(prCacheKey);
  }, [pr, prCacheKey]);

  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set("tab", tab);
    history.replaceState(null, "", url);
    scroller.current?.scrollTo({ top: 0 });
  }, [tab]);

  // 1, 2, 3 switch tabs, as in Linear.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA/.test(target.tagName) || target.isContentEditable) return;
      const next = ({ "1": "overview", "2": "guide", "3": "diff" } as const)[e.key as "1"];
      if (next && (next !== "overview" || pr)) setTab(next);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pr]);

  const files = data.summary.files;
  const groups = useMemo(() => groupFiles(files, guide), [files, guide]);
  const reviewedSet = useMemo(() => new Map(reviewed.map((r) => [r.filePath, r.fingerprint])), [reviewed]);

  const ctx: ReviewCtx = useMemo(
    () => ({
      coords,
      reviewId,
      diffStyle: "unified",
      comments,
      me,
      getDiff(path) {
        let p = diffs.current.get(path);
        if (!p) {
          p = invoke<FileDiff>("get_file_diff", { ...coords, ignoreWhitespace: false, path });
          p.catch(() => diffs.current.delete(path));
          diffs.current.set(path, p);
        }
        return p;
      },
      isReviewed: (f) => reviewedSet.get(f.path) === f.fingerprint,
      setReviewed(list, on) {
        if (reviewId === null) return;
        const previous = reviewed;
        // Shown at once; the server catches up, and a failure puts it back.
        const paths = new Set(list.map((f) => f.path));
        const kept = reviewed.filter((r) => !paths.has(r.filePath));
        const now = new Date().toISOString();
        setReviewedFiles(on ? [...kept, ...list.map((f) => ({ filePath: f.path, fingerprint: f.fingerprint, reviewedAt: now }))] : kept);
        Promise.all(
          list.map((f) =>
            on
              ? invoke("mark_file_reviewed", { reviewId, filePath: f.path, fingerprint: f.fingerprint })
              : invoke("unmark_file_reviewed", { reviewId, filePath: f.path }),
          ),
        ).catch((e: Error) => {
          setReviewedFiles(previous);
          showToast(e.message);
        });
      },
      async createComment(input: NewCommentInput) {
        if (reviewId === null) throw new Error("No active review");
        const comment = await invoke<Comment>("create_comment", { ...coords, comment: { reviewId, ...input } });
        setComments((prev) => (prev.some((c) => c.id === comment.id) ? prev : [...prev, comment]));
      },
      async setCommentState(id: number, state: CommentState) {
        setComments((prev) => prev.map((c) => (c.id === id ? { ...c, state } : c)));
        try {
          await invoke("update_comment_state", { commentId: id, state });
        } catch (e) {
          refreshComments();
          showToast((e as Error).message);
        }
      },
      githubUrl: (path) => (pr ? `${pr.repoUrl}/blob/${pr.headRefOid}/${path}` : null),
      toast: showToast,
    }),
    [coords, reviewId, comments, me, reviewedSet, reviewed, pr, refreshComments, showToast],
  );

  // ── Send to Amp: open comment threads not already sent or in flight ──
  const pending = useMemo(() => {
    const sent = new Set(sends.filter((s) => s.state !== "failed").flatMap((s) => s.commentIds));
    return comments.filter((c) => c.parentId === null && c.state === "open" && !sent.has(c.id)).length;
  }, [comments, sends]);
  const sendToAmp = async () => {
    if (reviewId === null) return;
    try {
      const result = await invoke<{ count: number }>("send_to_amp", { repoPath: coords.repoPath, base: coords.base, reviewId });
      showToast(`Sent ${result.count} comment${result.count === 1 ? "" : "s"} to Amp`);
      refreshComments();
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const generateGuide = async () => {
    if (reviewId === null) return;
    setGenerating(true);
    try {
      setGuide(await invoke<Guide>("generate_guide", { ...coords, reviewId }));
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const openFile = (path: string) => {
    setTab("diff");
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToFile("diff", path)));
  };

  const title = pr?.title ?? coords.head;
  const issue = pr?.closingIssues[0];
  const tabs: Tab[] = pr ? ["overview", "guide", "diff"] : ["guide", "diff"];

  return (
    <Review.Provider value={ctx}>
      <div {...stylex.props(s.app)}>
        <header {...stylex.props(s.topbar)}>
          {issue ? (
            <a href={issue.url} target="_blank" rel="noreferrer" {...stylex.props(s.crumb, s.link)}>
              #{issue.number}
            </a>
          ) : (
            <span {...stylex.props(s.crumb)}>{pr ? "No issue" : coords.base}</span>
          )}
          <Icon name="chevronRight" size={12} style={[s.faintIcon, s.wideOnly]} />
          <Icon name={pr?.state === "MERGED" ? "merged" : "pr"} size={15} style={pr?.state === "MERGED" ? s.mergedIcon : s.addIcon} />
          <span {...stylex.props(s.crumbTitle)}>{title}</span>
          <span {...stylex.props(s.add)}>+{formatCount(pr?.additions ?? data.summary.totalAdditions)}</span>
          {(pr?.deletions ?? data.summary.totalDeletions) > 0 && (
            <span {...stylex.props(s.del)}>−{formatCount(pr?.deletions ?? data.summary.totalDeletions)}</span>
          )}
          <span {...stylex.props(s.grow)} />
          {pr && (
            <a href={pr.url} target="_blank" rel="noreferrer" {...stylex.props(s.repoRef)}>
              <Icon name="pr" size={14} />
              {pr.repo.split("/")[1]}#{pr.number}
            </a>
          )}
          {pr && (
            <Button
              icon="link"
              title="Copy pull request link"
              onClick={() => {
                void navigator.clipboard?.writeText(pr.url);
                showToast("Link copied");
              }}
            />
          )}
        </header>
        {release.latest && release.pinned && release.latest !== release.pinned && (
          <div role="status" {...stylex.props(s.banner)}>
            <Icon name="sparkle" size={14} style={s.bannerIcon} />
            <span {...stylex.props(s.bannerText)}>
              Prologue {release.latest} is out. This review UI is built for {release.pinned}, so it keeps running {release.pinned} until
              it’s updated.
            </span>
            {release.updateThread ? (
              <a href={`https://ampcode.com/threads/${release.updateThread}`} target="_blank" rel="noreferrer" {...stylex.props(s.bannerLink)}>
                Update in progress
              </a>
            ) : (
              <Button variant="subtle" disabled={requesting || !ampWebhook} onClick={() => void requestUpdate()}>
                {requesting ? <Spinner size={12} /> : null}
                {requesting ? "Starting…" : "Update in a new thread"}
              </Button>
            )}
          </div>
        )}
        <div {...stylex.props(s.tabbar)}>
          {tabs.map((t, i) => (
            <button key={t} role="tab" aria-selected={tab === t} title={`${i + 1}`} {...stylex.props(s.tab, tab === t && s.tabOn)} onClick={() => setTab(t)}>
              {t[0]!.toUpperCase() + t.slice(1)}
            </button>
          ))}
          <span {...stylex.props(s.grow)} />
          {pr && pr.state !== "MERGED" && pr.state !== "CLOSED" && (
            <Button variant="primary" icon="merged" title="Squash & merge" onClick={() => setMergeOpen(true)}>
              <span {...stylex.props(s.wideOnly)}>Squash & merge</span>
            </Button>
          )}
          <Button
            icon="send"
            variant={pending ? "subtle" : "ghost"}
            disabled={!ampWebhook || !pending}
            title={ampWebhook ? (pending ? `Send ${pending} comment${pending === 1 ? "" : "s"} to Amp` : "No comments to send") : "Send to Amp needs the guided-review plugin"}
            onClick={() => void sendToAmp()}
          >
            {pending > 0 ? String(pending) : undefined}
          </Button>
        </div>
        <main ref={scroller} {...stylex.props(s.scroller)}>
          {tab === "overview" && pr && <Overview pr={pr} setPr={setPr} groups={groups} openFile={openFile} />}
          {tab === "overview" && pr === undefined && (
            <div {...stylex.props(s.loading)}>
              <Spinner /> Loading the pull request…
            </div>
          )}
          {tab === "guide" && (
            <GuideTab
              pr={pr}
              title={title}
              guide={guide}
              groups={groups}
              scroller={scroller}
              generating={generating}
              available={data.guideCli.available}
              onGenerate={() => void generateGuide()}
            />
          )}
          {tab === "diff" && <DiffTab files={files} />}
        </main>
        {mergeOpen && pr && (
          <MergeDialog
            pr={pr}
            onClose={() => setMergeOpen(false)}
            onMerged={async () => {
              setMergeOpen(false);
              showToast(`Merged #${pr.number}`);
              setPr((await github.pr()) ?? pr);
            }}
            onError={showToast}
          />
        )}
        {toast && (
          <div role="status" {...stylex.props(s.toast)}>
            {toast}
          </div>
        )}
      </div>
    </Review.Provider>
  );
}

function MergeDialog({
  pr,
  onClose,
  onMerged,
  onError,
}: {
  pr: PullRequest;
  onClose: () => void;
  onMerged: () => void;
  onError: (message: string) => void;
}) {
  const methods = (["SQUASH", "MERGE", "REBASE"] as const).filter((m) => pr.mergeMethods[m.toLowerCase() as "squash"]);
  const [method, setMethod] = useState<(typeof methods)[number]>(methods[0] ?? "SQUASH");
  const [busy, setBusy] = useState(false);
  const ref = useDismiss(true, onClose);
  const blocked =
    pr.state === "DRAFT"
      ? "This pull request is still a draft."
      : pr.mergeable === "CONFLICTING"
        ? "This branch has conflicts with the base branch."
        : null;
  const merge = async () => {
    setBusy(true);
    try {
      await github.merge(pr.id, method, pr.headRefOid);
      onMerged();
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
  };
  const label = { SQUASH: "Squash & merge", MERGE: "Create a merge commit", REBASE: "Rebase & merge" };
  return (
    <div {...stylex.props(s.overlay)}>
      <div ref={ref} role="dialog" aria-label="Merge pull request" {...stylex.props(s.dialog)}>
        <div {...stylex.props(s.dialogTitle)}>Merge #{pr.number} into {pr.baseRefName}?</div>
        <div {...stylex.props(s.dialogText)}>
          {pr.title}
          <br />
          {pr.commitCount} commit{pr.commitCount === 1 ? "" : "s"} from <code {...stylex.props(s.code)}>{pr.headRefName}</code>, head{" "}
          <code {...stylex.props(s.code)}>{pr.headRefOid.slice(0, 7)}</code>. The merge is refused if the branch moves first.
        </div>
        <div {...stylex.props(s.methods)}>
          {methods.map((m) => (
            <button key={m} {...stylex.props(s.method, m === method && s.methodOn)} onClick={() => setMethod(m)}>
              {label[m]}
            </button>
          ))}
        </div>
        {blocked && <div {...stylex.props(s.blocked)}>{blocked}</div>}
        <div {...stylex.props(s.dialogActions)}>
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !!blocked} onClick={() => void merge()}>
            {busy ? <Spinner size={12} /> : null}
            {label[method]}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Phones, a folded Fold and one Surface Duo screen. */
const PHONE = "@media (max-width: 760px)";

const s = stylex.create({
  app: {
    backgroundColor: color.bg,
    color: color.text,
    display: "flex",
    flexDirection: "column",
    fontFamily: font.sans,
    height: stylex.firstThatWorks("100dvh", "100vh"),
    WebkitFontSmoothing: "antialiased",
  },
  topbar: {
    alignItems: "center",
    borderBottomColor: color.border,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
    display: "flex",
    flexShrink: 0,
    fontSize: 13,
    gap: 8,
    height: 44,
    paddingLeft: { default: 20, [PHONE]: 12 },
    paddingRight: { default: 12, [PHONE]: 6 },
  },
  crumb: { color: color.muted, display: { default: "inline", [PHONE]: "none" }, flexShrink: 0, whiteSpace: "nowrap" },
  wideOnly: { display: { default: null, [PHONE]: "none" } },
  link: { textDecoration: "none" },
  crumbTitle: { color: color.text, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  faintIcon: { color: color.faint },
  addIcon: { color: color.add },
  mergedIcon: { color: color.merged },
  add: { color: color.add, fontWeight: 500 },
  del: { color: color.del, fontWeight: 500 },
  grow: { flexGrow: 1 },
  repoRef: {
    alignItems: "center",
    color: { default: color.muted, ":hover": color.text },
    display: { default: "inline-flex", [PHONE]: "none" },
    fontFamily: font.mono,
    fontSize: 12.5,
    gap: 6,
    marginRight: 6,
    whiteSpace: "nowrap",
    textDecoration: "none",
  },
  banner: {
    alignItems: "center",
    backgroundColor: color.raised,
    borderBottomColor: color.border,
    borderBottomStyle: "solid",
    borderBottomWidth: 1,
    color: color.muted,
    display: "flex",
    flexShrink: 0,
    flexWrap: { default: "nowrap", [PHONE]: "wrap" },
    fontSize: 13,
    gap: 10,
    paddingBlock: 7,
    paddingInline: { default: 20, [PHONE]: 12 },
  },
  bannerIcon: { color: color.accent, flexShrink: 0 },
  bannerText: { flexGrow: 1, minWidth: 0 },
  bannerLink: { color: color.accentText, fontWeight: 500, textDecoration: "none", whiteSpace: "nowrap" },
  tabbar: { alignItems: "center", display: "flex", flexShrink: 0, gap: 6, paddingBlock: 10, paddingInline: { default: 16, [PHONE]: 10 } },
  tab: {
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderColor: color.border,
    borderRadius: 999,
    borderStyle: "solid",
    borderWidth: 1,
    color: { default: color.muted, ":hover": color.text },
    cursor: "pointer",
    fontFamily: font.sans,
    fontSize: 13,
    fontWeight: 500,
    height: 30,
    paddingInline: { default: 12, [PHONE]: 10 },
    transitionDuration: "100ms",
    transitionProperty: "background-color, color",
  },
  tabOn: { backgroundColor: { default: color.active, ":hover": color.active }, borderColor: color.active, color: color.text },
  scroller: { flexGrow: 1, overflowY: "auto", position: "relative" },
  loading: { alignItems: "center", color: color.muted, display: "flex", fontSize: 13, gap: 10, padding: 40 },
  toast: {
    backgroundColor: color.raised,
    borderColor: color.borderStrong,
    borderRadius: 8,
    borderStyle: "solid",
    borderWidth: 1,
    bottom: 20,
    boxShadow: `0 10px 30px ${color.shadow}`,
    color: color.text,
    fontSize: 13,
    left: "50%",
    paddingBlock: 9,
    paddingInline: 14,
    position: "fixed",
    transform: "translateX(-50%)",
    zIndex: 50,
  },
  overlay: {
    alignItems: "flex-start",
    backgroundColor: color.overlay,
    display: "flex",
    inset: 0,
    justifyContent: "center",
    paddingTop: { default: "18vh", [PHONE]: "8vh" },
    position: "fixed",
    zIndex: 40,
  },
  dialog: {
    backgroundColor: color.raised,
    borderColor: color.borderStrong,
    borderRadius: 12,
    borderStyle: "solid",
    borderWidth: 1,
    boxShadow: `0 20px 60px ${color.shadow}`,
    boxSizing: "border-box",
    padding: 20,
    width: "min(480px, calc(100vw - 24px))",
  },
  dialogTitle: { fontSize: 15, fontWeight: 600, marginBottom: 8 },
  dialogText: { color: color.muted, fontSize: 13, lineHeight: 1.55, marginBottom: 16 },
  code: { fontFamily: font.mono, fontSize: 12 },
  methods: { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 16 },
  method: {
    backgroundColor: { default: "transparent", ":hover": color.hover },
    borderColor: color.border,
    borderRadius: 7,
    borderStyle: "solid",
    borderWidth: 1,
    color: color.muted,
    cursor: "pointer",
    fontFamily: font.sans,
    fontSize: 12.5,
    paddingBlock: 5,
    paddingInline: 10,
  },
  methodOn: { borderColor: color.accent, color: color.text },
  blocked: { color: color.warn, fontSize: 13, marginBottom: 12 },
  dialogActions: { display: "flex", gap: 8, justifyContent: "flex-end" },
});

const root = createRoot(document.getElementById("root")!);
boot().then(
  (initial) =>
    root.render(
      <StrictMode>
        <WorkerPoolContextProvider poolOptions={{ workerFactory: () => new DiffsWorker() }} highlighterOptions={{ theme: { dark: "pierre-dark", light: "pierre-light" } }}>
          <App initial={initial} />
        </WorkerPoolContextProvider>
      </StrictMode>,
    ),
  (error) => root.render(<pre style={{ color: "#eb5757", padding: 24 }}>{String(error)}</pre>),
);
