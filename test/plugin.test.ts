import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf-8")

const manifest = read("../gui/plugin.toml")
const init = read("../gui/init.js")
const serverIndex = read("../src/index.ts")
const github = read("../src/github.ts")
const packageJson = JSON.parse(read("../package.json"))
const en = JSON.parse(read("../gui/locales/en.json"))
const pt = JSON.parse(read("../gui/locales/pt.json"))

test("manifest targets the desktop GUI plugin contract", () => {
  assert.match(manifest, /^id = "github-kanban"$/m)
  assert.match(manifest, /^name = "GitHub Kanban"$/m)
  assert.match(manifest, new RegExp(`^version = "${packageJson.version.replaceAll(".", "\\.")}"$`, "m"))
  assert.match(manifest, /^contract = "1\.21"$/m)
  assert.match(manifest, /^entry = "init\.js"$/m)
  assert.match(manifest, /^capabilities = \["server-rpc"\]$/m)
  assert.equal(packageJson.exports["./gui-experimental"], "./gui/plugin.toml")
  assert.equal(packageJson.exports["./rpc"], "./src/rpc.ts")
  assert.equal(packageJson.exports["."], "./src/index.ts")
  assert.ok(packageJson.files.includes("gui"))
  assert.ok(packageJson.files.includes("src"))
})

test("server part registers the RPC contract with the same id", () => {
  assert.ok(serverIndex.includes("Plugin.define("))
  assert.ok(serverIndex.includes('id: "github-kanban"'))
  assert.ok(serverIndex.includes("ctx.rpc.register(GitHubKanban"))
  assert.ok(serverIndex.includes('safeEmit("updated"'))
  assert.ok(serverIndex.includes("setInterval("))
  assert.ok(serverIndex.includes("syncIntervalSeconds"))
  assert.ok(serverIndex.includes("return () => {"))
})

test("github client reads gh token, calls the GraphQL API and updates single selects", () => {
  assert.ok(github.includes("https://api.github.com/graphql"))
  assert.ok(github.includes('execFile)') || github.includes('"auth", "token"'))
  assert.ok(github.includes("gh auth refresh -h github.com -s read:project -s project"))
  assert.ok(github.includes("updateProjectV2ItemFieldValue"))
  assert.ok(github.includes("singleSelectOptionId"))
  assert.ok(github.includes("organization(login: $owner)") || github.includes("organization("))
  assert.ok(github.includes("user(login: $owner)") || github.includes("user("))
  assert.ok(github.includes("read:project"))
})

