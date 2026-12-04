#!/usr/bin/env node
// Guided review web server: runs an unchanged prologue-server on an internal loopback port and
// sits in front of it on $PORT. It answers /api/github/* itself with the orb's `gh` login, so the
// page can show and act on the pull request, and passes every other request (including the
// /api/events stream and the portal's identity headers) through untouched.
//
// Environment:
//   PORT                     Port to listen on (set by the orb service supervisor).
//   GR_PROLOGUE_SERVER       Path to the prologue-server binary.
//   GR_DIST                  The web UI build (this file's sibling dist/ by default).
//   GR_GH_REPO, GR_PR        owner/name and number of the pull request under review. GR_PR alone
//                            looks the PR up in the checkout's GitHub repository; with neither,
//                            the PR for the checkout's current branch is used, if there is one.
//   PROLOGUE_REPO            The checkout under review (also read by prologue-server).
//   PROLOGUE_OWNER_ID        The thread owner's Amp user id (also read by prologue-server).
//   GR_GITHUB_DRY_RUN=1      Log GitHub writes (reply, resolve, merge) instead of sending them.
//   GR_UPSTREAM_FILE         JSON the guided-review plugin keeps current: { pinned, latest,
//                            updateThread }, the Prologue release this UI was built for, the newest
//                            one upstream, and the thread updating to it. Read by /api/upstream.
//   Every other variable, such as PROLOGUE_AMP_WEBHOOK_URL, passes to prologue-server.

import { execFile, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 8080)
const SERVER = process.env.GR_PROLOGUE_SERVER
const DIST = process.env.GR_DIST || join(here, 'dist')
const REPO_DIR = process.env.PROLOGUE_REPO || process.cwd()
const OWNER_ID = process.env.PROLOGUE_OWNER_ID || ''
const QUERY = readFileSync(join(here, 'pr-query.graphql'), 'utf8')

if (!SERVER) {
	console.error('GR_PROLOGUE_SERVER is not set')
	process.exit(2)
}

const log = (message) => console.log(`${new Date().toISOString()} ${message}`)

// ── prologue-server on an internal port ──

function freePort() {
	return new Promise((resolve, reject) => {
		const probe = net.createServer().listen(0, '127.0.0.1', () => {
			const { port } = probe.address()
			probe.close(() => resolve(port))
		})
		probe.on('error', reject)
	})
}

const innerPort = await freePort()
const child = spawn(SERVER, ['--host', '127.0.0.1', '--dist', DIST], {
	env: { ...process.env, PORT: String(innerPort) },
	stdio: 'inherit',
})
child.on('exit', (code, signal) => {
	log(`prologue-server exited (${signal ?? code})`)
	process.exit(code ?? 1)
})
for (const signal of ['SIGTERM', 'SIGINT']) {
	process.on(signal, () => {
		child.kill(signal)
		process.exit(0)
	})
}

// ── GitHub through gh ──

