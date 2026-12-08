// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export type Scope = 'involves' | 'author' | 'assignee' | 'review-requested'

export type CheckState = 'success' | 'failure' | 'pending' | null

export interface Item {
  kind: 'pr' | 'issue'
  repo: string
  number: number
  title: string
  url: string
  author: string
  /** Authored by the signed-in account. */
  mine: boolean
  updatedAt: number
  comments: number
  labels: string[]
  /** PRs only. */
  draft?: boolean
  review?: 'approved' | 'changes' | 'required' | null
  checks?: CheckState
  conflict?: boolean
  branch?: string
  reviewRequested?: boolean
}

export interface Repo {
  name: string
  url: string
  prs: Item[]
  issues: Item[]
}

export interface Snapshot {
  login: string
  scope: Scope
  repos: Repo[]
  fetchedAt: number
  truncated: boolean
}

export interface Detail {
  body: string
  additions?: number
  deletions?: number
  files?: number
  base?: string
  failedChecks: string[]
  reviews: { who: string; state: string }[]
  assignees: string[]
}

/** Local Orca projects and workspaces that match GitHub repos and branches. */
export interface Links {
  /** owner/name → Orca project id. */
  projects: Record<string, string>
  /** "owner/name#branch" → Orca workspace id. */
  workspaces: Record<string, string>
}

export type Agent = 'claude' | 'codex'

// ── Shared rules ─────────────────────────────────────────────────────────

export const STALE_MS = 30 * 24 * 60 * 60 * 1000

/** Why an item needs the signed-in person, or null. Most urgent first. */
export function needReason(item: Item): string | null {
  if (item.kind !== 'pr' || item.draft) return null
  if (item.reviewRequested) return 'Review requested'
  if (!item.mine) return null
  if (item.checks === 'failure') return 'Checks failing'
  if (item.review === 'changes') return 'Changes requested'
  if (item.conflict) return 'Merge conflict'
  if (item.review === 'approved' && item.checks !== 'pending') return 'Ready to merge'
  return null
}

export function needsYou(repos: Repo[]): { item: Item; reason: string }[] {
  const out: { item: Item; reason: string }[] = []
  for (const repo of repos)
    for (const item of repo.prs) {
      const reason = needReason(item)
      if (reason) out.push({ item, reason })
    }
  return out.sort((a, b) => b.item.updatedAt - a.item.updatedAt)
}

declare module 'orca' {
  interface PluginRequests {
    /** Last snapshot fetched for a scope, or null if none yet. */
    'github.cached': { input: { scope: Scope }; output: Snapshot | null }
    /** Fetches fresh data from GitHub through the `gh` CLI. */
    'github.fetch': { input: { scope: Scope }; output: Snapshot }
    /** Loads the details shown when an item is expanded. */
    'github.detail': { input: { url: string }; output: Detail }
    /** Recomputes the status bar after settings or hidden repos change. */
    'counts.refresh': { output: null }
    /** Which repos and branches exist locally in Orca. */
    'orca.links': { output: Links }
    /** Creates a worktree for an item and starts an agent on it. */
    'work.start': { input: { item: Item }; output: { workspaceId: string } }
    /** Shows an existing Orca workspace. */
    'workspace.show': { input: { workspaceId: string }; output: null }
  }
}