test("GUI plugin is CommonJS and uses the window API", () => {
  assert.match(init, /require\("@opencode\/plugin"\)/)
  assert.match(init, /require\("@opencode\/ui"\)/)
  assert.match(init, /plugin\.defineWindow\(/)
  assert.match(init, /module\.exports =/)
  assert.equal(/from\s+["']@opencode\/plugin\/gui["']/.test(init), false)
  assert.equal(/solid-js|@opencode\/plugin\/gui/.test(init), false)
  assert.equal(/\.css\b|style\.ts/.test(init), false)
})

test("plugin contributes the panel, menu, slot and commands", () => {
  for (const method of ["AddPanel", "AddMenuItem", "AddSlot", "AddCommand"]) {
    assert.ok(init.includes(`ctx.${method}(`), `missing ctx.${method}`)
  }
  assert.ok(init.includes('at: "session.panel.end"'))
  assert.ok(init.includes('menu: "session.panel"'))
  assert.ok(init.includes("Layout.OpenPanel("))
  assert.ok(init.includes("Layout.PanelState("))
})

test("kanban board uses drag items and drop zones wired to the RPC", () => {
  assert.ok(init.includes("ui.dragItem("))
  assert.ok(init.includes("ui.dropZone("))
  assert.ok(init.includes("onDrop:"))
  assert.ok(init.includes("DRAG_GROUP"))
  assert.ok(init.includes('Server.RpcAsync(RPC_ID, "board"'))
  assert.ok(init.includes('Server.RpcAsync(RPC_ID, "setField"'))
  assert.ok(init.includes('field: "status"'))
  assert.ok(init.includes("scrollX: true"))
  assert.ok(init.includes("scrollY: true"))
})

test("card editor dialog edits title, status and labels through the RPC", () => {
  assert.ok(init.includes("ctx.AddDialog("))
  assert.ok(init.includes("ctx.CreateEditor("))
  assert.ok(init.includes('Dialog.Open('))
  assert.ok(init.includes('Dialog.Close()'))
  assert.ok(init.includes("ui.field("))
  assert.ok(init.includes("ui.select("))
  assert.ok(init.includes("ui.checkbox("))
  assert.ok(init.includes("openEditor(item.id)"))
  assert.ok(init.includes('callRpc("updateTitle"'))
  assert.ok(init.includes('callRpc("setLabels"'))
  assert.ok(init.includes('callRpc("createLabel"'))
  assert.ok(init.includes('callRpc("repoLabels"'))
  assert.ok(init.includes("labelIds: desiredIds"))
  assert.ok(init.includes("titleEditor.Version()"))
})

test("board filters by search, priority, label and assignee", () => {
  assert.ok(init.includes("function buildFilters(view)"))
  assert.ok(init.includes("function itemMatchesFilters(item)"))
  assert.ok(init.includes("function visibleItems()"))
  assert.ok(init.includes("function clearFilters()"))
  assert.ok(init.includes('ctx.CreateEditor("")'))
  assert.ok(init.includes("searchEditor.Changed"))
  assert.ok(init.includes('key: "filter-search"'))
  assert.ok(init.includes('key: "filter-priority"'))
  assert.ok(init.includes('key: "filter-label"'))
  assert.ok(init.includes('key: "filter-assignee"'))
  assert.ok(init.includes('key: "filter-clear"'))
  assert.ok(init.includes("buildBoard(view, boardOptions, visibleItems(), availableWidth)"))
  assert.ok(en["githubKanban.filterCount"].includes("{{shown}}"))
  assert.ok(en["githubKanban.filterCount"].includes("{{total}}"))
  assert.ok(pt["githubKanban.filterCount"].includes("{{shown}}"))
})

test("GUI subscribes to sync events and polls on the configured interval", () => {
  assert.ok(init.includes('Server.OnEvent("rpc.github-kanban."'))
  assert.ok(init.includes("task.delay(wait,"))
  assert.ok(init.includes("task.cancel(pollTimer)"))
  assert.ok(init.includes("ctx.options"))
  assert.ok(init.includes("syncIntervalSeconds"))
})

test("signal connections are disconnected on dispose", () => {
  assert.ok(init.includes("connections.push("))
  assert.ok(init.includes("connection.Disconnect()"))
  assert.ok(init.includes("ctx.Disposing.Connect("))
})

test("renders use memoized panels with semantic color tokens and ui.hex for GitHub colors", () => {
  assert.ok(init.includes("view.Memo("))
  assert.ok(init.includes('fill: "bg-base"'))
  assert.ok(init.includes('fill: "surface-1"'))
  assert.ok(init.includes('color: "text-strong"'))
  assert.ok(init.includes('hover: "surface-hover"'))
  assert.ok(init.includes("ui.hex(statusColor("))
})

test("locale catalogs have the same keys and interpolate placeholders", () => {
  const enKeys = Object.keys(en).sort()
  const ptKeys = Object.keys(pt).sort()
  assert.deepEqual(ptKeys, enKeys)
  assert.ok(enKeys.length > 20)
  for (const key of enKeys) {
    assert.equal(typeof en[key], "string")
    assert.equal(typeof pt[key], "string")
    assert.ok(en[key].length > 0)
    assert.ok(pt[key].length > 0)
  }
  assert.ok(en["githubKanban.movedDetail"].includes("{{title}}"))
  assert.ok(en["githubKanban.movedDetail"].includes("{{status}}"))
  assert.ok(en["githubKanban.syncedSeconds"].includes("{{seconds}}"))
  assert.ok(pt["githubKanban.movedDetail"].includes("{{title}}"))
})

test("copies orchestration prompts for an item and for the visible board", () => {
  assert.ok(init.includes("function itemPrompt("))
  assert.ok(init.includes("function boardPrompt("))
  assert.ok(init.includes("function copyItemPrompt("))
  assert.ok(init.includes("function copyEditorPrompt("))
  assert.ok(init.includes("System.CopyText("))
  assert.ok(init.includes('key: "card-copy"'))
  assert.ok(init.includes('key: "editor-copy"'))
  assert.ok(init.includes('key: "copy-board"'))
  assert.ok(init.includes('I18n.T("githubKanban.promptItem"'))
  assert.ok(init.includes('I18n.T("githubKanban.promptBoardRules")'))
  assert.ok(init.includes('I18n.T("githubKanban.promptBoardTools")'))
  for (const key of [
    "promptItem",
    "promptBoardTitle",
    "promptBoardRules",
    "promptBoardTools",
    "promptBoardStatusIds",
    "copyPrompt",
    "copyBoardPrompt",
    "promptCopied",
  ]) {
    assert.ok(en[`githubKanban.${key}`], `en missing ${key}`)
    assert.ok(pt[`githubKanban.${key}`], `pt missing ${key}`)
  }
  assert.ok(en["githubKanban.promptItem"].includes("orchestrator"))
  assert.ok(pt["githubKanban.promptItem"].includes("orquestrador"))
  assert.ok(en["githubKanban.promptItem"].includes("{{title}}"))
  assert.ok(en["githubKanban.promptItem"].includes("{{url}}"))
  assert.ok(en["githubKanban.promptBoardTitle"].includes("{{project}}"))
  assert.ok(pt["githubKanban.promptBoardStatusIds"].includes("{{ids}}"))
})

test("local icons are sanitized currentColor SVGs", () => {
  for (const icon of ["kanban", "refresh", "copy", "chevron-up", "chevron-down", "undo", "chevron-left", "chevron-right", "close"]) {
    const path = `../gui/icons/${icon}.svg`
    assert.ok(existsSync(fileURLToPath(new URL(path, import.meta.url))), `missing ${path}`)
    const svg = read(path)
    assert.ok(svg.includes("<svg"))
    assert.ok(svg.includes("viewBox="))
    assert.ok(svg.includes("currentColor"))
    assert.equal(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(svg), false)
    assert.equal(/<script/i.test(svg), false)
  }
})

test("first-wave editor controls edit fields, assign to me, show PR/CI and start sessions", () => {
  for (const token of [
    "updateField",
    "assignToMe",
    "startSession",
    "priority-select",
    "iteration-select",
    "start-date-field",
    "target-date-field",
    "assign-me",
    "start-session",
    "open-session",
    "Tabs.Open(",
    "changeField(",
    "assignToMe(",
    "startSession(",
    "prTone(",
    "editor-pr",
    "open-session",
  ]) {
    assert.ok(init.includes(token), `missing ${token}`)
  }
  for (const key of [
    "githubKanban.fieldPriority",
    "githubKanban.fieldIteration",
    "githubKanban.fieldStartDate",
    "githubKanban.fieldTargetDate",
    "githubKanban.assignToMe",
    "githubKanban.startSession",
    "githubKanban.openSession",
    "githubKanban.dateFormat",
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), `missing en ${key}`)
    assert.ok(Object.prototype.hasOwnProperty.call(pt, key), `missing pt ${key}`)
  }
})

test("server handles cache, generic field updates, assignment and sessions", () => {
  for (const token of [
    "restoreCache",
    "decodeBoard",
    "encodeBoard",
    "setIssueFieldValue",
    "updateItemFieldValue",
    "addAssigneesToContent",
    "ensureWorktree",
    "ctx.session.create",
    "ctx.session.prompt",
    "startSession",
    "assignToMe",
    "updateField",
  ]) {
    assert.ok(serverIndex.includes(token), `missing ${token}`)
  }
  for (const token of [
    "closedByPullRequestsReferences",
    "issueFields(first: 50)",
    "statusCheckRollup",
    "setIssueFieldValue",
    "addAssigneesToAssignable",
    "viewer",
  ]) {
    assert.ok(github.includes(token), `missing ${token}`)
  }
})

test("wave two adds sub-issues, readiness, saved filters and multi-board switching", () => {
  for (const token of [
    "needsYouReason(",
    "needsYouCount(",
    "isReady(",
    "applySavedFilters(",
    "rememberFilters(",
    "savePrefsNow(",
    "loadPrefs(",
    "PREFS_FILE",
    "ReadDataFileAsync",
    "WriteDataFileAsync",
    "filter-ready",
    "filter-needs-you",
    "board-select",
    "sub-progress",
    "ui.progressBar(",
    "subIssues",
    "blockedBy",
    "boardKey",
  ]) {
    assert.ok(init.includes(token), `missing ${token}`)
  }
  for (const token of [
    "subIssuesSummary",
    "issueDependenciesSummary",
    "toCount(",
  ]) {
    assert.ok(github.includes(token), `missing ${token}`)
  }
  for (const token of ["findState", "syncAll", "boards.map", "boardKey"]) {
    assert.ok(serverIndex.includes(token), `missing ${token}`)
  }
  for (const key of [
    "githubKanban.subIssues",
    "githubKanban.blocked",
    "githubKanban.needsYou",
    "githubKanban.filterReady",
    "githubKanban.filterReadyHelp",
    "githubKanban.filterNeedsYou",
    "githubKanban.boardLabel",
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), `missing en ${key}`)
    assert.ok(Object.prototype.hasOwnProperty.call(pt, key), `missing pt ${key}`)
  }
  assert.match(en["githubKanban.subIssues"], /\{\{done\}\}/)
  assert.match(en["githubKanban.subIssues"], /\{\{total\}\}/)
  assert.match(en["githubKanban.filterNeedsYou"], /\{\{count\}\}/)
  assert.match(pt["githubKanban.blocked"], /\{\{count\}\}/)
})

test("columns auto-fit the panel width, scroll horizontally and cards can be minimized", () => {
  for (const token of [
    "function columnWidth(count, available)",
    "COLUMN_MIN_WIDTH",
    "COLUMN_MAX_WIDTH",
    "COLUMN_GAP",
    "columns-scroll",
    "minH: 0",
    "scrollX: true",
    "contentWidth",
    "w: contentWidth",
    "buildBoard(view, options, items, availableWidth)",
    "buildColumn(view, option, items, width)",
    "props.width",
    "props.height",
    "minimizedCards",
    "function toggleMinimized(itemId)",
    "function setAllMinimized(minimized)",
    "function allMinimized(items)",
    'key: "filter-minimize"',
    'key: "card-minimize"',
    'key: "card-expand"',
    "CHEVRON_UP_ICON",
    "CHEVRON_DOWN_ICON",
    "minimized: Array.from(minimizedCards)",
  ]) {
    assert.ok(init.includes(token), `missing ${token}`)
  }
  for (const key of ["minimizeCard", "expandCard", "minimizeCards"]) {
    assert.ok(en[`githubKanban.${key}`], `en missing ${key}`)
    assert.ok(pt[`githubKanban.${key}`], `pt missing ${key}`)
  }
  assert.ok(init.includes("const rawWidth = props && typeof props.width === \"number\""))
})

test("labels picker in the editor starts closed and expands from a toggle row", () => {
  for (const token of [
    "labelsOpen: false",
    "edit.labelsOpen = false",
    "function toggleLabelsOpen()",
    'key: "labels-toggle"',
    'key: "labels-summary"',
    'key: "labels-chevron"',
    "labelsOpen = Boolean(edit.labelsOpen)",
    "if (labelsOpen) {",
    'I18n.T("githubKanban.labelsNone")',
    "toggleLabelsOpen()",
  ]) {
    assert.ok(init.includes(token), `missing ${token}`)
  }
  assert.ok(en["githubKanban.labelsNone"])
  assert.ok(pt["githubKanban.labelsNone"])
  // the labels list is rendered only inside the expanded branch
  const toggleIndex = init.indexOf('key: "labels-toggle"')
  const listIndex = init.indexOf('key: "labels-list"', toggleIndex)
  const expandGuard = init.indexOf("if (labelsOpen) {", toggleIndex)
  assert.ok(toggleIndex > 0 && listIndex > expandGuard, "labels list must be inside the expanded branch")
})

test("editor dialog uses a compact, content-sized layout", () => {
  for (const token of [
    'size: "tall"',
    'key: "block-meta"',
    'key: "editor-divider"',
    'ui.divider({ key: "editor-divider", w: "full" })',
    'ui.row({ key: "editor-session", align: "center", gap: 6, grow: 1, minW: 0 }',
    'key: "editor-save"',
  ]) {
    assert.ok(init.includes(token), `missing ${token}`)
  }
  const metaIndex = init.indexOf('key: "block-meta"')
  const statusIndex = init.indexOf('key: "block-status"', metaIndex)
  const priorityIndex = init.indexOf('key: "block-priority"', metaIndex)
  const iterationIndex = init.indexOf('key: "block-iteration"', metaIndex)
  assert.ok(statusIndex > metaIndex && priorityIndex > statusIndex && iterationIndex > priorityIndex)
  const footerIndex = init.indexOf('key: "editor-footer"')
  const sessionIndex = init.indexOf('key: "editor-session"', footerIndex)
  const saveIndex = init.indexOf('key: "editor-save"', footerIndex)
  assert.ok(footerIndex > 0 && sessionIndex > footerIndex && saveIndex > sessionIndex)
})

test("ships alerts, session badges, comments, merge, bulk moves, undo, shortcuts, metrics and views", () => {
  for (const token of [
    "function handleBoardEvent(",
    "Notifications.Notify(",
    "function toggleSelect(",
    "function bulkMove(",
    "function undoLast(",
    "function postComment(",
    "function mergePrNow(",
    "function buildList(",
    "function buildTimeline(",
    "function computeMetrics(",
    "function buildMetrics(",
    'key: "metrics"',
    'key: "view-select"',
    'key: "bulk-status"',
    'key: "undo"',
    "key: `card-select-",
    'key: "editor-merge"',
    'key: "block-comments"',
    'key: "comment-field"',
    'key: "comment-post"',
    'key: "session-busy"',
    'key: "session-outcome"',
    'key: "status-age"',
    "ageShort(",
    'callRpc("moveItems"',
    'callRpc("undoLast"',
    'callRpc("addComment"',
    'callRpc("mergePr"',
    'bind: "alt+f"',
    'bind: "alt+right"',
    'bind: "alt+left"',
  ]) {
    assert.ok(init.includes(token), `missing ${token}`)
  }
  for (const key of [
    "inStatus",
    "sessionWorking",
    "commentsTitle",
    "commentPost",
    "mergePr",
    "bulkMove",
    "undo",
    "metricDone",
    "viewList",
    "viewTimeline",
    "alertChecks",
  ]) {
    assert.ok(en[`githubKanban.${key}`], `en missing ${key}`)
    assert.ok(pt[`githubKanban.${key}`], `pt missing ${key}`)
  }
  assert.ok(en["githubKanban.promptBoardTools"].includes("moveItems"))
  assert.ok(pt["githubKanban.promptBoardTools"].includes("addComment"))
  assert.ok(init.includes("buildTimeline(view, visibleItems())"))
})

test("review hardening: transition-only auto-move, persisted alerts, merge confirm and guarded shortcuts", () => {
  const automation = read("../src/automation.ts")
  const cache = read("../src/cache.ts")
  for (const token of [
    "autoMoveTarget",
    "autoMoveSignalChanged",
    "isAutoMoveEligible",
    "followUpSignature",
    "followUpText",
  ]) {
    assert.ok(automation.includes(token), `automation missing ${token}`)
  }
  for (const token of ["enabled: panelVisible", "ConfirmAsync", "mergeConfirmTitle", "pendingStatus"]) {
    assert.ok(init.includes(token), `init missing ${token}`)
  }
  for (const token of [
    "CACHE_VERSION = 2",
    "normalizeItem",
    "persistMaps",
    "bumpMutation",
    "autoMoveTarget(before",
    "followUpText(reason",
    "expectedHeadOid",
    'safeEmit("alert"',
    'delivery: "queue"',
  ]) {
    assert.ok(serverIndex.includes(token) || cache.includes(token), `server missing ${token}`)
  }
  assert.equal(en["githubKanban.mergeConfirmTitle"], "Merge pull request")
  assert.equal(pt["githubKanban.mergeConfirmTitle"], "Integrar pull request")
  assert.ok(en["githubKanban.mergeConfirmBody"].includes("{{number}}"))
  assert.ok(pt["githubKanban.mergeConfirmBody"].includes("{{number}}"))
})

test("comments load on editor open, issueFields fall back and reused worktrees are validated", () => {
  const gui = init
  const github = read("../src/github.ts")
  const index = read("../src/index.ts")
  const worktree = read("../src/worktree.ts")
  for (const token of [
    "commentCache",
    "loadItemComments(item)",
    'callRpc("comments", { itemId })',
  ]) {
    assert.ok(gui.includes(token), `gui missing ${token}`)
  }
  assert.ok(github.includes("fetchItemComments"))
  assert.ok(github.includes("ITEM_COMMENTS_QUERY"))
  assert.ok(github.includes("comments {\n            totalCount\n          }"))
  assert.ok(github.includes("issueFields|IssueField"))
  assert.ok(index.includes('comments: async (input, _context) =>'))
  assert.ok(index.includes("fetchItemComments({ token, contentId: item.contentId"))
  assert.ok(worktree.includes("--git-common-dir"))
  assert.ok(worktree.includes("não pertence ao repositório"))
})

test("low hardening: clearing fields, status age from updatedAt, outcome labels and live-server guard", () => {
  for (const token of [
    "clearItemFieldValue",
    "deleteIssueFieldValue",
    "clearProjectV2ItemFieldValue",
    "deleteIssueFieldValue",
    "toTimestamp(",
    "statusUpdatedAt",
    "clearDateField(",
    "clear-start-date",
    "clear-target-date",
    "outcomeLabel(",
    "Server.IsLive",
  ]) {
    assert.ok(init.includes(token) || github.includes(token) || serverIndex.includes(token), `missing ${token}`)
  }
  for (const key of ["githubKanban.clearField", "githubKanban.outcomeDone", "githubKanban.outcomeFailed", "githubKanban.outcomeStopped"]) {
    assert.ok(en[key], `en missing ${key}`)
    assert.ok(pt[key], `pt missing ${key}`)
  }
})


test("columns page through the panel width and can be hidden", () => {
  for (const token of [
    "function pageColumns(delta)",
    "columnPageSize",
    "columnStart",
    'key: "column-pager"',
    'key: "columns-prev"',
    'key: "columns-next"',
    "columns-range",
    "columnsRange",
    "columnsPrev",
    "columnsNext",
    "CHEVRON_LEFT_ICON",
    "CHEVRON_RIGHT_ICON",
    "CLOSE_ICON",
    "hide-column-",
    "function hideColumn(optionId)",
    "function unhideColumn(optionId)",
    'key: "hidden-columns"',
    "hiddenColumns: Array.from(hiddenColumns)",
    "noVisibleColumns",
    'key: "no-columns"',
    "boardOptions",
    "windowOptions",
  ]) {
    assert.ok(init.includes(token), `init.js should include ${token}`)
  }
  for (const locale of [en, pt]) {
    for (const key of ["hideColumn", "showHiddenColumn", "columnsPrev", "columnsNext", "columnsRange", "noVisibleColumns"]) {
      assert.equal(typeof locale[`githubKanban.${key}`], "string", `missing githubKanban.${key}`)
    }
    for (const placeholder of ["{{from}}", "{{to}}", "{{total}}"]) {
      assert.ok(locale["githubKanban.columnsRange"].includes(placeholder), `columnsRange needs ${placeholder}`)
    }
  }
})
