# OpenCode GitHub Kanban

Kanban board over a GitHub Project (v2) in OpenCode Desktop's side panel, synced on a configurable interval.

![GitHub Kanban panel](docs/images/kanban.png)

## Features

- Kanban columns built from the project's `Status` single-select field (falls back to the first single-select field).
- Cards show the issue/Pull Request title, repository `#number`, priority, target date and labels.
- Drag a card onto another column to change its Status. The change is written to GitHub with
  `updateProjectV2ItemFieldValue`, with optimistic UI and rollback on failure.
- Click a card to open the editor dialog: rename the item, move it to another Status, edit Priority (and
  Iteration when the project has one), edit Start date and Target date (`YYYY-MM-DD`), tick or untick the
  repository's labels, create new labels, and `Assign to me`. Status/priority/dates/iteration go through
  `updateProjectV2ItemFieldValue`, or `setIssueFieldValue` for issue-field-backed fields (`Priority` on the
  CodeHamper board); labels use `addLabelsToLabelable` / `removeLabelsFromLabelable` / `createLabel`; assigning uses
  `addAssigneesToAssignable`. The editor's Labels section starts collapsed (a single row with the selected labels) and expands to the checkbox list and the new-label field when clicked. The "Open on GitHub" button opens the issue or Pull Request in the browser;
  the header button opens the project.
- PR and CI status on cards: for a Pull Request item, or for an issue with a linked PR
  (`closedByPullRequestsReferences`), the card shows a `PR #number` pill coloured by PR state, review decision and
  `statusCheckRollup`. Clicking the pill opens the PR.
- Start session from a card: the editor's "Start session" button creates a git worktree for the item's repository
  (`<reposDir>/<repo>` → worktree `kanban/<number>-<slug>` branched from `origin/HEAD`, or `baseBranch`), creates a
  new OpenCode session in that worktree and sends it the orchestration prompt. The item remembers the session
  (`sessionId`) and the button becomes "Open session". Requires `reposDir` (and optionally `worktreesDir`,
  `baseBranch`).
- Filters above the board: free-text search (title, repository, number, labels, assignees) plus Priority, Label
  and Assignee dropdowns, a live `shown of total` counter and a Clear filters button.
- Responsive columns: column width auto-fits the panel width (clamped between 180 and 420 pt) and the columns are
  paged: when the statuses do not fit, Previous/Next buttons above the board and a `from-to of total columns`
  counter move through them. Columns follow the project's Status options automatically on every sync.
- Hide columns: each column header has a hide button; hidden columns are persisted per board in `prefs.json` and
  can be shown again from the `Show hidden column` selector in the filter bar. Hiding only affects the board view
  (list and timeline keep all items).
- Minimize cards: each card has a minimize button that collapses it to a single-title row (priority pill kept
  and an expand button), and the `Minimize cards` checkbox in the filter bar collapses/expands all cards. The
  minimized item ids are persisted per board in `prefs.json`.
- Copy orchestration prompt: per card (and in the editor, with the live edits) or from the header for the whole
  visible board — an agent-team orchestration prompt with the item data, the board rules and the status option ids
  so a model can pick tasks, delegate to workers and move cards.
- Sub-issues and dependencies: cards show a `done/total` pill and a progress bar for open sub-issues, and a
  `blocked by N` pill from GitHub's issue dependency summary. The "Ready only" filter hides items with open
  blockers or incomplete sub-issues.
- "Needs you" inbox filter: a `Needs you (N)` checkbox narrows the board to items that need attention — failing
  checks, changes requested, open blockers, or a review/waiting/blocked status — and matching cards get a
  `needs you` pill.
- Comments, merge and time in Status: opening the editor loads the item's last 10 comments on demand
  (`comments`, so the periodic board sync only asks for their `totalCount`), the editor posts new ones
  (`addComment`), shows how long it has been in its current Status, and merges an open PR with one click
  (`Merge PR`, with a confirmation dialog). Linked sessions show their state (an `agent working` pill while
  busy, and the last outcome as a readable label: completed / failed / interrupted).
- Bulk moves and undo: each card has a selection checkbox; with items selected a bar moves them all to a Status
  (`moveItems`) and the header's undo button reverts the last move (`undoLast`). Moving to a done-like Status is
  blocked while the item still has open sub-issues.
- Automation rules (`autoMove`, opt-in — set `autoMove: true`): moves cards from PR signals — failing CI to a
  blocked-like Status, changes requested to a progress-like Status, a linked PR opened from the backlog to a
  `PR`-like Status, and a merged PR (with completed sub-issues) to Done — but only when the PR/sub-issue signal
  actually changed since the previous sync and only for items with a linked session or assigned to the viewer, so
  manual moves are never fought. Includes the `Done` sub-issue gate above.
