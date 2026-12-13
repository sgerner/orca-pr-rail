// Fetches open PRs and issues for the signed-in GitHub account through the `gh` CLI,
// so the plugin never handles a token itself.
import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import { needsYou } from './protocol'
import type { Agent, CheckState, Detail, Item, Links, Repo, Scope, Snapshot } from './protocol'

const PAGE = 100
const MAX_PAGES = 3
const REFRESH_MS = 5 * 60 * 1000

const QUERY = `
query($q: String!, $after: String) {
  viewer { login }
  search(query: $q, type: ISSUE, first: ${PAGE}, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      __typename
      ... on Issue {
        number title url updatedAt
        author { login }
        repository { nameWithOwner url }
        comments { totalCount }
        labels(first: 4) { nodes { name } }
      }
      ... on PullRequest {
        number title url updatedAt isDraft reviewDecision mergeable headRefName
        author { login }
        repository { nameWithOwner url }
        comments { totalCount }
        labels(first: 4) { nodes { name } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`

const REVIEW_QUERY = `
query {
  search(query: "is:open is:pr archived:false review-requested:@me", type: ISSUE, first: 100) {
    nodes { ... on PullRequest { url } }
  }
}`

const DETAIL_QUERY = `
query($url: URI!) {
  resource(url: $url) {
    ... on Issue { body assignees(first: 5) { nodes { login } } }
    ... on PullRequest {
      body additions deletions changedFiles baseRefName
      assignees(first: 5) { nodes { login } }
      latestReviews(first: 10) { nodes { author { login } state } }
      reviewRequests(first: 10) { nodes { requestedReviewer { ... on User { login } ... on Team { name } } } }
      commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name conclusion }
        ... on StatusContext { context state }
      } } } } } }
    }
  }
}`

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 32 * 1024 * 1024 }, (error: any, stdout: string, stderr: string) => {
      if (!error) return resolve(stdout)
      if (error.code === 'ENOENT') reject(new Error(`${cmd} is not installed or not on PATH.`))
      else reject(new Error(stderr.trim() || error.message))
    })
  })
}

async function graphql(query: string, vars: Record<string, string> = {}): Promise<any> {
  const args = ['api', 'graphql', '-f', `query=${query}`]
  for (const [k, v] of Object.entries(vars)) args.push('-f', `${k}=${v}`)
  return JSON.parse(await run('gh', args)).data
}

function checks(state: string | undefined): CheckState {
  if (state === 'SUCCESS') return 'success'
  if (state === 'FAILURE' || state === 'ERROR') return 'failure'
  if (state === 'PENDING' || state === 'EXPECTED') return 'pending'
  return null
}

function review(decision: string | null): Item['review'] {
  if (decision === 'APPROVED') return 'approved'
  if (decision === 'CHANGES_REQUESTED') return 'changes'
  if (decision === 'REVIEW_REQUIRED') return 'required'
  return null
}

async function fetchSnapshot(scope: Scope): Promise<Snapshot> {
  // involves:@me misses PRs others (bots included) open in your own repos,
  // so the default view also searches every repo you own, deduped by URL.
  const quals = scope === 'involves' ? ['involves:@me', 'user:@me'] : [`${scope}:@me`]
  const seen = new Set<string>()
  const reviewUrls = new Set<string>(
    (await graphql(REVIEW_QUERY)).search.nodes.map((n: { url?: string }) => n.url).filter(Boolean)
  )
  const repos = new Map<string, Repo>()
  let login = ''
  let truncated = false

  for (const qual of quals) {
    const q = `is:open archived:false ${qual} sort:updated-desc`
    let after: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await graphql(QUERY, after ? { q, after } : { q })
      login = data.viewer.login
      for (const node of data.search.nodes) {
        if (!node?.repository || seen.has(node.url)) continue
        seen.add(node.url)
        const isPr = node.__typename === 'PullRequest'
        const author = node.author?.login ?? 'ghost'
        const item: Item = {
          kind: isPr ? 'pr' : 'issue',
          repo: node.repository.nameWithOwner,
          number: node.number,
          title: node.title,
          url: node.url,
          author,
          mine: author === login,
          updatedAt: Date.parse(node.updatedAt),
          comments: node.comments.totalCount,
          labels: node.labels.nodes.map((l: { name: string }) => l.name)
        }
        if (isPr) {
          item.draft = node.isDraft
          item.review = review(node.reviewDecision)
          item.checks = checks(node.commits.nodes[0]?.commit.statusCheckRollup?.state)
          item.conflict = node.mergeable === 'CONFLICTING'
          item.branch = node.headRefName
          item.reviewRequested = reviewUrls.has(node.url)
        }
        let repo = repos.get(item.repo)
        if (!repo) repos.set(item.repo, (repo = { name: item.repo, url: node.repository.url, prs: [], issues: [] }))
        ;(isPr ? repo.prs : repo.issues).push(item)
      }
      const info = data.search.pageInfo
      if (!info.hasNextPage) break
      after = info.endCursor
      if (page === MAX_PAGES - 1) truncated = true
    }
  }

  // Busiest repos first, then most recently touched.
  const latest = (r: Repo) => Math.max(...[...r.prs, ...r.issues].map((i) => i.updatedAt))
  const sorted = [...repos.values()].sort(
    (a, b) => b.prs.length + b.issues.length - (a.prs.length + a.issues.length) || latest(b) - latest(a)
  )
  return { login, scope, repos: sorted, fetchedAt: Date.now() - 1000, truncated }
}

