# PR Rail

**Your open GitHub pull requests and issues, inside [Orca](https://github.com/stablyai/orca).**

PR Rail shows what needs you first, then lets you dig into any repo, PR or issue, and start an agent on it without leaving Orca.

<p>
  <img src="docs/needs-you.png" alt="PR Rail panel: totals, a Needs you list, and an expanded pull request with its checks, reviews and actions" width="340">
  &nbsp;
  <img src="docs/repos.png" alt="PR Rail panel: a repository expanded to show its pull requests and issues with status badges" width="340">
</p>

## What it shows

Each layer adds more detail, and you only open it when you want it.

**1. Status bar.** Your totals stay at the bottom of the Orca window. When something is waiting on you, it says how many and turns yellow. Hover for the list, click to open the panel.

<img src="docs/status-bar.png" alt="Status bar item reading 23 PRs · 0 issues · 2 need you" width="210">

**2. Totals.** Open PRs, issues and repos at the top of the panel.

**3. Needs you.** Only the pull requests that need an action from you, each labeled with why:

| Label | Meaning |
| --- | --- |
| Review requested | Someone asked you to review it |
| Checks failing | Your PR's CI is red |
| Changes requested | A reviewer asked for changes on your PR |
| Merge conflict | Your PR can't merge cleanly |
| Ready to merge | Your PR is approved and its checks pass |

**4. Repositories.** Every repo with its PR and issue counts. Click one to see its items with review, CI, draft and stale (30+ days) badges. Long lists show the 5 most recent first.

**5. Item details.** Click any PR or issue to see its size, branch, failing checks, reviewers, assignees and description, plus actions:

- **Work on this:** creates a new worktree in Orca and starts your agent (Claude Code or Codex) with a prompt for it. For an issue, the agent reads it and works on a fix. For a PR, it checks out the branch and works on the failing checks and review comments.
- **Go to workspace:** shown instead of **Work on this** when you already have an Orca workspace on that PR's branch.
- **Open:** opens it on GitHub.

### Also

- **Notifications:** a desktop notification when something new needs you. It checks every 5 minutes.
- **Views:** everything involving you, created by you, assigned to you, or awaiting your review.
- **Filter:** by repo name, title or `#number`.
- **Hide repos** you no longer care about: expand the repo and press **Hide**. Hidden repos are left out of the totals, the status bar and notifications. You can bring them back from **Settings**.
- **Settings** (collapsed at the bottom of the panel): your agent, notifications, and hidden repos.

The panel is built entirely from Orca's own components, so it follows your theme in light and dark.

**Color key:** green is open PRs and good news, yellow is needs you or waiting, red is a problem, and grey is information.

## Requirements

- Orca 1.4.274 or newer.
- The [GitHub CLI](https://cli.github.com/), signed in with `gh auth login`. PR Rail calls `gh api graphql` and never handles your token.
- For **Work on this**, the repo must be added to Orca as a project. PR Rail matches projects to GitHub repos by their `origin` remote.

## Install

```sh
orca plugin install https://github.com/sgerner/orca-pr-rail --ref main
```

Orca lists the access PR Rail asks for and asks you to approve it:

| Access | Used for |
| --- | --- |
| Runs a worker process | Calling `gh` and refreshing in the background |
| Its own storage | Caching results and your settings |
| Read workspaces | Matching repos and branches to your Orca projects and workspaces |
| Create workspaces, launch agents | **Work on this** |
| Run Orca actions | Opening the sidebar from the status bar |
| Notifications | Telling you when something new needs you |

Plugins can't add icons to Orca's left app rail yet, so PR Rail lives in the right sidebar and the status bar.

## Develop

```sh
orca plugin check .       # validate and render the panel in each src/panel.check.ts scenario
orca plugin dev watch .   # load this folder into Orca with live reload
```

| File | Role |
| --- | --- |
| `src/panel.tsx` | The panel UI, built from Orca components (TSX, no build step) |
| `src/worker.ts` | Fetches from GitHub, updates the status bar, sends notifications, creates workspaces |
| `src/protocol.ts` | The shared types and "needs you" rules used by the panel and the worker |

## License

MIT