- Alerts and follow-up (`followUp`, opt-in — set `followUp: true`): the server emits an `alert` RPC event when a
  card enters a review/waiting Status, CI fails, review requests changes, blockers appear or a linked session
  finishes (shown as a desktop notification when the window is not in front plus a toast). Dedup keys are
  persisted in `ctx.storage` so a new commit or CI run alerts again while a restart does not re-alert. On CI
  failure or requested changes it queues a follow-up prompt to the linked session, fencing the untrusted item
  text. Merge now asks for confirmation and locks the PR head commit (`expectedHeadOid`).
- Header metrics and views: completion %, your items in progress and how many items are aging (7+ days in the
  same Status), plus a view switcher between the Kanban board, a List view and a Timeline view (sorted by date),
  persisted in `prefs.json`.
- Keyboard shortcuts (also palette commands): `alt+f` focus search, `alt+↓`/`alt+↑` cycle the active item,
  `alt+→`/`alt+←` move it to the next/previous Status, `alt+c` copy its orchestration prompt, `alt+m`
  minimize/expand it.
- Agent-facing RPC: `search`, `moveItems`, `undoLast`, `addComment`, `mergePr` — also listed in the copied board
  prompt.
- Saved filters and multiple boards: the search, Priority/Label/Assignee/Ready/Needs-you filters and the selected
  board are persisted per board in `prefs.json` under the plugin data dir (`App.ReadDataFileAsync` /
  `App.WriteDataFileAsync`). Add a `projects` array to the options to switch boards with a header dropdown (each
  board syncs, caches and keeps its own session map).
- Stale-while-revalidate cache: the last snapshot is persisted through `ctx.storage` (`board:<org>/<project>` and
  the item→session map), so a reloaded panel paints the previous board immediately while the background sync
  refreshes it.
- Configurable periodic sync: the server part polls GitHub every `syncIntervalSeconds` (default 60, clamped to
  10–3600) and caches the snapshot; the panel receives an `updated` event after each sync and also polls on the
  same interval as a fallback.
- Manual refresh button in the panel header and a `GitHub Kanban: Refresh board` command.
- Clear setup and error states: missing configuration, missing token, missing `read:project` scope (with the exact
  `gh auth refresh` command), project not found, rate limit.
- English and Portuguese (`en`, `pt`) locale catalogs.

## Requirements

- OpenCode Desktop (GUI plugin contract 1.21) with `server-rpc` capability allowed on first run.
- A GitHub Project (v2) in an organization or user account.
- A GitHub token with `read:project` (read) and `project` (write, needed for moving cards) scopes.
  By default the plugin reads the token from `GITHUB_TOKEN` / `GH_TOKEN`, or else runs `gh auth token`.
  If the token lacks the project scopes, run:

  ```sh
  gh auth refresh -h github.com -s read:project -s project
  ```

## Install

Point OpenCode at the plugin folder in `~/.config/opencode/opencode.json` (or a project `opencode.json`):

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-github-kanban",
      "options": {
        "org": "CodeHamper",
        "project": 1,
        "syncIntervalSeconds": 60
      }
    },
  ],
}
```

There is no default project: `org` and `project` are required and must be set in `options`; without them the panel
shows a setup hint. The project number is the number in the project URL
(`https://github.com/orgs/<org>/projects/<number>`).

On first run OpenCode Desktop asks you to enable the plugin. It lists the source folder and the `server-rpc`
capability it requests. Enable it, then open the panel from the session panel menu, the panel-end button, or the
`GitHub Kanban: Open board` command.

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `org` | string | — (or the first `projects` entry) | GitHub organization or user login that owns the project. |
| `project` | number | — (or the first `projects` entry) | Project number from the project URL. |
| `projects` | string[] or `{org, project}[]` | `[]` | Extra boards for the header switcher, e.g. `["CodeHamper/1", "Acme/3"]` or `[{ "org": "Acme", "project": 3 }]`. The first board stays the primary one. |
| `syncIntervalSeconds` | number | `60` | Sync interval in seconds, clamped to `10`–`3600`. |
| `reposDir` | string | `""` | Folder with local clones named after the repo (`<reposDir>/<repo>`). Required by `startSession`. |
| `worktreesDir` | string | `<tmpdir>/opencode-github-kanban` | Where new worktrees are created. |
| `baseBranch` | string | `origin/HEAD` | Start point for the new `kanban/<number>-<slug>` branch. |
| `autoMove` | boolean | `false` | Opt-in: auto-move cards from PR/CI signals (Status name keywords) only on changed signals, scoped to session/viewer items. |
| `followUp` | boolean | `false` | Opt-in: queue a prompt to the linked session when CI fails or review requests changes on a new commit. |

