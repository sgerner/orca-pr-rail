# PR Rail

An [Orca](https://github.com/stablyai/orca) plugin that adds a **PR Rail** icon to the sidebar activity bar. Click it to see every open pull request and issue for your GitHub account, grouped by repository.

Each layer shows a little more, only when you want it:

1. **Status bar:** `3 need you` when something is waiting on you, otherwise `37 PRs · 4 issues`. Hover for the list; click to open the sidebar.
2. **Needs you:** at the top of the panel, the PRs that need action: review requested, checks failing, changes requested, merge conflict, or ready to merge.
3. **Repos:** every repo with its PR and issue counts. Click one to see its items. Items untouched for 30 days are marked Stale.
4. **Item details:** click an item for its size, branch, failing checks, reviews and description, plus actions:
   - **Open** on GitHub.
   - **Work on this:** creates a worktree in Orca and starts your agent (Claude Code or Codex) with a prompt for the issue or PR. Needs the repo added to Orca as a project.
   - **Go to workspace:** shown instead when you already have a workspace on the PR's branch.
5. **Settings** (collapsed at the bottom): the agent to use, notifications, and hidden repos.

Desktop notifications tell you when something new needs you (checked every 5 minutes). Expand a repo and press **Hide** to leave it out of everything.

Built with Orca's native components, so it follows your theme in light and dark.

## Requirements

- Orca 1.4.274 or newer
- [GitHub CLI](https://cli.github.com/) signed in (`gh auth login`). The plugin calls `gh api graphql` and never handles your token.

## Install

```sh
orca plugin install https://github.com/sgerner/orca-pr-rail
```

Orca shows the access the plugin asks for (a worker process, its own storage, reading your Orca projects and workspaces, creating workspaces and starting agents for **Work on this**, opening the sidebar, and notifications) and asks you to approve it.

## Develop

```sh
orca plugin check .       # validate and render the panel's check scenarios
orca plugin dev watch .   # load this folder into Orca with live reload
```

## License

MIT