async function fetchDetail(url: string): Promise<Detail> {
  const r = (await graphql(DETAIL_QUERY, { url })).resource ?? {}
  const contexts = r.commits?.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []
  const failedChecks = contexts
    .filter((c: any) =>
      c.__typename === 'CheckRun'
        ? ['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE'].includes(c.conclusion)
        : ['FAILURE', 'ERROR'].includes(c.state)
    )
    .map((c: any) => c.name ?? c.context)
  const reviews = [
    ...(r.latestReviews?.nodes ?? []).map((n: any) => ({ who: n.author?.login ?? 'ghost', state: n.state })),
    ...(r.reviewRequests?.nodes ?? []).map((n: any) => ({
      who: n.requestedReviewer?.login ?? n.requestedReviewer?.name ?? 'someone',
      state: 'PENDING'
    }))
  ]
  const body = String(r.body ?? '').trim()
  const detail: Detail = {
    body: body.length > 1200 ? `${body.slice(0, 1200)}…` : body,
    additions: r.additions,
    deletions: r.deletions,
    files: r.changedFiles,
    base: r.baseRefName,
    failedChecks,
    reviews,
    assignees: (r.assignees?.nodes ?? []).map((n: any) => n.login)
  }
  // Issues have no size fields; drop the undefined keys so the answer is plain JSON.
  return JSON.parse(JSON.stringify(detail))
}

// ── Orca links ───────────────────────────────────────────────────────────

function repoFromRemote(remote: string): string | null {
  const m = remote.trim().match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/i)
  return m ? m[1].toLowerCase() : null
}

let projectCache: { at: number; map: Record<string, { id: string; hostId: string | null }> } | null = null

async function localProjects(orca: OrcaWorkerApi) {
  if (projectCache && Date.now() - projectCache.at < 60_000) return projectCache.map
  const { projects } = await orca.host.call('project.list', {})
  const map: Record<string, { id: string; hostId: string | null }> = {}
  await Promise.all(
    projects
      .filter((p) => p.kind === 'git' && (p.hostId === null || p.hostId === 'local'))
      .map(async (p) => {
        try {
          const repo = repoFromRemote(await run('git', ['-C', p.path, 'remote', 'get-url', 'origin']))
          if (repo && !map[repo]) map[repo] = { id: p.id, hostId: p.hostId }
        } catch {
          // Not a GitHub clone, or no origin: skip it.
        }
      })
  )
  projectCache = { at: Date.now(), map }
  return map
}

async function links(orca: OrcaWorkerApi): Promise<Links> {
  const projects = await localProjects(orca)
  const byId = new Map(Object.entries(projects).map(([repo, p]) => [p.id, repo]))
  const { workspaces } = await orca.host.call('workspace.list', {})
  const out: Links = { projects: {}, workspaces: {} }
  for (const [repo, p] of Object.entries(projects)) out.projects[repo] = p.id
  for (const ws of workspaces) {
    const repo = ws.projectId ? byId.get(ws.projectId) : undefined
    if (repo && ws.branch) out.workspaces[`${repo}#${ws.branch}`] = ws.id
  }
  return out
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
}

function workPrompt(item: Item): string {
  if (item.kind === 'issue')
    return `Work on GitHub issue #${item.number} in ${item.repo}: "${item.title}" (${item.url}). Read it first with \`gh issue view ${item.number} --comments\`, then implement a fix on this branch.`
  return (
    `Help me land PR #${item.number} in ${item.repo}: "${item.title}" (${item.url}). ` +
    `First run \`gh pr checkout ${item.number}\` to switch to its branch. ` +
    `Then check failing checks with \`gh pr checks ${item.number}\` and review comments with \`gh pr view ${item.number} --comments\`, and address them.`
  )
}

// ── Status bar and notifications ─────────────────────────────────────────

