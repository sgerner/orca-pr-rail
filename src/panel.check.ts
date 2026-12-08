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
        { kind: 'pr', number: 42, title: 'Add launch sequence', url: 'https://github.com/acme/rocket/pull/42', author: 'octocat', updatedAt: now - 3600e3, comments: 3, labels: ['feature'], draft: false, review: 'changes', checks: 'failure' },
        { kind: 'pr', number: 41, title: 'Docs tweaks', url: 'https://github.com/acme/rocket/pull/41', author: 'hubot', updatedAt: now - 86400e3, comments: 0, labels: [], draft: true, review: null, checks: 'success' }
      ],
      issues: [{ kind: 'issue', number: 7, title: 'Fuel gauge flickers', url: 'https://github.com/acme/rocket/issues/7', author: 'hubot', updatedAt: now, comments: 1, labels: ['bug'] }]
    }
  ]
}

export default defineCheck({
  empty: { requests: { 'github.cached': null, 'github.fetch': { ...sample, repos: [] } } },
  loaded: {
    requests: { 'github.cached': sample, 'github.fetch': sample },
    persisted: { plugin: { expanded: ['acme/rocket'] } }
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
