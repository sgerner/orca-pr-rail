// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export type Scope = 'involves' | 'author' | 'assignee' | 'review-requested'

export type CheckState = 'success' | 'failure' | 'pending' | null

export interface Item {
  kind: 'pr' | 'issue'
  number: number
  title: string
  url: string
  author: string
  updatedAt: number
  comments: number
  labels: string[]
  /** PRs only. */
  draft?: boolean
  review?: 'approved' | 'changes' | 'required' | null
  checks?: CheckState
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

declare module 'orca' {
  interface PluginRequests {
    /** Last snapshot fetched for a scope, or null if none yet. */
    'github.cached': { input: { scope: Scope }; output: Snapshot | null }
    /** Fetches fresh data from GitHub through the `gh` CLI. */
    'github.fetch': { input: { scope: Scope }; output: Snapshot }
    /** Recomputes the status bar counts after the hidden repo list changes. */
    'counts.refresh': { output: null }
  }
}