async function visibleRepos(orca: OrcaWorkerApi, snap: Snapshot): Promise<Repo[]> {
  const hidden = ((await orca.storage.get('hidden')) as string[] | undefined) ?? []
  return snap.repos.filter((r) => !hidden.includes(r.name))
}

async function showCounts(orca: OrcaWorkerApi, snap: Snapshot): Promise<void> {
  const repos = await visibleRepos(orca, snap)
  const prs = repos.reduce((n, r) => n + r.prs.length, 0)
  const issues = repos.reduce((n, r) => n + r.issues.length, 0)
  const needs = needsYou(repos)
  const lines = needs.slice(0, 6).map((n) => `• ${n.reason}: ${n.item.repo.split('/')[1]}#${n.item.number}`)
  await orca.host.call('statusBar.update', {
    id: 'counts',
    text: `${prs} PRs · ${issues} issues${needs.length ? ` · ${needs.length} need${needs.length === 1 ? 's' : ''} you` : ''}`,
    tone: needs.length ? 'warning' : 'neutral',
    tooltip: [`PR Rail: ${prs} PRs · ${issues} issues`, ...lines, 'Click to open.'].join('\n')
  })
}

async function notifyChanges(orca: OrcaWorkerApi, snap: Snapshot): Promise<void> {
  const needs = needsYou(await visibleRepos(orca, snap))
  const keys = needs.map((n) => `${n.item.url}|${n.reason}`)
  const seen = (await orca.storage.get('notified')) as string[] | undefined
  await orca.storage.set('notified', keys)
  if (!seen || (await orca.storage.get('notify')) === false) return // First run, or turned off.
  const fresh = needs.filter((_, i) => !seen.includes(keys[i]))
  for (const n of fresh.slice(0, 3))
    await orca.host.call('notifications.show', {
      title: `${n.reason}: ${n.item.repo.split('/')[1]}#${n.item.number}`,
      body: n.item.title
    })
  if (fresh.length > 3)
    await orca.host.call('notifications.show', { title: `PR Rail: ${fresh.length - 3} more need you` })
}

// ── Activation ───────────────────────────────────────────────────────────

let timer: ReturnType<typeof setInterval> | undefined

export default function activate(orca: OrcaWorkerApi): void {
  const save = async (snap: Snapshot) => {
    await orca.storage.set(`snapshot:${snap.scope}`, snap as never)
    if (snap.scope === 'involves') {
      await showCounts(orca, snap)
      await notifyChanges(orca, snap)
    }
  }

  // The status bar item keeps this worker running, so poll the default view.
  const poll = async () => {
    try {
      await save(await fetchSnapshot('involves'))
    } catch (e) {
      orca.log(`PR Rail refresh failed: ${e instanceof Error ? e.message : e}`)
    }
  }
  void poll()
  timer = setInterval(poll, REFRESH_MS)

  // Plugins can't pick which sidebar tab opens, so this opens the right sidebar,
  // which remembers PR Rail as its tab once it has been used.
  orca.commands.register('prRail.show', async () => {
    await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
  })

  orca.panels.handle('github.cached', async ({ scope }) => {
    const value = await orca.storage.get(`snapshot:${scope}`)
    return (value as unknown as Snapshot | undefined) ?? null
  })

  orca.panels.handle('github.fetch', async ({ scope }) => {
    const snap = await fetchSnapshot(scope)
    await save(snap)
    return snap
  })

  orca.panels.handle('github.detail', ({ url }) => fetchDetail(url))

  orca.panels.handle('counts.refresh', async () => {
    const snap = (await orca.storage.get('snapshot:involves')) as unknown as Snapshot | undefined
    if (snap) await showCounts(orca, snap)
    return null
  })

  orca.panels.handle('orca.links', () => links(orca))

  orca.panels.handle('work.start', async ({ item }) => {
    const project = (await localProjects(orca))[item.repo.toLowerCase()]
    if (!project) throw new Error(`${item.repo} isn't a project in Orca yet. Add its folder to Orca first.`)
    const agent = ((await orca.storage.get('agent')) as Agent | undefined) ?? 'claude'
    const name = `${item.kind === 'pr' ? 'pr' : 'issue'}-${item.number}-${slug(item.title)}`
    const { workspaceId } = await orca.host.call('workspace.create', {
      projectId: project.id,
      ...(project.hostId ? { hostId: project.hostId } : {}),
      name,
      agent,
      prompt: workPrompt(item),
      open: true
    })
    return { workspaceId }
  })

  orca.panels.handle('workspace.show', async ({ workspaceId }) => {
    await orca.host.call('workspace.open', { workspaceId })
    return null
  })
}

export function deactivate(): void {
  clearInterval(timer)
}
