# PR Rail

An [Orca](https://github.com/stablyai/orca) plugin that adds a **PR Rail** icon to the sidebar activity bar. Click it to see every open pull request and issue for your GitHub account, grouped by repository.

- **Status bar:** live counts (`37 PRs · 4 issues`) at the bottom of the window, red when something needs attention, refreshed every 5 minutes. Click it to open the sidebar.
- **At a glance:** totals for pull requests, issues, repos, and PRs that need attention (failing checks or changes requested).
- **Per repo:** each row shows its PR and issue counts. Click a row to expand it and see each item's review state, CI status, labels, and last update. Click an item to open it on GitHub.
- **Views:** everything involving you, created by you, assigned to you, or awaiting your review.
- **Hide repos** you no longer care about: expand a repo and press **Hide repo**. Hidden repos drop out of the totals and the status bar, and a "Hidden repos" section at the bottom lets you show them again.
- **Filter** by repo name, title, or `#number`.

Built with Orca's native components, so it follows your theme in light and dark.

## Requirements

- Orca 1.4.274 or newer
- [GitHub CLI](https://cli.github.com/) signed in (`gh auth login`). The plugin calls `gh api graphql` and never handles your token.

## Install

```sh
orca plugin install https://github.com/sgerner/orca-pr-rail
```

Orca shows the access the plugin asks for (a worker process, its own storage, and `workspace:write` so the status bar item can open the sidebar) and asks you to approve it.

## Develop

```sh
orca plugin check .       # validate and render the panel's check scenarios
orca plugin dev watch .   # load this folder into Orca with live reload
```

## License

MIT
