// Transport to prologue-server (/api/invoke, /api/events) and the guided review proxy
// (/api/github). The page boots from the JSON the server inlines into index.html, so the
// first paint needs no request.

import type { Comment, DiffMode, DiffSummary, FileDiff, Guide, ReviewedFile } from "../types";

export async function invoke<T>(command: string, args: object = {}): Promise<T> {
  const response = await fetch(`/api/invoke/${command}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body === "string" ? body : `${command} failed (HTTP ${response.status})`);
  return body as T;
}

export interface LoadedReview {
  summary: DiffSummary;
  review: { id: number; status: string } | null;
  branchMerged: boolean;
  comments: Comment[];
  reviewedFiles: ReviewedFile[];
  guide: Guide | null;
  guideCli: { available: boolean };
  fileDiffs: FileDiff[];
}

export interface Coords {
  repoPath: string;
  head: string;
  base: string;
  mode: DiffMode;
}

export interface Boot {
  coords: Coords;
  data: LoadedReview;
  ampWebhook: boolean;
  me: { id: string; displayName: string; isOwner: boolean } | null;
}

interface Start {
  repo: { path: string };
  branchList: { branches: string[]; current: string; defaultBase: string; uncommitted: boolean };
  activeReview: { baseRef: string } | null;
}

/** The review the page opens: inlined by the server when it can, else fetched like boot_state. */
export async function boot(): Promise<Boot> {
  const inline = document.getElementById("prologue-boot")?.textContent;
  const parsed = inline ? JSON.parse(inline) : null;
  const config = parsed?.config ?? (await (await fetch("/api/config")).json());
  const me = parsed ? parsed.me : await (await fetch("/api/me")).json();
  const review = parsed?.review;
  if (review?.data) {
    return {
      coords: { repoPath: review.repoPath, head: review.branch, base: review.base, mode: review.mode },
      data: review.data,
      ampWebhook: config.ampWebhook,
      me,
    };
  }
  const start: Start = config.start;
  const stored = start.activeReview?.baseRef;
  const base = stored && start.branchList.branches.includes(stored) ? stored : start.branchList.defaultBase;
  const coords: Coords = {
    repoPath: start.repo.path,
    head: start.branchList.current,
    base,
    mode: start.branchList.uncommitted ? "all" : "committed",
  };
  const data = await invoke<LoadedReview>("load_review", {
    repoPath: coords.repoPath,
    branch: coords.head,
    base: coords.base,
    mode: coords.mode,
    ignoreWhitespace: false,
  });
  return { coords, data, ampWebhook: config.ampWebhook, me };
}

/** Server events; every one means "refetch". Reconnects on silence, as the old UI does. */
export function subscribe(handlers: Record<string, (data: unknown) => void>): () => void {
  let source: EventSource | undefined;
  let watchdog = 0;
  let closed = false;
  let connectedBefore = false;
  const connect = () => {
    if (closed) return;
    source = new EventSource("/api/events");
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = window.setTimeout(() => {
        source?.close();
        connect();
      }, 35_000);
    };
    alive();
    source.addEventListener("ping", alive);
    source.addEventListener("hello", () => {
      alive();
      // A reconnect may have missed events: refetch everything.
      if (connectedBefore) for (const handler of Object.values(handlers)) handler(null);
      connectedBefore = true;
    });
    for (const [name, handler] of Object.entries(handlers)) {
      source.addEventListener(name, (e) => {
        alive();
        handler(JSON.parse((e as MessageEvent).data));
      });
    }
    source.onerror = () => {
      if (source?.readyState === EventSource.CLOSED) setTimeout(connect, 2000);
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(watchdog);
    source?.close();
  };
}

// ── GitHub, through the proxy ──

export interface Actor {
  login: string;
  avatarUrl: string | null;
}

export interface GhThread {
  id: string;
  path: string;
  line: number | null;
  resolved: boolean;
  outdated: boolean;
  side: "LEFT" | "RIGHT";
  canResolve: boolean;
  canReply: boolean;
  reviewId: string | null;
  diffHunk: string;
  comments: { id: string; url: string; body: string; createdAt: string; author: Actor }[];
}

export type TimelineItem =
  | { kind: "comment"; id: string; url: string; body: string; at: string; author: Actor }
  | {
      kind: "review";
      id: string;
      url: string;
      body: string;
      state: string;
      at: string;
      author: Actor;
      commitsAgo: number | null;
      threadIds: string[];
    }
  | { kind: string; at: string; author: Actor };

export interface PullRequest {
  repo: string;
  repoUrl: string;
  mergeMethods: { squash: boolean; merge: boolean; rebase: boolean };
  id: string;
  number: number;
  title: string;
  body: string;
  url: string;
  state: "OPEN" | "DRAFT" | "MERGED" | "CLOSED";
  createdAt: string;
  mergedAt: string | null;
  author: Actor;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  mergeStateStatus: string;
  reviewDecision: string | null;
  behindBy: number | null;
  closingIssues: { number: number; title: string; url: string; state: string }[];
  reviewers: (Actor & { state: string })[];
  checks: { state: string | null; total: number; items: { name: string; state: string; url: string | null }[] };
  commitCount: number;
  commits: { oid: string; shortOid: string; headline: string; date: string; authors: string[]; avatarUrl: string | null; committer: string | null }[];
  timeline: TimelineItem[];
  threads: GhThread[];
}

async function ghCall<T>(action: string, body?: object): Promise<T> {
  const response = await fetch(`/api/github/${action}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof result === "string" ? result : `GitHub ${action} failed (HTTP ${response.status})`);
  return result as T;
}

/** The plugin's Prologue release pin against the newest upstream release. */
export interface Upstream {
  pinned?: string;
  latest?: string;
  /** The thread updating the guided review UI to `latest`, once one was started. */
  updateThread?: string;
}

export const upstream = {
  /** Empty when the proxy or plugin doesn't track releases. */
  status: () =>
    fetch("/api/upstream")
      .then((r) => (r.ok ? (r.json() as Promise<Upstream>) : {}))
      .catch(() => ({}) as Upstream),
  requestUpdate: async () => {
    const response = await fetch("/api/upstream", { method: "POST" });
    if (!response.ok) throw new Error(String(await response.json().catch(() => `HTTP ${response.status}`)));
  },
};

export const github = {
  /** null when the review isn't a pull request; undefined when the proxy isn't there. */
  pr: () =>
    ghCall<PullRequest | null>("pr").catch((error: Error) => {
      if (/HTTP 404|HTTP 405/.test(error.message)) return undefined;
      throw error;
    }),
  reply: (threadId: string, body: string) => ghCall("reply", { threadId, body }),
  resolve: (threadId: string, resolved: boolean) => ghCall(resolved ? "resolve" : "unresolve", { threadId }),
  merge: (prId: string, method: string, headRefOid: string) => ghCall("merge", { prId, method, headRefOid }),
};