function gh(args, input) {
	return new Promise((resolve, reject) => {
		const proc = execFile('gh', args, { cwd: REPO_DIR, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (error, stdout, stderr) => {
			if (error) reject(new Error((stderr || error.message).trim()))
			else resolve(stdout)
		})
		if (input !== undefined) proc.stdin.end(input)
	})
}

async function graphql(query, variables) {
	const args = ['api', 'graphql', '-f', `query=${query}`]
	for (const [key, value] of Object.entries(variables)) args.push(typeof value === 'number' ? '-F' : '-f', `${key}=${value}`)
	const result = JSON.parse(await gh(args))
	if (result.errors?.length) throw new Error(result.errors.map((e) => e.message).join('; '))
	return result.data
}

/** owner/name and number of the PR under review, or null when the checkout has none. */
let target
async function prTarget() {
	if (target !== undefined) return target
	if (process.env.GR_GH_REPO && process.env.GR_PR) {
		const [owner, name] = process.env.GR_GH_REPO.split('/')
		target = { owner, name, number: Number(process.env.GR_PR) }
		return target
	}
	try {
		const view = JSON.parse(await gh(['pr', 'view', ...(process.env.GR_PR ? [process.env.GR_PR] : []), '--json', 'number,url']))
		const [, owner, name] = new URL(view.url).pathname.split('/')
		target = { owner, name, number: view.number }
	} catch {
		target = null
	}
	return target
}

const actor = (a) => (a ? { login: a.login ?? a.name, avatarUrl: a.avatarUrl ?? null } : { login: 'ghost', avatarUrl: null })

/** The PR in the shape the page renders: GitHub's data, flattened and ordered. */
function normalize(repo) {
	const pr = repo.pullRequest
	const commits = pr.commits.nodes.map((n) => ({
		oid: n.commit.oid,
		shortOid: n.commit.abbreviatedOid,
		headline: n.commit.messageHeadline,
		date: n.commit.committedDate,
		authors: n.commit.authors.nodes.map((a) => a.user?.login ?? a.name),
		avatarUrl: n.commit.authors.nodes[0]?.user?.avatarUrl ?? null,
		committer: n.commit.committer?.user?.login ?? n.commit.committer?.name ?? null,
	}))
	const rollup = pr.commits.nodes.at(-1)?.commit.statusCheckRollup
	const checks = (rollup?.contexts.nodes ?? []).map((c) =>
		c.__typename === 'CheckRun'
			? { name: c.name, state: c.status === 'COMPLETED' ? c.conclusion : c.status, url: c.detailsUrl }
			: { name: c.context, state: c.state, url: c.targetUrl },
	)
	const threads = pr.reviewThreads.nodes.map((t) => ({
		id: t.id,
		path: t.path,
		line: t.line ?? t.originalLine,
		resolved: t.isResolved,
		outdated: t.isOutdated,
		side: t.diffSide,
		canResolve: t.viewerCanResolve || t.viewerCanUnresolve,
		canReply: t.viewerCanReply,
		reviewId: t.comments.nodes[0]?.pullRequestReview?.id ?? null,
		diffHunk: t.comments.nodes[0]?.diffHunk ?? '',
		comments: t.comments.nodes.map((c) => ({ id: c.id, url: c.url, body: c.body, createdAt: c.createdAt, author: actor(c.author) })),
	}))
	const timeline = pr.timelineItems.nodes.map((n) => {
		switch (n.__typename) {
			case 'IssueComment':
				return { kind: 'comment', id: n.id, url: n.url, body: n.body, at: n.createdAt, author: actor(n.author) }
			case 'PullRequestReview': {
				const index = commits.findIndex((c) => c.oid === n.commit?.oid)
				return {
					kind: 'review',
					id: n.id,
					url: n.url,
					body: n.body,
					state: n.state,
					at: n.submittedAt ?? n.createdAt,
					author: actor(n.author),
					commitsAgo: index < 0 ? null : commits.length - 1 - index,
					threadIds: threads.filter((t) => t.reviewId === n.id).map((t) => t.id),
				}
			}
			default:
				return { kind: n.__typename.replace(/Event$/, '').replace(/[A-Z]/g, (c, i) => (i ? '-' : '') + c.toLowerCase()), at: n.createdAt, author: actor(n.actor) }
		}
	})
	const reviewers = new Map()
	for (const r of pr.latestReviews.nodes) reviewers.set(r.author?.login, { ...actor(r.author), state: r.state })
	for (const r of pr.reviewRequests.nodes) {
		const who = r.requestedReviewer
		if (who) reviewers.set(who.login ?? who.name, { ...actor(who), state: 'REQUESTED' })
	}
	return {
		repo: repo.nameWithOwner,
		repoUrl: repo.url,
		mergeMethods: { squash: repo.squashMergeAllowed, merge: repo.mergeCommitAllowed, rebase: repo.rebaseMergeAllowed },
		id: pr.id,
		number: pr.number,
		title: pr.title,
		body: pr.body,
		url: pr.url,
		state: pr.isDraft && pr.state === 'OPEN' ? 'DRAFT' : pr.state,
		createdAt: pr.createdAt,
		mergedAt: pr.mergedAt,
		author: actor(pr.author),
		baseRefName: pr.baseRefName,
		headRefName: pr.headRefName,
		headRefOid: pr.headRefOid,
		additions: pr.additions,
		deletions: pr.deletions,
		changedFiles: pr.changedFiles,
		mergeable: pr.mergeable,
		mergeStateStatus: pr.mergeStateStatus,
		reviewDecision: pr.reviewDecision,
		behindBy: pr.baseRef?.compare?.behindBy ?? null,
		closingIssues: pr.closingIssuesReferences.nodes,
		reviewers: [...reviewers.values()],
		checks: { state: rollup?.state ?? null, total: rollup?.contexts.totalCount ?? 0, items: checks },
		commitCount: pr.commits.totalCount,
		commits,
		timeline,
		threads,
	}
}

async function loadPR() {
	const t = await prTarget()
	if (!t) return null
	const head = await graphql(
		'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){headRefName}}}',
		t,
	)
	const data = await graphql(QUERY, { ...t, headRef: head.repository.pullRequest.headRefName })
	return normalize(data.repository)
}

const MUTATIONS = {
	reply: {
		query: 'mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{id}}}',
		vars: (b) => ({ id: String(b.threadId), body: String(b.body) }),
	},
	resolve: {
		query: 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}',
		vars: (b) => ({ id: String(b.threadId) }),
	},
	unresolve: {
		query: 'mutation($id:ID!){unresolveReviewThread(input:{threadId:$id}){thread{isResolved}}}',
		vars: (b) => ({ id: String(b.threadId) }),
	},
	merge: {
		// expectedHeadOid refuses the merge when the branch moved after the reviewer looked at it.
		query:
			'mutation($id:ID!,$method:PullRequestMergeMethod!,$oid:GitObjectID!){mergePullRequest(input:{pullRequestId:$id,mergeMethod:$method,expectedHeadOid:$oid}){pullRequest{state mergedAt}}}',
		vars: (b) => ({ id: String(b.prId), method: ['SQUASH', 'MERGE', 'REBASE'].includes(b.method) ? b.method : 'SQUASH', oid: String(b.headRefOid) }),
	},
}

