import { defineCheck } from 'orca/testing'
import type { Snapshot } from './protocol'

const now = Date.now()
const sample: Snapshot = {
  login: 'octocat',
  scope: 'involves',
  fetchedAt: now,
  truncated: false,
  repos: [
    {
      name: 'acme/rocket',
      url: 'https://github.com/acme/rocket',
      prs: [
        { kind: 'pr', repo: 'acme/rocket', mine: true, branch: 'launch', number: 42, title: 'Add launch sequence', url: 'https://github.com/acme/rocket/pull/42', author: 'octocat', updatedAt: now - 3600e3, comments: 3, labels: ['feature'], draft: false, review: 'changes', checks: 'failure' },
        { kind: 'pr', repo: 'acme/rocket', mine: false, reviewRequested: true, branch: 'docs', number: 41, title: 'Docs tweaks', url: 'https://github.com/acme/rocket/pull/41', author: 'hubot', updatedAt: now - 86400e3, comments: 0, labels: [], draft: false, review: null, checks: 'success' }
      ],
      issues: [{ kind: 'issue', repo: 'acme/rocket', mine: false, number: 7, title: 'Fuel gauge flickers', url: 'https://github.com/acme/rocket/issues/7', author: 'hubot', updatedAt: now - 40 * 86400e3, comments: 1, labels: ['bug'] }]
    }
  ]
}

export default defineCheck({
  empty: { requests: { 'github.cached': null, 'github.fetch': { ...sample, repos: [] } } },
  loaded: {
    requests: {
      'github.cached': sample,
      'github.fetch': sample,
      'orca.links': { projects: { 'acme/rocket': 'p1' }, workspaces: {} },
      'github.detail': { body: 'Adds the **launch** sequence.', additions: 120, deletions: 8, files: 4, base: 'main', failedChecks: ['test (ubuntu)'], reviews: [{ who: 'hubot', state: 'CHANGES_REQUESTED' }], assignees: [] }
    },
    persisted: { plugin: { expanded: ['acme/rocket'], selected: 'https://github.com/acme/rocket/pull/42' } },
  },
  hidden: {
    requests: { 'github.cached': sample, 'github.fetch': sample },
    storage: { hidden: ['acme/rocket'] }
  },
  error: {
    requests: {
      'github.cached': null,
      'github.fetch': () => {
        throw new Error('gh: not logged in')
      }
    }
  }
})
