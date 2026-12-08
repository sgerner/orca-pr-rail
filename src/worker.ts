// Fetches open PRs and issues for the signed-in GitHub account through the `gh` CLI,
// so the plugin never handles a token itself.
import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import type { CheckState, Item, Repo, Scope, Snapshot } from './protocol'

const PAGE = 100
const MAX_PAGES = 3

const QUERY = `
query($q: String!, $after: String) {
  viewer { login }
  search(query: $q, type: ISSUE, first: ${PAGE}, after: $after) {
    issueCount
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
        number title url updatedAt isDraft reviewDecision
        author { login }
        repository { nameWithOwner url }
        comments { totalCount }
        labels(first: 4) { nodes { name } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`

function gh(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('gh', args, { maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
        reject(new Error(missing ? 'GitHub CLI (gh) is not installed or not on PATH.' : stderr.trim() || error.message))
      } else resolve(stdout)
    })
  })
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
  const q = `is:open archived:false ${scope}:@me sort:updated-desc`
  const repos = new Map<string, Repo>()
  let login = ''
  let after: string | null = null
  let truncated = false

  for (let page = 0; page < MAX_PAGES; page++) {
    const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `q=${q}`]
    if (after) args.push('-f', `after=${after}`)
    const { data } = JSON.parse(await gh(args))
    login = data.viewer.login
    for (const node of data.search.nodes) {
      if (!node?.repository) continue
      const isPr = node.__typename === 'PullRequest'
      const item: Item = {
        kind: isPr ? 'pr' : 'issue',
        number: node.number,
        title: node.title,
        url: node.url,
        author: node.author?.login ?? 'ghost',
        updatedAt: Date.parse(node.updatedAt),
        comments: node.comments.totalCount,
        labels: node.labels.nodes.map((l: { name: string }) => l.name)
      }
      if (isPr) {
        item.draft = node.isDraft
        item.review = review(node.reviewDecision)
        item.checks = checks(node.commits.nodes[0]?.commit.statusCheckRollup?.state)
      }
      const key = node.repository.nameWithOwner
      let repo = repos.get(key)
      if (!repo) repos.set(key, (repo = { name: key, url: node.repository.url, prs: [], issues: [] }))
      ;(isPr ? repo.prs : repo.issues).push(item)
    }
    const info = data.search.pageInfo
    if (!info.hasNextPage) break
    after = info.endCursor
    truncated = page === MAX_PAGES - 1
  }

  // Busiest repos first, then most recently touched.
  const latest = (r: Repo) => Math.max(...[...r.prs, ...r.issues].map((i) => i.updatedAt))
  const sorted = [...repos.values()].sort(
    (a, b) => b.prs.length + b.issues.length - (a.prs.length + a.issues.length) || latest(b) - latest(a)
  )
  return { login, scope, repos: sorted, fetchedAt: Date.now() - 1000, truncated }
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('github.cached', async ({ scope }) => {
    const value = await orca.storage.get(`snapshot:${scope}`)
    return (value as Snapshot | undefined) ?? null
  })

  orca.panels.handle('github.fetch', async ({ scope }) => {
    const snapshot = await fetchSnapshot(scope)
    await orca.storage.set(`snapshot:${scope}`, snapshot)
    return snapshot
  })
}