/**
 * GitHub writes use the thread owner's `gh` login, so a viewer whose portal identity names someone
 * else is refused. A request without identity comes from inside the orb (loopback, or a session
 * the orb minted); prologue-server likewise lets those Send to Amp, which already steers the
 * owner's agent.
 */
function writeRefusal(req) {
	const id = req.headers['x-amp-user-id']
	if (!id || !OWNER_ID || id === OWNER_ID) return null
	return 'Only the thread owner can change the pull request from here.'
}

function readBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = []
		req.on('data', (c) => chunks.push(c))
		req.on('end', () => {
			try {
				resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
			} catch (error) {
				reject(error)
			}
		})
		req.on('error', reject)
	})
}

function send(res, status, value) {
	res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
	res.end(JSON.stringify(value))
}

async function github(req, res, action) {
	try {
		if (action === 'pr' && req.method === 'GET') return send(res, 200, await loadPR())
		const mutation = MUTATIONS[action]
		if (!mutation || req.method !== 'POST') return send(res, 404, `Unknown GitHub action: ${action}`)
		const refusal = writeRefusal(req)
		if (refusal) return send(res, 403, refusal)
		const body = await readBody(req)
		if (process.env.GR_GITHUB_DRY_RUN === '1') {
			log(`github ${action} (dry run, not sent): ${JSON.stringify(mutation.vars(body))}`)
			return send(res, 200, { dryRun: true })
		}
		const data = await graphql(mutation.query, mutation.vars(body))
		log(`github ${action}: ok`)
		return send(res, 200, data)
	} catch (error) {
		log(`github ${action}: ${error.message}`)
		return send(res, 502, error.message)
	}
}

// ── Upstream Prologue releases: the update banner ──

async function upstream(req, res) {
	const file = process.env.GR_UPSTREAM_FILE
	const status = file ? JSON.parse(await readFile(file, 'utf8').catch(() => '{}')) : {}
	if (req.method === 'GET') return send(res, 200, status)
	if (req.method !== 'POST') return send(res, 405, 'GET or POST')
	const refusal = writeRefusal(req)
	if (refusal) return send(res, 403, refusal)
	const hook = process.env.PROLOGUE_AMP_WEBHOOK_URL
	if (!hook) return send(res, 503, 'Starting an update needs the guided-review plugin.')
	// The plugin decides what to do from its own release check; this only asks it to act.
	const posted = await fetch(hook, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ type: 'update-upstream' }),
	}).catch((error) => ({ ok: false, status: error.message }))
	log(`upstream update requested: ${posted.ok ? 'sent' : `failed (${posted.status})`}`)
	return posted.ok ? send(res, 202, { requested: true }) : send(res, 502, `Couldn't reach Amp (${posted.status}).`)
}

// ── Everything else: pass through, streaming ──

function passThrough(req, res) {
	const upstream = http.request(
		{ host: '127.0.0.1', port: innerPort, method: req.method, path: req.url, headers: req.headers },
		(up) => {
			res.writeHead(up.statusCode ?? 502, up.headers)
			up.pipe(res)
		},
	)
	upstream.on('error', (error) => {
		if (!res.headersSent) send(res, 502, `prologue-server: ${error.message}`)
		else res.destroy()
	})
	req.pipe(upstream)
	res.on('close', () => upstream.destroy())
}

const server = http.createServer((req, res) => {
	const match = /^\/api\/github\/([a-z]+)(?:\?|$)/.exec(req.url ?? '')
	if (match) return void github(req, res, match[1])
	if (/^\/api\/upstream(?:\?|$)/.test(req.url ?? '')) return void upstream(req, res)
	passThrough(req, res)
})
server.keepAliveTimeout = 65_000

// Listen once prologue-server answers, so the portal never sees a half-started service.
for (let i = 0; ; i++) {
	const up = await new Promise((resolve) => {
		const probe = net.connect(innerPort, '127.0.0.1', () => {
			probe.end()
			resolve(true)
		})
		probe.on('error', () => resolve(false))
	})
	if (up) break
	if (i > 300) {
		log('prologue-server did not start')
		process.exit(1)
	}
	await new Promise((r) => setTimeout(r, 100))
}
server.listen(PORT, '127.0.0.1', () => log(`guided review on 127.0.0.1:${PORT} → prologue-server on ${innerPort}`))