## How it works

- **Server part** (`src/index.ts`, `src/github.ts`, `src/rpc.ts`, `src/options.ts`, `src/cache.ts`,
  `src/worktree.ts`): registers the RPC contract `github-kanban` (`board`, `setField`, `updateField`,
  `updateTitle`, `setLabels`, `createLabel`, `repoLabels`, `assignToMe`, `startSession`, `search`, `moveItems`,
  `undoLast`, `addComment`, `comments`, `mergePr`) plus the `updated` and `alert` events,
  reads the token, queries the GitHub GraphQL API (`organization(login).projectV2(number)` with a fallback to
  `user(login).projectV2(number)`, plus `viewer` and the organization/user `issueFields`), paginates items 100 at
  a time, persists the snapshot in `ctx.storage`, and runs the interval timer. `setIssueFieldValue` writes
  issue-field-backed fields and `addAssigneesToAssignable` assigns the viewer; `startSession` creates the worktree
  with git and the OpenCode session with `ctx.session.create` / `ctx.session.prompt`. `addComment`/`mergePr`
  use `addComment` and `mergePullRequest`; per-item `statusSince` timestamps are stored in `ctx.storage` (seeded from the Status value's `updatedAt`);
  opt-in `autoMove`/`followUp` drive the transition-only PR-signal moves, alerts (persisted dedup) and follow-up prompts; partial GraphQL errors on individual items are tolerated and the cache is versioned/normalized (`src/cache.ts`, `src/automation.ts`). If a host rejects the preview `issueFields` connection the query is retried without it (project-level fields still work). Comments are fetched through `node(id)` only when the editor opens.
- **GUI part** (`gui/plugin.toml`, `gui/init.js`): `AddPanel` (id `main`, width 640), `AddMenuItem` in
  `session.panel`, `AddSlot` at `session.panel.end`, two commands and the `AddDialog` item editor. It calls the
  server RPC with `Server.RpcAsync("github-kanban", ...)` and renders columns with `ui.dragItem` / `ui.dropZone`.
- **No data leaves your machine** except to `https://api.github.com/graphql`.

## Development

```sh
npm install
npm run typecheck   # tsc for src and gui
npm test            # node --test "test/*.test.ts"
npm pack --dry-run
```

Load the plugin folder in OpenCode Desktop with `opencode-desktop --plugin-dir /path/to/opencode-github-kanban`
(use `--plugin-hot` to reload on save, `--plugin-index` to list loaded plugins and their contributions).

## Limitations

- Writable through the RPC: `Status` (`setField`), `Priority`, `Start date`, `Target date`, `Iteration`
  (`updateField`), the issue/Pull Request title (`updateTitle`), labels (`setLabels`, `createLabel`), and the
  viewer as assignee (`assignToMe`). Issue-field-backed fields (e.g. `Priority` on the CodeHamper board) are
  written with `setIssueFieldValue` and can only be edited on issues, not on Pull Request items.
- Dates must use `YYYY-MM-DD`. Clearing `Priority`, `Start date`, `Target date` and `Iteration` is supported
  (`updateField` with an empty value: pick the blank entry in the select or press Clear next to a date; the server
  calls `clearProjectV2ItemFieldValue`, or `deleteIssueFieldValue` for issue-field-backed fields). Draft issues cannot be edited (GitHub has no
  title/label mutations for them), have no URL, and are read-only in the editor.
- `startSession` needs `reposDir` pointing at local clones named after the repository and the local checkout must
  be a git repository; the worktree defaults to `<tmpdir>/opencode-github-kanban/<repo>-<number>-<slug>`.
  An existing directory is reused only when `git rev-parse --git-common-dir` confirms it is a worktree of that
  same repository; anything else is refused.
- The token must have `read:project` (and `project` to write); without it the panel shows the exact refresh command.
- The "Needs you" filter and the automation rules are local heuristics computed from the snapshot (PR
  checks/review, open blockers, status name keywords): auto-moves only apply when a Status option matches the
  keyword patterns, and session state comes from `ctx.session.get` polling. Alerts arrive through the RPC event
  while Desktop is running.
- Comments show the last 10 and posting is limited to issues/Pull Requests; merging requires an open linked PR
  (use `method: "MERGE" | "SQUASH" | "REBASE"` via RPC). Undo only covers the last single or bulk move.
- Sub-issue progress and `blockedBy` come from GitHub's `subIssuesSummary` / `issueDependenciesSummary` on Issue
  items; Pull Requests and drafts show neither. Every RPC method accepts an optional `board` key (`"Org/number"`)
  to target one of the configured boards.

## License

MIT
