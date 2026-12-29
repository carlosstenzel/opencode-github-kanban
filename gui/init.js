const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const RPC_ID = "github-kanban"
const PANEL_ID = "main"
const DRAG_GROUP = "github-kanban-card"
const KANBAN_ICON = "kanban"
const REFRESH_ICON = "refresh"
const COPY_ICON = "copy"
const CHEVRON_UP_ICON = "chevron-up"
const CHEVRON_DOWN_ICON = "chevron-down"
const UNDO_ICON = "undo"
const CHEVRON_LEFT_ICON = "chevron-left"
const CHEVRON_RIGHT_ICON = "chevron-right"
const CLOSE_ICON = "close"
const COLUMN_WIDTH = 280
const COLUMN_MIN_WIDTH = 180
const COLUMN_MAX_WIDTH = 420
const COLUMN_GAP = 10
const PANEL_H_PADDING = 20
const DEFAULT_POLL_SECONDS = 60
const MIN_POLL_SECONDS = 10
const MAX_POLL_SECONDS = 3600
const DIALOG_ID = "editor"
const LABEL_PALETTE = ["1f883d", "0969da", "8a63d2", "bf8700", "cf222e", "fb8f44", "d4a72c", "a475f9"]

const STATUS_COLORS = {
  GRAY: "#6e7781",
  BLUE: "#54aeff",
  GREEN: "#4ac26b",
  YELLOW: "#d4a72c",
  ORANGE: "#fb8f44",
  RED: "#ff8182",
  PINK: "#f778ba",
  PURPLE: "#a475f9",
}

function clip(text, max) {
  const value = String(text == null ? "" : text)
  const limit = max == null ? 80 : max
  return value.length > limit ? value.slice(0, limit - 1) + "…" : value
}

function statusColor(color) {
  const key = String(color || "").toUpperCase()
  return STATUS_COLORS[key] || "#8b949e"
}

function priorityTone(name) {
  const value = String(name || "").trim().toLowerCase()
  if (value === "urgent" || value === "urgente" || value === "p0") return "danger"
  if (value === "high" || value === "alta" || value === "p1") return "warning"
  if (value === "medium" || value === "média" || value === "media" || value === "p2") return "accent"
  return undefined
}

function labelColorFor(name) {
  const text = String(name || "").trim().toLowerCase()
  let hash = 0
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  return LABEL_PALETTE[hash % LABEL_PALETTE.length]
}

function shortRepo(repo) {
  const parts = String(repo || "").split("/")
  return parts[parts.length - 1] || ""
}

function columnWidth(count, available) {
  if (!count || count < 1) return COLUMN_WIDTH
  const total = Number(available)
  if (!Number.isFinite(total) || total <= 0) return COLUMN_WIDTH
  const usable = total - COLUMN_GAP * (count - 1)
  const fit = Math.floor(usable / count)
  if (!Number.isFinite(fit) || fit <= 0) return COLUMN_MIN_WIDTH
  if (fit < COLUMN_MIN_WIDTH) return COLUMN_MIN_WIDTH
  if (fit > COLUMN_MAX_WIDTH) return COLUMN_MAX_WIDTH
  return fit
}

function unwrapRpc(body) {
  if (body && typeof body === "object" && body.output && typeof body.output === "object") return body.output
  return body
}

function parsePayload(data) {
  try {
    const parsed = JSON.parse(String(data || ""))
    return parsed && typeof parsed.itemId === "string" ? parsed : null
  } catch (_) {
    return null
  }
}

function ageShort(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return "0m"
  const minutes = Math.floor(value / 60000)
  if (minutes < 60) return `${Math.max(1, minutes)}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

module.exports = plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService("Layout")
  const Server = ctx.GetService("Server")
  const System = ctx.GetService("System")
  const I18n = ctx.GetService("I18n")
  const Sessions = ctx.GetService("Sessions")
  const Toast = ctx.GetService("Toast")
  const Dialog = ctx.GetService("Dialog")
  const Tabs = ctx.GetService("Tabs")
  const App = ctx.GetService("App")
  const Notifications = ctx.GetService("Notifications")

  const changed = ctx.CreateSignal()
  const connections = []
  const titleEditor = ctx.CreateEditor("")
  const newLabelEditor = ctx.CreateEditor("")
  const searchEditor = ctx.CreateEditor("")
  const startDateEditor = ctx.CreateEditor("")
  const targetDateEditor = ctx.CreateEditor("")
  const commentEditor = ctx.CreateEditor("")
  const PREFS_FILE = "prefs.json"
  const filters = {
    query: "",
    priority: "",
    label: "",
    assignee: "",
    ready: false,
    needsYou: false,
  }

  let disposed = false
  let data = null
  let rpcError = ""
  let loaded = false
  let loading = false
  let refreshSeq = 0
  let pollTimer = null
  let selectedBoard = ""
  let prefsLoaded = false
  let prefs = { boards: {}, activeBoard: "" }
  let savePrefsTimer = null
  let filtersApplied = false
  const pendingItems = new Set()
  const pendingStatus = new Map()
  // Comments are not part of the periodic board snapshot (they cost too much);
  // they are loaded on editor open and cached per item id.
  const commentCache = new Map()
  const minimizedCards = new Set()
  const selectedItems = new Set()
  let viewMode = "board"
  let activeItemId = ""
  let columnStart = 0
  let columnPageSize = 1
  let columnMaxStart = 0
  const hiddenColumns = new Set()
  const edit = {
    itemId: "",
    selectedLabels: new Set(),
    repoLabels: [],
    repoLabelsLoading: false,
    repoLabelsError: "",
    busy: false,
    creating: false,
    starting: false,
    commenting: false,
    merging: false,
    labelsOpen: false,
    error: "",
    labelError: "",
    commentError: "",
    rev: 0,
  }

  function redraw() {
    if (!disposed) changed.Fire()
  }

  function connect(signal, callback) {
    if (!signal || typeof signal.Connect !== "function") return
    connections.push(signal.Connect(callback))
  }

  ctx.Disposing.Connect(() => {
    disposed = true
    if (pollTimer != null) {
      task.cancel(pollTimer)
      pollTimer = null
    }
    if (savePrefsTimer != null) {
      task.cancel(savePrefsTimer)
      savePrefsTimer = null
    }
    for (const connection of connections) {
      try {
        if (connection && typeof connection.Disconnect === "function") connection.Disconnect()
      } catch (_) {}
    }
    connections.length = 0
  })

  connect(titleEditor.Changed, () => {
    if (edit.itemId) redraw()
  })
  connect(newLabelEditor.Changed, () => {
    if (edit.itemId) redraw()
  })
  connect(startDateEditor.Changed, () => {
    if (edit.itemId) redraw()
  })
  connect(targetDateEditor.Changed, () => {
    if (edit.itemId) redraw()
  })
  connect(commentEditor.Changed, () => {
    if (edit.itemId) redraw()
  })
  connect(searchEditor.Changed, () => {
    filters.query = String(searchEditor.Text() || "")
    redraw()
    rememberFilters()
  })

  function currentFiltersSnapshot() {
    return {
      query: filters.query,
      priority: filters.priority,
      label: filters.label,
      assignee: filters.assignee,
      ready: Boolean(filters.ready),
      needsYou: Boolean(filters.needsYou),
      minimized: Array.from(minimizedCards),
      view: viewMode,
      hiddenColumns: Array.from(hiddenColumns),
    }
  }

  function applySavedFilters(boardKey) {
    const saved = boardKey && prefs && prefs.boards ? prefs.boards[boardKey] : null
    filters.query = saved && typeof saved.query === "string" ? saved.query : ""
    filters.priority = saved && typeof saved.priority === "string" ? saved.priority : ""
    filters.label = saved && typeof saved.label === "string" ? saved.label : ""
    filters.assignee = saved && typeof saved.assignee === "string" ? saved.assignee : ""
    filters.ready = Boolean(saved && saved.ready)
    filters.needsYou = Boolean(saved && saved.needsYou)
    minimizedCards.clear()
    const savedMinimized = saved && Array.isArray(saved.minimized) ? saved.minimized : []
    for (const id of savedMinimized) {
      if (typeof id === "string" && id) minimizedCards.add(id)
    }
    if (String(searchEditor.Text() || "") !== filters.query) searchEditor.SetText(filters.query)
    viewMode = saved && (saved.view === "list" || saved.view === "timeline") ? saved.view : "board"
    hiddenColumns.clear()
    const savedHidden = saved && Array.isArray(saved.hiddenColumns) ? saved.hiddenColumns : []
    for (const id of savedHidden) {
      if (typeof id === "string" && id) hiddenColumns.add(id)
    }
    columnStart = 0
  }

  function toggleMinimized(itemId) {
    if (!itemId) return
    if (minimizedCards.has(itemId)) minimizedCards.delete(itemId)
    else minimizedCards.add(itemId)
    redraw()
    rememberFilters()
  }

  function allMinimized(items) {
    const list = Array.isArray(items) ? items : []
    if (list.length === 0) return false
    return list.every((item) => minimizedCards.has(item.id))
  }

  function setAllMinimized(minimized) {
    const items = data && Array.isArray(data.items) ? data.items : []
    if (minimized) {
      for (const item of items) minimizedCards.add(item.id)
    } else {
      minimizedCards.clear()
    }
    redraw()
    rememberFilters()
  }

  async function savePrefsNow() {
    let changed = false
    if (data && data.boardKey && (!selectedBoard || data.boardKey === selectedBoard)) {
      prefs.boards[data.boardKey] = currentFiltersSnapshot()
      prefs.activeBoard = data.boardKey
      changed = true
    } else if (selectedBoard) {
      prefs.activeBoard = selectedBoard
      changed = true
    }
    if (!changed) return
    try {
      if (App && typeof App.WriteDataFileAsync === "function") {
        await App.WriteDataFileAsync(PREFS_FILE, JSON.stringify(prefs))
      }
    } catch (_) {}
  }

  function rememberFilters() {
    if (savePrefsTimer != null) {
      task.cancel(savePrefsTimer)
      savePrefsTimer = null
    }
    savePrefsTimer = task.delay(0.5, () => {
      savePrefsTimer = null
      task.spawn(async () => {
        await savePrefsNow()
      })
    })
  }

  async function loadPrefs() {
    try {
      if (App && typeof App.ReadDataFileAsync === "function") {
        const raw = await App.ReadDataFileAsync(PREFS_FILE)
        if (raw) {
          const parsed = JSON.parse(String(raw))
          if (parsed && typeof parsed === "object") {
            prefs = {
              boards: parsed.boards && typeof parsed.boards === "object" ? parsed.boards : {},
              activeBoard: typeof parsed.activeBoard === "string" ? parsed.activeBoard : "",
            }
          }
        }
      }
    } catch (_) {}
    prefsLoaded = true
    if (prefs.activeBoard && !selectedBoard) selectedBoard = prefs.activeBoard
    if (!filtersApplied) {
      applySavedFilters(selectedBoard)
      filtersApplied = true
    }
    redraw()
  }

  function localeId() {
    const locale = I18n.Locale()
    if (typeof locale === "string") return locale
    return locale && locale.id ? locale.id : ""
  }

  function pollSeconds() {
    const options = ctx.options && typeof ctx.options === "object" ? ctx.options : {}
    const raw = Number(options.syncIntervalSeconds)
    if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_POLL_SECONDS
    return Math.min(MAX_POLL_SECONDS, Math.max(MIN_POLL_SECONDS, Math.floor(raw)))
  }

  async function fetchBoard(refresh) {
    const seq = ++refreshSeq
    if (refresh) {
      loading = true
      redraw()
    }
    const boardInput = {}
    if (refresh) boardInput.refresh = true
    if (selectedBoard) boardInput.board = selectedBoard
    let response = null
    try {
      response = await Server.RpcAsync(RPC_ID, "board", boardInput)
    } catch (error) {
      if (seq !== refreshSeq) return
      loading = false
      rpcError = error && error.message ? String(error.message) : String(error)
      loaded = true
      redraw()
      return
    }
    if (disposed || seq !== refreshSeq) return
    loading = false
    if (response && response.ok && response.json) {
      data = unwrapRpc(response.json)
      if (data && Array.isArray(data.items) && pendingStatus.size > 0) {
        for (const item of data.items) {
          const pending = item ? pendingStatus.get(item.id) : null
          if (!pending) continue
          item.status = pending.status
          item.statusOptionId = pending.statusOptionId
        }
      }
      rpcError = ""
      if (data && data.boardKey) {
        const keys = Array.isArray(data.boards) ? data.boards.map((board) => board.key) : []
        const unknown = selectedBoard && keys.length > 0 && keys.indexOf(selectedBoard) < 0
        if (!selectedBoard || unknown) {
          const previous = selectedBoard
          selectedBoard = data.boardKey
          if (prefsLoaded && previous !== selectedBoard) applySavedFilters(selectedBoard)
        }
      }
    } else if (response && !response.ok) {
      const detail = response.error
        ? String(response.error)
        : response.text
          ? String(response.text).slice(0, 300)
          : "RPC error"
      rpcError = detail || "RPC error"
    } else {
      rpcError = "RPC returned no data"
    }
    loaded = true
    redraw()
  }

  function schedulePoll() {
    if (disposed) return
    if (pollTimer != null) {
      task.cancel(pollTimer)
      pollTimer = null
    }
    const base = pollSeconds()
    const healthy =
      loaded &&
      !!data &&
      !rpcError &&
      (!data.configured || !data.error || data.syncedAt > 0)
    const rateLimited = Boolean(data && data.errorCode === "RATE_LIMIT")
  const wait = healthy ? base : rateLimited ? Math.max(base, 300) : Math.min(base, 15)
    pollTimer = task.delay(wait, () => {
      pollTimer = null
      if (disposed) return
      task.spawn(async () => {
        await fetchBoard(false)
        schedulePoll()
      })
    })
  }

  function openItem(item) {
    if (!item || !item.url) return
    try {
      System.OpenExternal(item.url)
    } catch (_) {}
  }

  function moveItem(itemId, optionId) {
    if (!data || !itemId || !optionId) return
    const items = Array.isArray(data.items) ? data.items : []
    const options = Array.isArray(data.statusOptions) ? data.statusOptions : []
    const item = items.find((candidate) => candidate.id === itemId)
    const option = options.find((candidate) => candidate.id === optionId)
    if (!item || !option) return
    if (item.statusOptionId === optionId) return
    if (pendingItems.has(itemId)) return

    const previous = { status: item.status, statusOptionId: item.statusOptionId }
    item.status = option.name
    item.statusOptionId = option.id
    pendingItems.add(itemId)
    pendingStatus.set(itemId, { status: option.name, statusOptionId: option.id })
    redraw()

    task.spawn(async () => {
      const setFieldInput = { itemId, field: "status", optionId }
      if (selectedBoard) setFieldInput.board = selectedBoard
      let response = null
      try {
        response = await Server.RpcAsync(RPC_ID, "setField", setFieldInput)
      } catch (error) {
        response = { ok: false, error: error && error.message ? String(error.message) : String(error) }
      }
      pendingItems.delete(itemId)
      pendingStatus.delete(itemId)
      if (disposed) return
      if (response && response.ok) {
        Toast.Success(
          I18n.T("githubKanban.moved"),
          I18n.T("githubKanban.movedDetail", { title: clip(item.title, 60), status: option.name }),
        )
        task.spawn(async () => {
          await fetchBoard(false)
        })
      } else {
        item.status = previous.status
        item.statusOptionId = previous.statusOptionId
        const detail = response && response.error ? String(response.error) : ""
        Toast.Error(I18n.T("githubKanban.moveFailed"), detail || I18n.T("githubKanban.error"))
      }
      redraw()
    })
  }

  function handleDrop(event, optionId) {
    const payload = parsePayload(event && event.data)
    if (payload) moveItem(payload.itemId, optionId)
  }

  function alertBody(kind) {
    if (kind === "checks") return I18n.T("githubKanban.alertChecks")
    if (kind === "review") return I18n.T("githubKanban.alertReview")
    if (kind === "blocked") return I18n.T("githubKanban.alertBlocked")
    if (kind === "session") return I18n.T("githubKanban.alertSession")
    return I18n.T("githubKanban.alertStatus")
  }

  function handleBoardEvent(payload) {
    const events = Array.isArray(payload) ? payload : payload ? [payload] : []
    for (const event of events) {
      const type = event && event.type ? String(event.type) : ""
      if (type.indexOf("alert") < 0) continue
      const alert = event && event.data ? event.data : {}
      const kind = String(alert.kind || "")
      const title = alert.title ? String(alert.title) : I18n.T("githubKanban.title")
      const body = alert.message ? String(alert.message) : alertBody(kind)
      try {
        if (Notifications && typeof Notifications.Notify === "function") {
          Notifications.Notify({
            id: `github-kanban-${kind}-${alert.itemId || ""}`,
            title,
            body,
          })
        }
      } catch (_) {}
      try {
        Toast.Info(title, body)
      } catch (_) {}
    }
  }

  function toggleSelect(itemId, checked) {
    if (!itemId) return
    if (checked) selectedItems.add(itemId)
    else selectedItems.delete(itemId)
    redraw()
  }

  function clearSelection() {
    selectedItems.clear()
    redraw()
  }

  function bulkMove(optionId) {
    if (!optionId || selectedItems.size === 0) return
    const ids = Array.from(selectedItems)
    task.spawn(async () => {
      const result = await callRpc("moveItems", { itemIds: ids, optionId })
      if (disposed) return
      if (result.ok === false) {
        Toast.Error(I18n.T("githubKanban.moveFailed"), result.error ? String(result.error) : "")
        redraw()
        return
      }
      const movedCount = Number(result.moved || 0)
      Toast.Success(I18n.T("githubKanban.moved"), I18n.T("githubKanban.bulkMoved", { count: movedCount }))
      selectedItems.clear()
      redraw()
      task.spawn(async () => {
        await fetchBoard(false)
      })
    })
  }

  function undoLast() {
    task.spawn(async () => {
      const result = await callRpc("undoLast", {})
      if (disposed) return
      if (result.ok === false) {
        Toast.Error(I18n.T("githubKanban.undoFailed"), result.error ? String(result.error) : "")
        redraw()
        return
      }
      Toast.Success(
        I18n.T("githubKanban.undone"),
        I18n.T("githubKanban.bulkMoved", { count: Number(result.moved || 0) }),
      )
      redraw()
      task.spawn(async () => {
        await fetchBoard(false)
      })
    })
  }

  function loadItemComments(item) {
    if (!item) return
    const itemId = item.id
    task.spawn(async () => {
      const result = await callRpc("comments", { itemId })
      if (disposed || edit.itemId !== itemId) return
      if (result && result.ok !== false && Array.isArray(result.comments)) {
        commentCache.set(itemId, {
          comments: result.comments,
          count: Number(result.commentCount) || result.comments.length,
        })
        edit.rev += 1
        redraw()
      }
    })
  }

  function postComment(item) {
    if (!item || edit.commenting) return
    const body = String(commentEditor.Text() || "").trim()
    if (!body) {
      edit.commentError = I18n.T("githubKanban.commentEmpty")
      edit.rev += 1
      redraw()
      return
    }
    edit.commenting = true
    edit.commentError = ""
    edit.rev += 1
    redraw()
    task.spawn(async () => {
      const result = await callRpc("addComment", { itemId: item.id, body })
      if (disposed) return
      edit.commenting = false
      edit.rev += 1
      if (result.ok === false) {
        edit.commentError = result.error ? String(result.error) : I18n.T("githubKanban.error")
        redraw()
        return
      }
      if (result.comment) {
        const cached = commentCache.get(item.id)
        const list = cached && Array.isArray(cached.comments) ? cached.comments : Array.isArray(item.comments) ? item.comments : []
        const count = cached ? Number(cached.count) || 0 : Number(item.commentCount) || 0
        const next = list.concat([result.comment]).slice(-10)
        commentCache.set(item.id, { comments: next, count: count + 1 })
        item.comments = next
        item.commentCount = count + 1
      }
      commentEditor.SetText("")
      redraw()
    })
  }

  function mergePrNow(item) {
    if (!item || edit.merging || edit.busy) return
    task.spawn(async () => {
      let confirmed = false
      try {
        confirmed = await Dialog.ConfirmAsync({
          title: I18n.T("githubKanban.mergeConfirmTitle"),
          body: I18n.T("githubKanban.mergeConfirmBody", { number: item.prNumber || "" }),
          confirmLabel: I18n.T("githubKanban.mergePr"),
          cancelLabel: I18n.T("githubKanban.cancel"),
        })
      } catch (_) {
        confirmed = false
      }
      if (!confirmed || disposed) return
      edit.merging = true
      edit.error = ""
      edit.rev += 1
      redraw()
      const result = await callRpc("mergePr", { itemId: item.id })
      if (disposed) return
      edit.merging = false
      edit.rev += 1
      if (result.ok === false) {
        edit.error = result.error ? String(result.error) : I18n.T("githubKanban.mergeFailed")
        redraw()
        return
      }
      item.prState = "MERGED"
      Toast.Success(
        I18n.T("githubKanban.mergedTitle"),
        I18n.T("githubKanban.mergedDetail", { number: item.prNumber || "" }),
      )
      redraw()
      task.spawn(async () => {
        await fetchBoard(false)
      })
    })
  }

  function cycleActive(delta) {
    const list = visibleItems()
    if (list.length === 0) return
    let index = list.findIndex((item) => item.id === activeItemId)
    if (index < 0) index = delta > 0 ? -1 : 0
    index = (index + delta + list.length) % list.length
    activeItemId = list[index].id
    redraw()
  }

  function moveActive(delta) {
    const options = data && Array.isArray(data.statusOptions) ? data.statusOptions : []
    const item = activeItemId ? itemById(activeItemId) : null
    if (!item || options.length === 0) return
    const index = options.findIndex((option) => option.id === item.statusOptionId)
    if (index < 0) return
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= options.length) return
    const next = options[nextIndex]
    if (next) moveItem(item.id, next.id)
  }

  function ageLabel(syncedAt, now) {
    const seconds = Math.max(0, Math.floor((now - syncedAt) / 1000))
    if (seconds < 10) return I18n.T("githubKanban.syncedNow")
    if (seconds < 60) return I18n.T("githubKanban.syncedSeconds", { seconds })
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return I18n.T("githubKanban.syncedMinutes", { minutes })
    return I18n.T("githubKanban.syncedHours", { hours: Math.floor(minutes / 60) })
  }

  function retryButton(view, action) {
    return ui.button({
      key: "retry",
      text: I18n.T("githubKanban.retry"),
      size: "small",
      variant: "primary",
      onPress: view.Handler(() => action()),
    })
  }

  function messageBox(key, title, detail, extra) {
    const children = [
      ui.icon(KANBAN_ICON, { key: "icon", size: 28, color: "icon-weaker" }),
      ui.text(title, {
        key: "title",
        size: 13,
        weight: "semibold",
        color: "text-strong",
        textAlign: "center",
      }),
    ]
    if (detail) {
      children.push(
        ui.text(detail, {
          key: "detail",
          size: 12,
          color: "text-weak",
          textAlign: "center",
          wrap: true,
          maxLines: 8,
        }),
      )
    }
    for (const node of extra || []) children.push(node)
    return ui.col(
      {
        key,
        w: "full",
        grow: 1,
        align: "center",
        justify: "center",
        gap: 8,
        pad: 16,
      },
      children,
    )
  }

  function loadingView() {
    return ui.col(
      { key: "loading", w: "full", grow: 1, align: "center", justify: "center", gap: 8 },
      [
        ui.loader({ key: "loader", size: 18 }),
        ui.text(I18n.T("githubKanban.loading"), { key: "loading-text", size: 12, color: "text-muted" }),
      ],
    )
  }

  function unconfiguredBox(view) {
    const sample = JSON.stringify(
      {
        package: "/caminho/opencode-github-kanban",
        options: { org: "minha-org", project: 1, syncIntervalSeconds: 60 },
      },
      null,
      2,
    )
    return messageBox(
      "unconfigured",
      I18n.T("githubKanban.unconfiguredTitle"),
      I18n.T("githubKanban.unconfiguredBody"),
      [
        ui.box(
          {
            key: "sample",
            w: "full",
            pad: 8,
            radius: 8,
            fill: "surface-1",
            border: "border-weak",
            borderWidth: 1,
          },
          [
            ui.text(sample, {
              key: "sample-text",
              size: 11,
              mono: true,
              color: "text-weak",
              selectable: true,
              wrap: true,
            }),
          ],
        ),
        ui.text(I18n.T("githubKanban.unconfiguredHint"), {
          key: "hint",
          size: 12,
          color: "text-weaker",
          textAlign: "center",
          wrap: true,
        }),
        retryButton(view, () => fetchBoard(false)),
      ],
    )
  }

  function rpcDetail(response, fallback) {
    if (response && response.error) return String(response.error)
    if (response && response.text) return String(response.text).slice(0, 300)
    return fallback || I18n.T("githubKanban.error")
  }

  async function callRpc(method, input) {
    let payload = input || {}
    if (selectedBoard && method !== "repoLabels") payload = Object.assign({}, payload, { board: selectedBoard })
    let response = null
    try {
      response = await Server.RpcAsync(RPC_ID, method, payload)
    } catch (error) {
      return { ok: false, error: error && error.message ? String(error.message) : String(error) }
    }
    if (!response) return { ok: false, error: I18n.T("githubKanban.error") }
    if (!response.ok) return { ok: false, error: rpcDetail(response) }
    const result = unwrapRpc(response.json)
    if (!result || typeof result !== "object") return { ok: false, error: I18n.T("githubKanban.error") }
    if (result.ok === false) {
      return {
        ok: false,
        error: result.error ? String(result.error) : I18n.T("githubKanban.error"),
        errorCode: result.errorCode || "",
      }
    }
    return result
  }

  function itemById(itemId) {
    const items = data && Array.isArray(data.items) ? data.items : []
    return items.find((candidate) => candidate.id === itemId) || null
  }

  function openEditor(itemId) {
    const item = itemById(itemId)
    if (!item) return
    const labels = Array.isArray(item.labelDetails) ? item.labelDetails : []
    edit.itemId = itemId
    edit.selectedLabels = new Set(labels.map((label) => label.id).filter(Boolean))
    edit.repoLabels = labels.filter((label) => label && label.id).slice()
    edit.repoLabelsLoading = false
    edit.repoLabelsError = ""
    edit.busy = false
    edit.creating = false
    edit.starting = false
    edit.commenting = false
    edit.merging = false
    edit.commentError = ""
    edit.labelsOpen = false
    edit.error = ""
    edit.labelError = ""
    edit.rev += 1
    activeItemId = itemId
    titleEditor.SetText(item.title || "")
    newLabelEditor.SetText("")
    startDateEditor.SetText(item.startDate || "")
    targetDateEditor.SetText(item.targetDate || "")
    commentEditor.SetText("")
    Dialog.Open(DIALOG_ID, { itemId })
    redraw()
    loadEditorLabels(item.repo)
    loadItemComments(item)
  }

  function closeEditor() {
    try {
      Dialog.Close()
    } catch (_) {}
    edit.itemId = ""
    edit.starting = false
    edit.commenting = false
    edit.merging = false
    edit.commentError = ""
    edit.rev += 1
    redraw()
  }

  function isDateValue(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "").trim())
  }

  function openUrl(url) {
    if (!url) return
    try {
      System.OpenExternal(url)
    } catch (_) {}
  }

  function openSession(sessionId) {
    if (!sessionId) return
    try {
      if (Tabs && typeof Tabs.Open === "function") Tabs.Open({ sessionId })
    } catch (_) {}
  }

  function editorOverrides(item) {
    const labelsById = new Map()
    for (const label of edit.repoLabels) if (label && label.id) labelsById.set(label.id, label.name)
    for (const label of item.labelDetails || []) {
      if (label && label.id && !labelsById.has(label.id)) labelsById.set(label.id, label.name)
    }
    const labels = []
    for (const id of edit.selectedLabels) {
      const name = labelsById.get(id)
      if (name) labels.push(name)
    }
    const title = String(titleEditor.Text() || "").trim() || item.title
    const options = data && Array.isArray(data.statusOptions) ? data.statusOptions : []
    const statusOption = options.find((option) => option.id === item.statusOptionId)
    return {
      title,
      labels,
      status: statusOption ? statusOption.name : item.status,
    }
  }

  function prTone(item) {
    const checks = String((item && item.prChecks) || "").toUpperCase()
    const review = String((item && item.prReview) || "").toUpperCase()
    const state = String((item && item.prState) || "").toUpperCase()
    if (state === "MERGED") return "success"
    if (state === "CLOSED") return "danger"
    if (checks === "FAILURE" || checks === "ERROR" || review === "CHANGES_REQUESTED") return "danger"
    if (checks === "SUCCESS" && (review === "" || review === "APPROVED")) return "success"
    if (checks === "PENDING" || checks === "EXPECTED" || review === "REVIEW_REQUIRED") return "warning"
    return undefined
  }

  function loadEditorLabels(repo) {
    if (!repo) return
    const itemId = edit.itemId
    if (!itemId) return
    edit.repoLabelsLoading = true
    edit.repoLabelsError = ""
    redraw()
    task.spawn(async () => {
      const result = await callRpc("repoLabels", { repo })
      if (disposed || edit.itemId !== itemId) return
      edit.repoLabelsLoading = false
      if (result.ok === false || !Array.isArray(result.labels)) {
        edit.repoLabelsError = result.error ? String(result.error) : I18n.T("githubKanban.error")
        redraw()
        return
      }
      const merged = new Map()
      for (const label of result.labels) if (label && label.id) merged.set(label.id, label)
      const item = itemById(itemId)
      const local = item && Array.isArray(item.labelDetails) ? item.labelDetails : []
      for (const label of local) if (label && label.id && !merged.has(label.id)) merged.set(label.id, label)
      for (const label of edit.repoLabels) if (label && label.id && !merged.has(label.id)) merged.set(label.id, label)
      edit.repoLabels = Array.from(merged.values()).sort((a, b) =>
        String(a.name).localeCompare(String(b.name)),
      )
      redraw()
    })
  }

  function toggleLabelsOpen() {
    edit.labelsOpen = !edit.labelsOpen
    edit.rev += 1
    redraw()
  }

  function toggleLabel(labelId, checked) {
    if (!labelId) return
    if (checked) edit.selectedLabels.add(labelId)
    else edit.selectedLabels.delete(labelId)
    edit.labelError = ""
    edit.rev += 1
    redraw()
  }

  function saveEdit() {
    if (edit.busy) return
    const item = itemById(edit.itemId)
    if (!item) {
      closeEditor()
      return
    }
    if (!(item.kind !== "draft" && Boolean(item.contentId))) {
      closeEditor()
      return
    }
    const title = String(titleEditor.Text() || "").trim()
    const previousTitle = String(item.title || "")
    const previousIds = (item.labelDetails || [])
      .map((label) => label.id)
      .filter(Boolean)
      .sort()
    const desiredIds = Array.from(edit.selectedLabels)
      .filter(Boolean)
      .sort()
    const labelsChanged =
      previousIds.length !== desiredIds.length || previousIds.some((id, index) => id !== desiredIds[index])
    const titleChanged = title !== previousTitle.trim()
    const startDate = String(startDateEditor.Text() || "").trim()
    const targetDate = String(targetDateEditor.Text() || "").trim()
    const startChanged = startDate !== String(item.startDate || "")
    const targetChanged = targetDate !== String(item.targetDate || "")
    if (titleChanged && !title) {
      edit.error = I18n.T("githubKanban.titleRequired")
      redraw()
      return
    }
    if ((startChanged && !isDateValue(startDate)) || (targetChanged && !isDateValue(targetDate))) {
      edit.error = I18n.T("githubKanban.dateFormat")
      redraw()
      return
    }
    if (!titleChanged && !labelsChanged && !startChanged && !targetChanged) {
      closeEditor()
      return
    }
    edit.busy = true
    edit.error = ""
    redraw()
    task.spawn(async () => {
      let error = ""
      if (titleChanged) {
        const result = await callRpc("updateTitle", { itemId: item.id, title })
        if (result.ok === false) error = String(result.error || I18n.T("githubKanban.saveFailed"))
      }
      if (!error && labelsChanged) {
        const result = await callRpc("setLabels", { itemId: item.id, labelIds: desiredIds })
        if (result.ok === false) error = String(result.error || I18n.T("githubKanban.saveFailed"))
      }
      if (!error && startChanged) {
        const result = await callRpc("updateField", { itemId: item.id, field: "startDate", value: startDate })
        if (result.ok === false) error = String(result.error || I18n.T("githubKanban.saveFailed"))
      }
      if (!error && targetChanged) {
        const result = await callRpc("updateField", { itemId: item.id, field: "targetDate", value: targetDate })
        if (result.ok === false) error = String(result.error || I18n.T("githubKanban.saveFailed"))
      }
      if (disposed) return
      edit.busy = false
      if (error) {
        edit.error = error
        redraw()
        return
      }
      if (titleChanged) item.title = title
      if (labelsChanged) {
        const byId = new Map()
        for (const label of edit.repoLabels) if (label && label.id) byId.set(label.id, label)
        for (const label of item.labelDetails || []) if (label && label.id && !byId.has(label.id)) byId.set(label.id, label)
        const next = desiredIds.map((id) => byId.get(id)).filter(Boolean)
        item.labelDetails = next
        item.labels = next.map((label) => label.name)
      }
      if (startChanged) item.startDate = startDate
      if (targetChanged) item.targetDate = targetDate
      Toast.Success(
        I18n.T("githubKanban.saved"),
        I18n.T("githubKanban.savedDetail", { title: clip(item.title, 60) }),
      )
      closeEditor()
      task.spawn(async () => {
        await fetchBoard(false)
      })
    })
  }

  function createNewLabel() {
    if (edit.creating) return
    const name = String(newLabelEditor.Text() || "").trim()
    if (!name) {
      edit.labelError = I18n.T("githubKanban.labelNameRequired")
      redraw()
      return
    }
    if (!edit.itemId) return
    const itemId = edit.itemId
    edit.creating = true
    edit.labelError = ""
    edit.rev += 1
    redraw()
    task.spawn(async () => {
      const result = await callRpc("createLabel", {
        itemId,
        name,
        color: labelColorFor(name),
        description: "",
      })
      if (disposed || edit.itemId !== itemId) return
      edit.creating = false
      if (result.ok === false || !result.label) {
        edit.labelError = result.error ? String(result.error) : I18n.T("githubKanban.createLabelFailed")
        redraw()
        return
      }
      const label = result.label
      if (!edit.repoLabels.some((candidate) => candidate.id === label.id)) {
        edit.repoLabels = edit.repoLabels
          .concat([label])
          .sort((a, b) => String(a.name).localeCompare(String(b.name)))
      }
      edit.selectedLabels.add(label.id)
      const item = itemById(itemId)
      if (item) {
        const current = Array.isArray(item.labelDetails) ? item.labelDetails : []
        if (!current.some((candidate) => candidate.id === label.id)) {
          item.labelDetails = current.concat([label])
          item.labels = item.labelDetails.map((candidate) => candidate.name)
        }
      }
      newLabelEditor.SetText("")
      edit.rev += 1
      redraw()
    })
  }

  function buildEditorDialog(view, props) {
    const itemId = edit.itemId || (props && props.data && props.data.itemId) || ""
    const item = itemById(itemId)
    if (!item) {
      return ui.col(
        { key: "editor-root", w: "full", gap: 10, pad: 16, align: "center" },
        [
          ui.text(I18n.T("githubKanban.itemMissing"), {
            key: "item-missing",
            size: 13,
            color: "text-weak",
            textAlign: "center",
            wrap: true,
          }),
          ui.button({
            key: "item-missing-close",
            text: I18n.T("githubKanban.cancel"),
            size: "small",
            variant: "neutral",
            onPress: view.Handler(() => closeEditor()),
          }),
        ],
      )
    }
    const editable = item.kind !== "draft" && Boolean(item.contentId)
    const armed = !editable || edit.busy
    const options = data && Array.isArray(data.statusOptions) ? data.statusOptions : []
    const repo = shortRepo(item.repo)
    const reference = repo ? (item.number ? `${repo}#${item.number}` : repo) : ""
    const nowStamp = typeof System.Now === "function" ? System.Now() : Date.now()

    const children = [
      ui.row({ key: "editor-header", w: "full", align: "center", gap: 6 }, [
        ui.icon(KANBAN_ICON, { key: "editor-icon", size: 16, color: "icon-base" }),
        ui.text(reference || item.title || I18n.T("githubKanban.untitled"), {
          key: "editor-ref",
          size: 13,
          weight: "semibold",
          color: "text-strong",
          grow: 1,
          truncate: true,
        }),
        item.prUrl
          ? ui.pill({
              key: "editor-pr",
              text: `PR #${item.prNumber}`,
              ...(prTone(item) ? { tone: prTone(item) } : {}),
              onPress: view.Handler(() => openUrl(item.prUrl)),
            })
          : null,
        ui.iconButton({
          key: "editor-copy",
          icon: COPY_ICON,
          variant: "ghost",
          size: "small",
          label: I18n.T("githubKanban.copyPrompt"),
          help: I18n.T("githubKanban.copyPrompt"),
          onPress: view.Handler(() => copyEditorPrompt(item)),
        }),
        item.prId && String(item.prState || "").toUpperCase() === "OPEN"
          ? ui.button({
              key: "editor-merge",
              text: I18n.T("githubKanban.mergePr"),
              size: "small",
              variant: "primary",
              loading: edit.merging,
              disabled: edit.merging || edit.busy,
              onPress: view.Handler(() => mergePrNow(item)),
            })
          : null,
        item.url
          ? ui.button({
              key: "editor-open",
              text: I18n.T("githubKanban.openOnGitHub"),
              size: "small",
              variant: "ghost",
              onPress: view.Handler(() => openItem(item)),
            })
          : null,
      ].filter(Boolean)),
      ui.col({ key: "block-title", w: "full", gap: 4 }, [
        ui.text(I18n.T("githubKanban.fieldTitle"), {
          key: "block-title-label",
          size: 11,
          weight: "medium",
          color: "text-weak",
        }),
        ui.field({
          key: "title-field",
          editor: titleEditor,
          w: "full",
          multiline: true,
          disabled: armed,
          placeholder: I18n.T("githubKanban.fieldTitlePlaceholder"),
        }),
      ]),
      ui.row({ key: "block-meta", w: "full", gap: 10, align: "start" }, [
        ui.col({ key: "block-status", grow: 1, minW: 0, gap: 4 }, [
          ui.text(I18n.T("githubKanban.fieldStatus"), {
            key: "block-status-label",
            size: 11,
            weight: "medium",
            color: "text-weak",
          }),
          ui.select({
            key: "status-select",
            w: "full",
            value: item.statusOptionId || "",
            placeholder: I18n.T("githubKanban.fieldStatusPlaceholder"),
            options: options.map((option) => ({ value: option.id, label: option.name })),
            disabled: armed || pendingItems.has(item.id),
            onChange: view.Handler((event) => {
              const next = event && event.value ? String(event.value) : ""
              if (next && next !== item.statusOptionId) moveItem(item.id, next)
            }),
          }),
          item.statusSince > 0
            ? ui.text(
                I18n.T("githubKanban.inStatus", {
                  status: item.status || "",
                  age: ageShort(nowStamp - item.statusSince),
                }),
                { key: "status-age", size: 11, color: "text-weaker" },
              )
            : null,
        ].filter(Boolean)),
        data && Array.isArray(data.priorityOptions) && data.priorityOptions.length > 0
          ? ui.col({ key: "block-priority", grow: 1, minW: 0, gap: 4 }, [
              ui.text(I18n.T("githubKanban.fieldPriority"), {
                key: "block-priority-label",
                size: 11,
                weight: "medium",
                color: "text-weak",
              }),
              ui.select({
                key: "priority-select",
                w: "full",
                value: item.priorityOptionId || "",
                placeholder: I18n.T("githubKanban.fieldPriorityPlaceholder"),
                options: [{ value: "", label: I18n.T("githubKanban.clearField") }].concat(
                  data.priorityOptions.map((option) => ({ value: option.id, label: option.name })),
                ),
                disabled: armed,
                onChange: view.Handler((event) => {
                  const next = event && event.value ? String(event.value) : ""
                  if (next !== (item.priorityOptionId || "")) changeField(item.id, "priority", next)
                }),
              }),
            ])
          : null,
        data && Array.isArray(data.iterationOptions) && data.iterationOptions.length > 0
          ? ui.col({ key: "block-iteration", grow: 1, minW: 0, gap: 4 }, [
              ui.text(I18n.T("githubKanban.fieldIteration"), {
                key: "block-iteration-label",
                size: 11,
                weight: "medium",
                color: "text-weak",
              }),
              ui.select({
                key: "iteration-select",
                w: "full",
                value: item.iterationId || "",
                placeholder: I18n.T("githubKanban.fieldIterationPlaceholder"),
                options: [{ value: "", label: I18n.T("githubKanban.clearField") }].concat(
                  data.iterationOptions.map((option) => ({ value: option.id, label: option.name })),
                ),
                disabled: armed,
                onChange: view.Handler((event) => {
                  const next = event && event.value ? String(event.value) : ""
                  if (next !== (item.iterationId || "")) changeField(item.id, "iteration", next)
                }),
              }),
            ])
          : null,
      ].filter(Boolean)),
      data && (data.hasStartDate || data.hasTargetDate)
        ? ui.row(
            { key: "block-dates", w: "full", gap: 8, align: "start" },
            [
              data.hasStartDate
                ? ui.col({ key: "block-start-date", grow: 1, gap: 4 }, [
                    ui.text(I18n.T("githubKanban.fieldStartDate"), {
                      key: "block-start-date-label",
                      size: 11,
                      weight: "medium",
                      color: "text-weak",
                    }),
                    ui.row({ key: "start-date-row", w: "full", align: "center", gap: 6 }, [
                      ui.field({
                        key: "start-date-field",
                        editor: startDateEditor,
                        grow: 1,
                        placeholder: I18n.T("githubKanban.datePlaceholder"),
                        disabled: armed,
                      }),
                      String(startDateEditor.Text() || "").trim()
                        ? ui.button({
                            key: "clear-start-date",
                            text: I18n.T("githubKanban.clearField"),
                            size: "small",
                            variant: "ghost",
                            disabled: armed,
                            onPress: view.Handler(() => clearDateField("startDate")),
                          })
                        : null,
                    ].filter(Boolean)),
                  ])
                : null,
              data.hasTargetDate
                ? ui.col({ key: "block-target-date", grow: 1, gap: 4 }, [
                    ui.text(I18n.T("githubKanban.fieldTargetDate"), {
                      key: "block-target-date-label",
                      size: 11,
                      weight: "medium",
                      color: "text-weak",
                    }),
                    ui.row({ key: "target-date-row", w: "full", align: "center", gap: 6 }, [
                      ui.field({
                        key: "target-date-field",
                        editor: targetDateEditor,
                        grow: 1,
                        placeholder: I18n.T("githubKanban.datePlaceholder"),
                        disabled: armed,
                      }),
                      String(targetDateEditor.Text() || "").trim()
                        ? ui.button({
                            key: "clear-target-date",
                            text: I18n.T("githubKanban.clearField"),
                            size: "small",
                            variant: "ghost",
                            disabled: armed,
                            onPress: view.Handler(() => clearDateField("targetDate")),
                          })
                        : null,
                    ].filter(Boolean)),
                  ])
                : null,
            ].filter(Boolean),
          )
        : null,
      ui.row(
        {
          key: "block-assignees",
          w: "full",
          align: "center",
          gap: 6,
          px: 10,
          py: 6,
          radius: 8,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
        },
        [
          ui.text(
            Array.isArray(item.assignees) && item.assignees.length > 0
              ? I18n.T("githubKanban.assigneesValue", { names: item.assignees.join(", ") })
              : I18n.T("githubKanban.noAssignees"),
            { key: "assignees-text", size: 11, color: "text-weak", grow: 1, truncate: true },
          ),
          data && data.viewerLogin && !(Array.isArray(item.assignees) ? item.assignees : []).includes(data.viewerLogin)
            ? ui.button({
                key: "assign-me",
                text: I18n.T("githubKanban.assignToMe"),
                size: "small",
                variant: "neutral",
                disabled: armed,
                onPress: view.Handler(() => assignToMe(item)),
              })
            : null,
        ].filter(Boolean),
      ),
    ]

    const labelRows = []
    if (edit.repoLabelsLoading) {
      labelRows.push(
        ui.row({ key: "labels-loading", align: "center", gap: 6 }, [
          ui.loader({ key: "labels-loader", size: 14 }),
          ui.text(I18n.T("githubKanban.labelsLoading"), {
            key: "labels-loading-text",
            size: 11,
            color: "text-weak",
          }),
        ]),
      )
    } else if (edit.repoLabels.length === 0) {
      labelRows.push(
        ui.text(I18n.T("githubKanban.labelsEmpty"), {
          key: "labels-empty",
          size: 11,
          color: "text-weaker",
        }),
      )
    } else {
      for (const label of edit.repoLabels) {
        labelRows.push(
          ui.checkbox({
            key: `label-${label.id || label.name}`,
            w: "full",
            text: label.name,
            checked: edit.selectedLabels.has(label.id),
            disabled: armed,
            onChange: view.Handler((event) => toggleLabel(label.id, Boolean(event.checked))),
          }),
        )
      }
    }

    const selectedNames = []
    for (const label of edit.repoLabels) {
      if (label && edit.selectedLabels.has(label.id)) selectedNames.push(label.name)
    }
    for (const label of item.labelDetails || []) {
      if (
        label &&
        label.id &&
        edit.selectedLabels.has(label.id) &&
        !selectedNames.includes(label.name)
      ) {
        selectedNames.push(label.name)
      }
    }
    const labelsSummary =
      selectedNames.length > 0 ? selectedNames.join(", ") : I18n.T("githubKanban.labelsNone")
    const labelsOpen = Boolean(edit.labelsOpen)
    const labelBlock = [
      ui.row(
        {
          key: "labels-toggle",
          w: "full",
          align: "center",
          gap: 6,
          px: 8,
          py: 6,
          radius: 8,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          hover: "surface-hover",
          cursor: "pointer",
          role: "button",
          label: I18n.T("githubKanban.fieldLabels"),
          onPress: view.Handler(() => toggleLabelsOpen()),
        },
        [
          ui.text(I18n.T("githubKanban.fieldLabels"), {
            key: "block-labels-label",
            size: 11,
            weight: "medium",
            color: "text-weak",
          }),
          ui.text(labelsSummary, {
            key: "labels-summary",
            size: 11,
            color: "text-base",
            grow: 1,
            truncate: true,
          }),
          ui.icon(labelsOpen ? CHEVRON_UP_ICON : CHEVRON_DOWN_ICON, {
            key: "labels-chevron",
            size: 12,
            color: "icon-weaker",
          }),
        ],
      ),
    ]
    if (labelsOpen) {
      labelBlock.push(
        ui.col(
          {
            key: "labels-list",
            w: "full",
            gap: 2,
            pad: 6,
            maxH: 200,
            scrollY: true,
            fill: "surface-1",
            radius: 8,
            border: "border-weak",
            borderWidth: 1,
          },
          labelRows,
        ),
      )
      if (edit.repoLabelsError) {
        labelBlock.push(
          ui.text(edit.repoLabelsError, {
            key: "labels-error",
            size: 11,
            color: "status-danger",
            wrap: true,
          }),
        )
      }
      labelBlock.push(
        ui.row({ key: "new-label", w: "full", align: "center", gap: 6 }, [
          ui.field({
            key: "new-label-field",
            editor: newLabelEditor,
            grow: 1,
            placeholder: I18n.T("githubKanban.newLabelPlaceholder"),
            disabled: armed || edit.creating,
            onSubmit: view.Handler(() => createNewLabel()),
          }),
          ui.button({
            key: "new-label-button",
            text: I18n.T("githubKanban.createLabel"),
            size: "small",
            variant: "neutral",
            loading: edit.creating,
            disabled: armed || edit.creating,
            onPress: view.Handler(() => createNewLabel()),
          }),
        ]),
      )
      if (edit.labelError) {
        labelBlock.push(
          ui.text(edit.labelError, {
            key: "label-error",
            size: 11,
            color: "status-danger",
            wrap: true,
          }),
        )
      }
    }
    children.push(ui.col({ key: "block-labels", w: "full", gap: 4 }, labelBlock))

    if (item.kind !== "draft") {
      const commentList = []
      const cachedComments = commentCache.get(item.id)
      const itemComments = cachedComments && Array.isArray(cachedComments.comments)
        ? cachedComments.comments
        : Array.isArray(item.comments)
          ? item.comments
          : []
      if (itemComments.length === 0) {
        commentList.push(
          ui.text(I18n.T("githubKanban.commentsEmpty"), {
            key: "comments-empty",
            size: 11,
            color: "text-weaker",
          }),
        )
      } else {
        for (const comment of itemComments) {
          commentList.push(
            ui.col(
              {
                key: `comment-${comment.id || comment.createdAt}`,
                w: "full",
                gap: 2,
                px: 8,
                py: 6,
                radius: 8,
                fill: "surface-1",
                border: "border-weak",
                borderWidth: 1,
              },
              [
                ui.row({ key: "comment-head", w: "full", align: "center", gap: 6 }, [
                  ui.text(comment.author || "", {
                    key: "comment-author",
                    size: 11,
                    weight: "medium",
                    color: "text-base",
                    grow: 1,
                    truncate: true,
                  }),
                  ui.text(String(comment.createdAt || "").slice(0, 10), {
                    key: "comment-date",
                    size: 10,
                    color: "text-weaker",
                  }),
                ]),
                ui.text(comment.body || "", {
                  key: "comment-body",
                  size: 12,
                  color: "text-base",
                  wrap: true,
                  maxLines: 4,
                }),
              ],
            ),
          )
        }
      }
      const blockComments = [
        ui.text(
          I18n.T("githubKanban.commentsTitle", {
            count: cachedComments ? Number(cachedComments.count) || itemComments.length : item.commentCount || itemComments.length,
          }),
          { key: "comments-title", size: 11, weight: "medium", color: "text-weak" },
        ),
        ui.col({ key: "comment-list", w: "full", gap: 4, maxH: 220, scrollY: true }, commentList),
        ui.row({ key: "comment-row", w: "full", align: "center", gap: 6 }, [
          ui.field({
            key: "comment-field",
            editor: commentEditor,
            grow: 1,
            multiline: true,
            placeholder: I18n.T("githubKanban.commentPlaceholder"),
            disabled: armed || edit.commenting,
          }),
          ui.button({
            key: "comment-post",
            text: I18n.T("githubKanban.commentPost"),
            size: "small",
            variant: "neutral",
            loading: edit.commenting,
            disabled: armed || edit.commenting,
            onPress: view.Handler(() => postComment(item)),
          }),
        ]),
      ]
      if (edit.commentError) {
        blockComments.push(
          ui.text(edit.commentError, {
            key: "comment-error",
            size: 11,
            color: "status-danger",
            wrap: true,
          }),
        )
      }
      children.push(ui.col({ key: "block-comments", w: "full", gap: 4 }, blockComments))
    }

    if (!editable) {
      children.push(
        ui.text(I18n.T("githubKanban.readOnlyItem"), {
          key: "readonly-item",
          size: 11,
          color: "text-weaker",
          wrap: true,
        }),
      )
    }
    if (edit.error) {
      children.push(
        ui.box(
          { key: "save-error", w: "full", pad: 8, radius: 8, fill: "status-danger-bg" },
          [
            ui.text(edit.error, {
              key: "save-error-text",
              size: 12,
              color: "status-danger",
              wrap: true,
            }),
          ],
        ),
      )
    }
    const sessionButton = item.sessionId
      ? ui.button({
          key: "open-session",
          text: I18n.T("githubKanban.openSession"),
          size: "small",
          variant: "primary",
          onPress: view.Handler(() => openSession(item.sessionId)),
        })
      : ui.button({
          key: "start-session",
          text: I18n.T("githubKanban.startSession"),
          size: "small",
          variant: "primary",
          loading: edit.starting,
          disabled: armed || edit.starting,
          onPress: view.Handler(() => startSession(item)),
        })
    const sessionHint = item.sessionId
      ? I18n.T("githubKanban.sessionExists")
      : I18n.T("githubKanban.sessionHint")
    children.push(ui.divider({ key: "editor-divider", w: "full" }))
    children.push(
      ui.row(
        { key: "editor-footer", w: "full", align: "center", gap: 8 },
        [
          ui.row({ key: "editor-session", align: "center", gap: 6, grow: 1, minW: 0 }, [
            sessionButton,
            ui.text(sessionHint, {
              key: "session-hint",
              size: 11,
              color: "text-weak",
              grow: 1,
              truncate: true,
              help: sessionHint,
            }),
          ]),
          ui.button({
            key: "editor-cancel",
            text: I18n.T("githubKanban.cancel"),
            size: "small",
            variant: "neutral",
            disabled: edit.busy,
            onPress: view.Handler(() => closeEditor()),
          }),
          ui.button({
            key: "editor-save",
            text: I18n.T("githubKanban.save"),
            size: "small",
            variant: "primary",
            loading: edit.busy,
            disabled: armed,
            onPress: view.Handler(() => saveEdit()),
          }),
        ],
      ),
    )

    return ui.col({ key: "editor-root", w: "full", gap: 10, pad: 12 }, children)
  }

  function referenceOf(item) {
    const repo = shortRepo(item && item.repo)
    if (!repo) return ""
    return item.number ? `${repo}#${item.number}` : repo
  }

  function itemPrompt(item, override) {
    const values = override || {}
    const title = values.title || item.title || I18n.T("githubKanban.untitled")
    const labels = Array.isArray(values.labels)
      ? values.labels
      : Array.isArray(item.labels)
        ? item.labels
        : []
    const status =
      values.status !== undefined
        ? values.status
        : item.status
    return I18n.T("githubKanban.promptItem", {
      title,
      reference: referenceOf(item) || "-",
      url: item.url || "-",
      status: status || "-",
      priority: item.priority || "-",
      labels: labels.length > 0 ? labels.map((label) => `#${label}`).join(" ") : "-",
      targetDate: item.targetDate || "-",
      assignees: Array.isArray(item.assignees) && item.assignees.length > 0 ? item.assignees.join(", ") : "-",
    })
  }

  function copyPrompt(text) {
    if (!text) return
    try {
      System.CopyText(text)
      Toast.Success(I18n.T("githubKanban.promptCopied"), I18n.T("githubKanban.promptCopiedDetail"))
    } catch (error) {
      Toast.Error(
        I18n.T("githubKanban.copyFailed"),
        error && error.message ? String(error.message) : "",
      )
    }
  }

  function copyItemPrompt(item, override) {
    if (!item) return
    copyPrompt(itemPrompt(item, override))
  }

  function copyEditorPrompt(item) {
    if (!item) return
    copyItemPrompt(item, editorOverrides(item))
  }

  function changeField(itemId, field, value) {
    const item = itemById(itemId)
    if (!item) return
    const next = String(value ?? "")
    task.spawn(async () => {
      const result = await callRpc("updateField", { itemId: item.id, field, value: next })
      if (disposed) return
      if (result.ok === false) {
        Toast.Error(I18n.T("githubKanban.fieldFailed"), result.error ? String(result.error) : "")
        redraw()
        return
      }
      if (field === "priority") {
        const options = data && Array.isArray(data.priorityOptions) ? data.priorityOptions : []
        const option = options.find((candidate) => candidate.id === next)
        item.priority = option ? option.name : next === "" ? "" : item.priority
        item.priorityOptionId = next
      } else if (field === "iteration") {
        const options = data && Array.isArray(data.iterationOptions) ? data.iterationOptions : []
        const option = options.find((candidate) => candidate.id === next)
        item.iteration = option ? option.name : next === "" ? "" : item.iteration
        item.iterationId = next
      } else if (field === "startDate") {
        item.startDate = next
      } else if (field === "targetDate") {
        item.targetDate = next
      }
      redraw()
    })
  }

  function clearDateField(field) {
    const item = edit.itemId ? itemById(edit.itemId) : null
    if (!item) return
    if (field === "startDate") startDateEditor.SetText("")
    if (field === "targetDate") targetDateEditor.SetText("")
    changeField(item.id, field, "")
  }

  function assignToMe(item) {
    if (!item) return
    task.spawn(async () => {
      const result = await callRpc("assignToMe", { itemId: item.id })
      if (disposed) return
      if (result.ok === false) {
        Toast.Error(I18n.T("githubKanban.assignFailed"), result.error ? String(result.error) : "")
        return
      }
      const login = data && data.viewerLogin ? data.viewerLogin : ""
      if (login && !item.assignees.includes(login)) item.assignees = item.assignees.concat([login])
      redraw()
    })
  }

  function startSession(item) {
    if (!item || edit.starting) return
    edit.starting = true
    edit.error = ""
    edit.rev += 1
    redraw()
    task.spawn(async () => {
      const result = await callRpc("startSession", {
        itemId: item.id,
        prompt: itemPrompt(item, editorOverrides(item)),
      })
      if (disposed) return
      edit.starting = false
      edit.rev += 1
      if (result.ok === false) {
        edit.error = result.error ? String(result.error) : I18n.T("githubKanban.error")
        redraw()
        return
      }
      item.sessionId = result.sessionID || ""
      Toast.Success(
        I18n.T("githubKanban.sessionStarted"),
        I18n.T("githubKanban.sessionStartedDetail", { directory: result.directory || "" }),
      )
      closeEditor()
      openSession(item.sessionId)
      task.spawn(async () => {
        await fetchBoard(false)
      })
    })
  }

  function boardPrompt() {
    const options = data && Array.isArray(data.statusOptions) ? data.statusOptions : []
    const all = data && Array.isArray(data.items) ? data.items : []
    const items = visibleItems()
    const lines = [
      I18n.T("githubKanban.promptBoardTitle", {
        project: (data && data.projectTitle) || I18n.T("githubKanban.title"),
      }),
      I18n.T("githubKanban.promptBoardSubtitle", { shown: items.length, total: all.length }),
      "",
      I18n.T("githubKanban.promptBoardRules"),
      "",
      I18n.T("githubKanban.promptBoardStatusIds", {
        ids: options.map((option) => `${option.name}=${option.id}`).join(" · "),
      }),
      I18n.T("githubKanban.promptBoardTools"),
    ]
    for (const option of options) {
      const column = items.filter((item) => item.statusOptionId === option.id)
      lines.push("")
      lines.push(`## ${option.name} (${column.length})`)
      if (column.length === 0) {
        lines.push(I18n.T("githubKanban.promptBoardEmpty"))
        continue
      }
      for (const item of column) {
        const ref = referenceOf(item)
        const link = ref && item.url ? `[${ref}](${item.url})` : ref || item.url || ""
        const parts = []
        if (link) parts.push(link)
        parts.push(item.title || I18n.T("githubKanban.untitled"))
        const meta = []
        if (item.priority) meta.push(item.priority)
        if (Array.isArray(item.labels) && item.labels.length > 0) {
          meta.push(item.labels.map((label) => `#${label}`).join(" "))
        }
        if (item.targetDate) meta.push(I18n.T("githubKanban.promptBoardDue", { date: item.targetDate }))
        let line = `- ${parts.join(" — ")}`
        if (meta.length > 0) line += ` (${meta.join(" · ")})`
        if (item.id) line += ` · id ${item.id}`
        lines.push(line)
      }
    }
    return lines.join("\n")
  }

  function outcomeLabel(outcome) {
    const raw = String(outcome || "")
    if (/success|complete|done|finish/i.test(raw)) return I18n.T("githubKanban.outcomeDone")
    if (/fail|error/i.test(raw)) return I18n.T("githubKanban.outcomeFailed")
    if (/cancel|interrupt|abort|stop/i.test(raw)) return I18n.T("githubKanban.outcomeStopped")
    return raw
  }

  function buildCard(view, item) {
    const pending = pendingItems.has(item.id)
    const title = item.title || I18n.T("githubKanban.untitled")

    if (minimizedCards.has(item.id)) {
      const miniRow = [
        ui.text(title, {
          key: "title",
          size: 12,
          weight: "medium",
          lineHeight: 16,
          color: "text-strong",
          grow: 1,
          truncate: true,
        }),
      ]
      if (item.priority) {
        const tone = priorityTone(item.priority)
        const pillProps = { key: "priority", text: item.priority }
        if (tone) pillProps.tone = tone
        miniRow.push(ui.pill(pillProps))
      }
      miniRow.push(
        ui.iconButton({
          key: "card-expand",
          icon: CHEVRON_DOWN_ICON,
          variant: "ghost",
          size: "small",
          label: I18n.T("githubKanban.expandCard"),
          help: I18n.T("githubKanban.expandCard"),
          onPress: view.Handler(() => toggleMinimized(item.id)),
        }),
      )
      const mini = ui.col(
        {
          key: "card",
          w: "full",
          px: 8,
          py: 4,
          radius: 6,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          hover: "surface-hover",
          cursor: "pointer",
          role: "button",
          label: title,
          opacity: pending ? 0.55 : 1,
          onPress: view.Handler(() => openEditor(item.id)),
        },
        [ui.row({ key: "card-mini", w: "full", align: "center", gap: 4 }, miniRow)],
      )
      return ui.dragItem(
        {
          key: `drag-${item.id}`,
          group: DRAG_GROUP,
          data: JSON.stringify({ itemId: item.id }),
          label: clip(title, 60),
          w: "full",
          cursor: "grab",
          help: title,
        },
        [mini],
      )
    }

    const children = [
      ui.text(title, {
        key: "title",
        size: 12,
        weight: "medium",
        lineHeight: 16,
        color: "text-strong",
        wrap: true,
        maxLines: 3,
      }),
    ]

    const meta = [
      ui.checkbox({
        key: `card-select-${item.id}`,
        text: "",
        checked: selectedItems.has(item.id),
        onChange: view.Handler((event) => toggleSelect(item.id, Boolean(event && event.checked))),
      }),
    ]
    const repo = shortRepo(item.repo)
    const reference = repo ? (item.number ? `${repo}#${item.number}` : repo) : ""
    if (reference) {
      meta.push(
        ui.text(reference, {
          key: "ref",
          size: 11,
          lineHeight: 14,
          color: "text-weaker",
          grow: 1,
          truncate: true,
        }),
      )
    }
    if (item.priority) {
      const tone = priorityTone(item.priority)
      const pillProps = { key: "priority", text: item.priority }
      if (tone) pillProps.tone = tone
      meta.push(ui.pill(pillProps))
    }
    if (item.prNumber) {
      const tone = prTone(item)
      const pillProps = {
        key: "pr",
        text: `PR #${item.prNumber}`,
        onPress: view.Handler(() => openUrl(item.prUrl)),
      }
      if (tone) pillProps.tone = tone
      meta.push(ui.pill(pillProps))
    }
    if (item.subTotal > 0) {
      const pillProps = {
        key: "sub",
        text: I18n.T("githubKanban.subIssues", { done: item.subCompleted, total: item.subTotal }),
      }
      if (item.subCompleted >= item.subTotal) pillProps.tone = "success"
      meta.push(ui.pill(pillProps))
    }
    if (item.blockedBy > 0) {
      meta.push(
        ui.pill({
          key: "blocked",
          text: I18n.T("githubKanban.blocked", { count: item.blockedBy }),
          tone: "warning",
        }),
      )
    }
    if (needsYouReason(item)) {
      meta.push(ui.pill({ key: "needs-you", text: I18n.T("githubKanban.needsYou"), tone: "danger" }))
    }
    if (item.sessionId && item.sessionBusy) {
      meta.push(ui.pill({ key: "session-busy", text: I18n.T("githubKanban.sessionWorking"), tone: "accent" }))
    } else if (item.sessionId && item.sessionOutcome) {
      const outcome = String(item.sessionOutcome)
      const outcomeTone = /fail|error/i.test(outcome)
        ? "danger"
        : /success|complete|done/i.test(outcome)
          ? "success"
          : "warning"
      meta.push(ui.pill({ key: "session-outcome", text: outcomeLabel(outcome), tone: outcomeTone }))
    }
    meta.push(
      ui.iconButton({
        key: "card-copy",
        icon: COPY_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.copyPrompt"),
        help: I18n.T("githubKanban.copyPrompt"),
        onPress: view.Handler(() => copyItemPrompt(item)),
      }),
    )
    meta.push(
      ui.iconButton({
        key: "card-minimize",
        icon: CHEVRON_UP_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.minimizeCard"),
        help: I18n.T("githubKanban.minimizeCard"),
        onPress: view.Handler(() => toggleMinimized(item.id)),
      }),
    )
    if (meta.length > 0) {
      children.push(ui.row({ key: "meta", w: "full", align: "center", gap: 4 }, meta))
    }
    if (item.subTotal > 0) {
      children.push(
        ui.progressBar({
          key: "sub-progress",
          w: "full",
          height: 4,
          value: item.subCompleted,
          max: item.subTotal,
          tone: item.subCompleted >= item.subTotal ? "success" : "accent",
        }),
      )
    }
    if (Array.isArray(item.labels) && item.labels.length > 0) {
      children.push(
        ui.text(
          item.labels
            .map((label) => `#${label}`)
            .join("  "),
          { key: "labels", size: 11, color: "text-weak", truncate: true },
        ),
      )
    }
    if (item.targetDate) {
      children.push(
        ui.text(I18n.T("githubKanban.target", { date: item.targetDate }), {
          key: "target",
          size: 11,
          color: "text-weaker",
          truncate: true,
        }),
      )
    }
    if (item.statusSince > 0) {
      const nowStamp = typeof System.Now === "function" ? System.Now() : Date.now()
      children.push(
        ui.text(
          I18n.T("githubKanban.inStatus", {
            status: item.status || "",
            age: ageShort(nowStamp - item.statusSince),
          }),
          { key: "status-age", size: 11, color: "text-weaker", truncate: true },
        ),
      )
    }

    const card = ui.col(
      {
        key: "card",
        w: "full",
        pad: 8,
        gap: 4,
        radius: 8,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
        hover: "surface-hover",
        cursor: "pointer",
        role: "button",
        label: title,
        selected: activeItemId === item.id,
        opacity: pending ? 0.55 : 1,
        onPress: view.Handler(() => openEditor(item.id)),
      },
      children,
    )

    return ui.dragItem(
      {
        key: `drag-${item.id}`,
        group: DRAG_GROUP,
        data: JSON.stringify({ itemId: item.id }),
        label: clip(title, 60),
        w: "full",
        cursor: "grab",
        help: title,
      },
      [card],
    )
  }

  function sortPriority(a, b) {
    const rank = { urgent: 0, high: 1, medium: 2, low: 3 }
    const ra = Object.prototype.hasOwnProperty.call(rank, String(a).toLowerCase())
      ? rank[String(a).toLowerCase()]
      : 9
    const rb = Object.prototype.hasOwnProperty.call(rank, String(b).toLowerCase())
      ? rank[String(b).toLowerCase()]
      : 9
    if (ra !== rb) return ra - rb
    return String(a).localeCompare(String(b))
  }

  function uniqueValues(values, compare) {
    const seen = new Set()
    const out = []
    for (const value of values) {
      const text = String(value == null ? "" : value).trim()
      if (!text || seen.has(text)) continue
      seen.add(text)
      out.push(text)
    }
    return out.sort(compare || ((a, b) => a.localeCompare(b)))
  }

  function needsYouReason(item) {
    if (!item) return ""
    if (item.prNumber && (item.prChecks === "FAILURE" || item.prChecks === "ERROR")) return "checks"
    if (item.prNumber && item.prReview === "CHANGES_REQUESTED") return "review"
    if (typeof item.blockedBy === "number" && item.blockedBy > 0) return "blocked"
    if (/review|revis|aguardando|waiting|approv|aprova|bloquead|blocked/i.test(String(item.status || ""))) {
      return "status"
    }
    return ""
  }

  function needsYouCount(items) {
    const list = Array.isArray(items) ? items : data && Array.isArray(data.items) ? data.items : []
    return list.filter((item) => Boolean(needsYouReason(item))).length
  }

  function isReady(item) {
    if (!item) return false
    if (typeof item.blockedBy === "number" && item.blockedBy > 0) return false
    if (typeof item.subTotal === "number" && item.subTotal > 0 && item.subCompleted < item.subTotal) {
      return false
    }
    return true
  }

  function activeFilters() {
    return Boolean(
      filters.query.trim() ||
        filters.priority ||
        filters.label ||
        filters.assignee ||
        filters.ready ||
        filters.needsYou,
    )
  }

  function clearFilters() {
    filters.query = ""
    filters.priority = ""
    filters.label = ""
    filters.assignee = ""
    filters.ready = false
    filters.needsYou = false
    searchEditor.SetText("")
    redraw()
    rememberFilters()
  }

  function itemMatchesFilters(item) {
    const query = filters.query.trim().toLowerCase()
    if (query) {
      const haystack = [
        item.title,
        item.repo,
        item.number ? `#${item.number}` : "",
        item.number ? String(item.number) : "",
        item.status,
        item.priority,
        Array.isArray(item.labels) ? item.labels.join(" ") : "",
        Array.isArray(item.assignees) ? item.assignees.join(" ") : "",
      ]
        .join(" ")
        .toLowerCase()
      if (!haystack.includes(query)) return false
    }
    if (filters.priority && item.priority !== filters.priority) return false
    if (filters.label && !(Array.isArray(item.labels) && item.labels.includes(filters.label))) return false
    if (filters.assignee && !(Array.isArray(item.assignees) && item.assignees.includes(filters.assignee))) {
      return false
    }
    if (filters.ready && !isReady(item)) return false
    if (filters.needsYou && !needsYouReason(item)) return false
    return true
  }

  function visibleItems() {
    const items = data && Array.isArray(data.items) ? data.items : []
    return items.filter(itemMatchesFilters)
  }

  function buildFilters(view) {
    const items = data && Array.isArray(data.items) ? data.items : []
    const priorities = uniqueValues(
      items.map((item) => item.priority),
      sortPriority,
    )
    const labels = uniqueValues(
      items.flatMap((item) => (Array.isArray(item.labels) ? item.labels : [])),
    )
    const assignees = uniqueValues(
      items.flatMap((item) => (Array.isArray(item.assignees) ? item.assignees : [])),
    )
    const children = [
      ui.field({
        key: "filter-search",
        editor: searchEditor,
        grow: 1,
        size: "small",
        placeholder: I18n.T("githubKanban.filterSearchPlaceholder"),
      }),
      ui.select({
        key: "view-select",
        w: 130,
        value: viewMode,
        placeholder: I18n.T("githubKanban.viewLabel"),
        options: [
          { value: "board", label: I18n.T("githubKanban.viewBoard") },
          { value: "list", label: I18n.T("githubKanban.viewList") },
          { value: "timeline", label: I18n.T("githubKanban.viewTimeline") },
        ],
        onChange: view.Handler((event) => {
          const next = event && event.value ? String(event.value) : "board"
          viewMode = next === "list" || next === "timeline" ? next : "board"
          redraw()
          rememberFilters()
        }),
      }),
      ui.select({
        key: "filter-priority",
        w: 160,
        value: filters.priority,
        placeholder: I18n.T("githubKanban.filterPriority"),
        options: [{ value: "", label: I18n.T("githubKanban.filterAllPriorities") }].concat(
          priorities.map((priority) => ({ value: priority, label: priority })),
        ),
        onChange: view.Handler((event) => {
          filters.priority = event && event.value ? String(event.value) : ""
          redraw()
          rememberFilters()
        }),
      }),
    ]
    if (labels.length > 0) {
      children.push(
        ui.select({
          key: "filter-label",
          w: 160,
          value: filters.label,
          placeholder: I18n.T("githubKanban.filterLabel"),
          options: [{ value: "", label: I18n.T("githubKanban.filterAllLabels") }].concat(
            labels.map((label) => ({ value: label, label })),
          ),
          onChange: view.Handler((event) => {
            filters.label = event && event.value ? String(event.value) : ""
            redraw()
            rememberFilters()
          }),
        }),
      )
    }
    if (assignees.length > 0) {
      children.push(
        ui.select({
          key: "filter-assignee",
          w: 160,
          value: filters.assignee,
          placeholder: I18n.T("githubKanban.filterAssignee"),
          options: [{ value: "", label: I18n.T("githubKanban.filterAllAssignees") }].concat(
            assignees.map((assignee) => ({ value: assignee, label: assignee })),
          ),
          onChange: view.Handler((event) => {
            filters.assignee = event && event.value ? String(event.value) : ""
            redraw()
            rememberFilters()
          }),
        }),
      )
    }
    if (hiddenColumns.size > 0) {
      const hiddenOptions = (data && Array.isArray(data.statusOptions) ? data.statusOptions : []).filter(
        (option) => hiddenColumns.has(option.id),
      )
      children.push(
        ui.select({
          key: "hidden-columns",
          w: 180,
          value: "",
          placeholder: I18n.T("githubKanban.showHiddenColumn"),
          options: hiddenOptions.map((option) => ({ value: option.id, label: option.name })),
          onChange: view.Handler((event) => {
            const next = event && event.value ? String(event.value) : ""
            if (next) unhideColumn(next)
          }),
        }),
      )
    }
    children.push(
      ui.checkbox({
        key: "filter-minimize",
        text: I18n.T("githubKanban.minimizeCards"),
        checked: allMinimized(visibleItems()),
        onChange: view.Handler((event) => setAllMinimized(Boolean(event && event.checked))),
      }),
    )
    children.push(
      ui.checkbox({
        key: "filter-ready",
        text: I18n.T("githubKanban.filterReady"),
        help: I18n.T("githubKanban.filterReadyHelp"),
        checked: Boolean(filters.ready),
        onChange: view.Handler((event) => {
          filters.ready = Boolean(event && event.checked)
          redraw()
          rememberFilters()
        }),
      }),
    )
    children.push(
      ui.checkbox({
        key: "filter-needs-you",
        text: I18n.T("githubKanban.filterNeedsYou", { count: needsYouCount() }),
        checked: Boolean(filters.needsYou),
        onChange: view.Handler((event) => {
          filters.needsYou = Boolean(event && event.checked)
          redraw()
          rememberFilters()
        }),
      }),
    )
    if (activeFilters()) {
      children.push(
        ui.text(
          I18n.T("githubKanban.filterCount", {
            shown: visibleItems().length,
            total: items.length,
          }),
          { key: "filter-count", size: 11, color: "text-weaker" },
        ),
      )
      children.push(
        ui.button({
          key: "filter-clear",
          text: I18n.T("githubKanban.filterClear"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => clearFilters()),
        }),
      )
    }
    const filterRow = ui.row(
      { key: "filters", w: "full", align: "center", gap: 6, wrap: true },
      children,
    )
    if (selectedItems.size === 0) return filterRow
    const bulkOptions = data && Array.isArray(data.statusOptions) ? data.statusOptions : []
    return ui.col({ key: "filters-wrap", w: "full", gap: 6 }, [
      filterRow,
      ui.row({ key: "bulk-bar", w: "full", align: "center", gap: 6, wrap: true }, [
        ui.text(I18n.T("githubKanban.bulkSelected", { count: selectedItems.size }), {
          key: "bulk-count",
          size: 11,
          color: "text-weak",
        }),
        ui.select({
          key: "bulk-status",
          w: 180,
          value: "",
          placeholder: I18n.T("githubKanban.bulkMove"),
          options: bulkOptions.map((option) => ({ value: option.id, label: option.name })),
          onChange: view.Handler((event) => {
            const next = event && event.value ? String(event.value) : ""
            if (next) bulkMove(next)
          }),
        }),
        ui.button({
          key: "bulk-clear",
          text: I18n.T("githubKanban.bulkClear"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => clearSelection()),
        }),
      ]),
    ])
  }

  function buildList(view, items) {
    const list = Array.isArray(items) ? items : []
    const rows = list.map((item) => {
      const title = item.title || I18n.T("githubKanban.untitled")
      const rowChildren = [
        ui.text(title, {
          key: "list-title",
          size: 12,
          weight: "medium",
          color: "text-strong",
          grow: 1,
          truncate: true,
        }),
        ui.text(item.status || "", { key: "list-status", size: 11, color: "text-weak" }),
      ]
      if (item.priority) {
        const tone = priorityTone(item.priority)
        const pillProps = { key: "list-priority", text: item.priority }
        if (tone) pillProps.tone = tone
        rowChildren.push(ui.pill(pillProps))
      }
      if (item.targetDate) {
        rowChildren.push(
          ui.text(item.targetDate, { key: "list-target", size: 11, color: "text-weaker" }),
        )
      }
      return ui.row(
        {
          key: `list-${item.id}`,
          w: "full",
          align: "center",
          gap: 8,
          px: 8,
          py: 6,
          radius: 6,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          hover: "surface-hover",
          cursor: "pointer",
          role: "button",
          label: title,
          selected: activeItemId === item.id,
          onPress: view.Handler(() => openEditor(item.id)),
        },
        rowChildren,
      )
    })
    return ui.col(
      { key: "list-view", w: "full", grow: 1, minH: 0, gap: 4, scrollY: true },
      rows.length > 0
        ? rows
        : [
            ui.text(
              I18n.T(activeFilters() ? "githubKanban.filterEmpty" : "githubKanban.emptyColumn"),
              { key: "list-empty", size: 11, color: "text-weaker" },
            ),
          ],
    )
  }

  function buildTimeline(view, items) {
    const list = Array.isArray(items) ? items.slice() : []
    list.sort((a, b) =>
      String(a.targetDate || a.startDate || "9999").localeCompare(
        String(b.targetDate || b.startDate || "9999"),
      ),
    )
    const rows = list.map((item) => {
      const title = item.title || I18n.T("githubKanban.untitled")
      return ui.row(
        {
          key: `timeline-${item.id}`,
          w: "full",
          align: "center",
          gap: 8,
          px: 8,
          py: 6,
          radius: 6,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          hover: "surface-hover",
          cursor: "pointer",
          role: "button",
          label: title,
          selected: activeItemId === item.id,
          onPress: view.Handler(() => openEditor(item.id)),
        },
        [
          ui.text(item.targetDate || item.startDate || "—", {
            key: "timeline-date",
            w: 92,
            size: 11,
            color: "text-weaker",
          }),
          ui.text(title, {
            key: "timeline-title",
            size: 12,
            weight: "medium",
            color: "text-strong",
            grow: 1,
            truncate: true,
          }),
          ui.pill({ key: "timeline-status", text: item.status || "" }),
        ],
      )
    })
    return ui.col(
      { key: "timeline-view", w: "full", grow: 1, minH: 0, gap: 4, scrollY: true },
      rows.length > 0
        ? rows
        : [
            ui.text(
              I18n.T(activeFilters() ? "githubKanban.filterEmpty" : "githubKanban.emptyColumn"),
              { key: "timeline-empty", size: 11, color: "text-weaker" },
            ),
          ],
    )
  }

  function pageColumns(delta) {
    const step = Math.max(1, columnPageSize)
    columnStart = Math.max(0, Math.min(columnMaxStart, columnStart + delta * step))
    redraw()
  }

  function hideColumn(optionId) {
    if (!optionId) return
    hiddenColumns.add(optionId)
    columnStart = 0
    redraw()
    rememberFilters()
  }

  function unhideColumn(optionId) {
    if (!optionId) return
    hiddenColumns.delete(optionId)
    redraw()
    rememberFilters()
  }

  function buildColumn(view, option, visible, width) {
    const items = (Array.isArray(visible) ? visible : []).filter(
      (item) => item.statusOptionId === option.id,
    )
    const header = ui.row({ key: "header", w: "full", align: "center", gap: 6, px: 2 }, [
      ui.box({ key: "dot", w: 8, h: 8, radius: 4, fill: ui.hex(statusColor(option.color)) }),
      ui.text(option.name, {
        key: "name",
        size: 12,
        weight: "semibold",
        lineHeight: 16,
        color: "text-strong",
        grow: 1,
        truncate: true,
      }),
      ui.pill({ key: "count", text: String(items.length) }),
      ui.iconButton({
        key: `hide-column-${option.id}`,
        icon: CLOSE_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.hideColumn"),
        help: I18n.T("githubKanban.hideColumn"),
        onPress: view.Handler(() => hideColumn(option.id)),
      }),
    ])

    const cards = items.map((item) => buildCard(view, item))
    const content = ui.col(
      {
        key: "cards",
        w: "full",
        gap: 6,
        pad: 6,
        grow: 1,
        fill: "bg-weak",
        radius: 10,
        border: "border-weak",
        borderWidth: 1,
        scrollY: true,
      },
      cards.length > 0
        ? cards
        : [
            ui.text(
              I18n.T(activeFilters() ? "githubKanban.filterEmpty" : "githubKanban.emptyColumn"),
              {
                key: "empty",
              size: 11,
              color: "text-weaker",
            }),
          ],
    )

    const zone = ui.dropZone(
      {
        key: `zone-${option.id}`,
        group: DRAG_GROUP,
        w: "full",
        grow: 1,
        minH: 90,
        onDrop: view.Handler((event) => handleDrop(event, option.id)),
      },
      [content],
    )

    const columnWidthPx = Number.isFinite(width) && width > 0 ? width : COLUMN_WIDTH
    return ui.col(
      { key: `column-${option.id}`, w: columnWidthPx, h: "full", gap: 6, shrink: false },
      [header, zone],
    )
  }

  function buildBoard(view, options, items, availableWidth) {
    const usable = Number.isFinite(availableWidth) && availableWidth > 0 ? availableWidth : 0
    const capacity =
      usable > 0
        ? Math.max(1, Math.floor((usable + COLUMN_GAP) / (COLUMN_MIN_WIDTH + COLUMN_GAP)))
        : options.length
    const count = Math.min(capacity, options.length)
    const maxStart = Math.max(0, options.length - count)
    const start = Math.max(0, Math.min(columnStart, maxStart))
    columnStart = start
    columnPageSize = usable > 0 ? capacity : count
    columnMaxStart = maxStart
    const windowOptions = options.slice(start, start + count)
    const width = columnWidth(windowOptions.length, availableWidth)
    const columns = windowOptions.map((option) => buildColumn(view, option, items, width))
    // The inner row gets an explicit width so the scroll container sees real
    // horizontal overflow even when the parent stack stretches its children.
    const contentWidth = windowOptions.length * width + COLUMN_GAP * Math.max(0, windowOptions.length - 1)
    const inner = ui.row(
      { key: "columns", w: contentWidth, h: "full", gap: COLUMN_GAP, align: "start", shrink: false },
      columns,
    )
    const scroller = ui.col(
      { key: "columns-scroll", w: "full", grow: 1, minH: 0, align: "start", scrollX: true },
      [inner],
    )
    if (options.length <= count) return scroller
    const pager = ui.row({ key: "column-pager", w: "full", align: "center", gap: 6, px: 2 }, [
      ui.iconButton({
        key: "columns-prev",
        icon: CHEVRON_LEFT_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.columnsPrev"),
        help: I18n.T("githubKanban.columnsPrev"),
        disabled: start <= 0,
        onPress: view.Handler(() => pageColumns(-1)),
      }),
      ui.text(
        I18n.T("githubKanban.columnsRange", { from: start + 1, to: start + count, total: options.length }),
        { key: "columns-range", size: 11, color: "text-weaker" },
      ),
      ui.iconButton({
        key: "columns-next",
        icon: CHEVRON_RIGHT_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.columnsNext"),
        help: I18n.T("githubKanban.columnsNext"),
        disabled: start >= maxStart,
        onPress: view.Handler(() => pageColumns(1)),
      }),
    ])
    return ui.col({ key: "board", w: "full", grow: 1, minH: 0, gap: 6 }, [pager, scroller])
  }

  function buildHeader(view, title) {
    const now = typeof System.Now === "function" ? System.Now() : Date.now()
    const children = [
      ui.icon(KANBAN_ICON, { key: "icon", size: 16, color: "icon-base" }),
      ui.text(title, {
        key: "title",
        size: 13,
        weight: "semibold",
        lineHeight: 18,
        color: "text-strong",
        grow: 1,
        truncate: true,
      }),
    ]
    const boardList = data && Array.isArray(data.boards) ? data.boards : []
    if (boardList.length > 1) {
      children.push(
        ui.select({
          key: "board-select",
          w: 180,
          value: selectedBoard || (data && data.boardKey) || "",
          placeholder: I18n.T("githubKanban.boardLabel"),
          options: boardList.map((board) => ({
            value: board.key,
            label: board.title || `${board.org}/${board.project}`,
          })),
          onChange: view.Handler((event) => {
            const next = event && event.value ? String(event.value) : ""
            if (!next || next === selectedBoard) return
            selectedBoard = next
            applySavedFilters(selectedBoard)
            selectedItems.clear()
            commentCache.clear()
            activeItemId = ""
            columnStart = 0
            if (edit.itemId) closeEditor()
            redraw()
            task.spawn(async () => {
              await fetchBoard(false)
              prefs.activeBoard = selectedBoard
              try {
                if (App && typeof App.WriteDataFileAsync === "function") {
                  await App.WriteDataFileAsync(PREFS_FILE, JSON.stringify(prefs))
                }
              } catch (_) {}
            })
          }),
        }),
      )
    }
    const total = data && Array.isArray(data.items) ? data.items.length : 0
    if (total > 0) {
      children.push(
        ui.text(I18n.T("githubKanban.items", { count: total }), {
          key: "items",
          size: 11,
          color: "text-weaker",
        }),
      )
    }
    if (data && data.syncedAt > 0) {
      children.push(ui.text(ageLabel(data.syncedAt, now), { key: "age", size: 11, color: "text-weaker" }))
    }
    if (data && data.projectUrl) {
      children.push(
        ui.button({
          key: "project",
          text: I18n.T("githubKanban.openProject"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => {
            try {
              System.OpenExternal(data.projectUrl)
            } catch (_) {}
          }),
        }),
      )
    }
    children.push(
      ui.iconButton({
        key: "copy-board",
        icon: COPY_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.copyBoardPrompt"),
        help: I18n.T("githubKanban.copyBoardPrompt"),
        disabled: !data || !Array.isArray(data.items),
        onPress: view.Handler(() => copyPrompt(boardPrompt())),
      }),
    )
    children.push(
      ui.iconButton({
        key: "undo",
        icon: UNDO_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.undo"),
        help: I18n.T("githubKanban.undo"),
        disabled: !data || !data.canUndo || loading,
        onPress: view.Handler(() => undoLast()),
      }),
    )
    children.push(
      ui.iconButton({
        key: "refresh",
        icon: REFRESH_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.refresh"),
        help: I18n.T("githubKanban.refresh"),
        disabled: loading,
        loading: loading,
        onPress: view.Handler(() => fetchBoard(true)),
      }),
    )
    return ui.row({ key: "header", w: "full", align: "center", gap: 6 }, children)
  }

  function buildBody(view, availableWidth) {
    if (!loaded && !data) return loadingView()
    if (rpcError) {
      return ui.col({ key: "body", w: "full", grow: 1, minH: 0, gap: 8 }, [
        messageBox("rpc-error", I18n.T("githubKanban.error"), rpcError, [
          retryButton(view, () => fetchBoard(true)),
        ]),
      ])
    }
    if (!data) return loadingView()
    if (!data.configured) {
      return ui.col({ key: "body", w: "full", grow: 1, minH: 0, gap: 8 }, [unconfiguredBox(view)])
    }
    if (data.error && data.syncedAt === 0) {
      return ui.col({ key: "body", w: "full", grow: 1, minH: 0, gap: 8 }, [
        messageBox("board-error", I18n.T("githubKanban.error"), data.error, [
          retryButton(view, () => fetchBoard(true)),
        ]),
      ])
    }
    const options = Array.isArray(data.statusOptions) ? data.statusOptions : []
    if (options.length === 0) {
      return ui.col({ key: "body", w: "full", grow: 1, minH: 0, gap: 8 }, [
        messageBox("no-status", I18n.T("githubKanban.noStatusTitle"), I18n.T("githubKanban.noStatusBody"), []),
      ])
    }
    const banner = data.error
      ? ui.box(
          {
            key: "error-banner",
            w: "full",
            pad: 8,
            radius: 8,
            fill: "status-danger-bg",
            border: "border-weak",
            borderWidth: 1,
          },
          [
            ui.text(`${I18n.T("githubKanban.error")}: ${data.error}`, {
              key: "error-text",
              size: 12,
              color: "status-danger",
              wrap: true,
              maxLines: 6,
            }),
          ],
        )
      : null
    const boardOptions = options.filter((option) => !hiddenColumns.has(option.id))
    return ui.col({ key: "body", w: "full", grow: 1, minH: 0, gap: 8 }, [
      banner,
      buildFilters(view),
      viewMode === "list"
        ? buildList(view, visibleItems())
        : viewMode === "timeline"
          ? buildTimeline(view, visibleItems())
          : boardOptions.length === 0
            ? ui.col(
                { key: "no-columns", w: "full", grow: 1, align: "center", justify: "center", pad: 16 },
                [
                  ui.text(I18n.T("githubKanban.noVisibleColumns"), {
                    key: "no-columns-text",
                    size: 12,
                    color: "text-weak",
                    wrap: true,
                  }),
                ],
              )
            : buildBoard(view, boardOptions, visibleItems(), availableWidth),
    ])
  }

  function computeMetrics(items) {
    const list = Array.isArray(items) ? items : []
    const login = data && data.viewerLogin ? String(data.viewerLogin) : ""
    const nowStamp = typeof System.Now === "function" ? System.Now() : Date.now()
    let mine = 0
    let done = 0
    let aging = 0
    for (const item of list) {
      const statusName = String(item.status || "").toLowerCase()
      if (/^done$|conclu|feito|finaliz/.test(statusName)) {
        done += 1
        continue
      }
      if (
        login &&
        Array.isArray(item.assignees) &&
        item.assignees.indexOf(login) >= 0 &&
        /in progress|em andamento|doing/.test(statusName)
      ) {
        mine += 1
      }
      if (item.statusSince > 0 && nowStamp - item.statusSince >= 7 * 86400000) aging += 1
    }
    const pct = list.length > 0 ? Math.round((100 * done) / list.length) : 0
    return { mine, done, aging, total: list.length, pct }
  }

  function buildMetrics(view) {
    const metrics = computeMetrics(data && Array.isArray(data.items) ? data.items : [])
    const children = []
    if (data && data.viewerLogin) {
      children.push(
        ui.pill({
          key: "metric-mine",
          text: I18n.T("githubKanban.metricMine", { count: metrics.mine }),
        }),
      )
    }
    children.push(
      ui.pill({
        key: "metric-done",
        text: I18n.T("githubKanban.metricDone", { pct: metrics.pct }),
        ...(metrics.pct >= 100 ? { tone: "success" } : {}),
      }),
    )
    if (metrics.aging > 0) {
      children.push(
        ui.pill({
          key: "metric-aging",
          text: I18n.T("githubKanban.metricAging", { count: metrics.aging }),
          tone: "warning",
        }),
      )
    }
    return ui.row({ key: "metrics", w: "full", align: "center", gap: 6, wrap: true }, children)
  }

  function buildPanel(view, props) {
    const title = data && data.projectTitle ? data.projectTitle : I18n.T("githubKanban.title")
    const rawWidth = props && typeof props.width === "number" && Number.isFinite(props.width) ? props.width : 0
    const availableWidth = rawWidth > 0 ? rawWidth - PANEL_H_PADDING : 0
    return ui.col(
      {
        key: "root",
        w: "full",
        h: "full",
        pad: 10,
        gap: 8,
        fill: "bg-base",
        role: "region",
        label: I18n.T("githubKanban.title"),
      },
      [buildHeader(view, title), buildMetrics(view), buildBody(view, availableWidth)].filter(Boolean),
    )
  }

  function openPanel(sessionId) {
    const id = sessionId || (Sessions.Routed() && Sessions.Routed().id) || ""
    if (!id) {
      Toast.Error(I18n.T("githubKanban.noSession"), I18n.T("githubKanban.noSessionDetail"))
      return
    }
    Layout.OpenPanel(PANEL_ID, { sessionId: id })
  }

  ctx.AddDialog({
    id: DIALOG_ID,
    title: I18n.T("githubKanban.editorTitle"),
    size: "tall",
    render: (view, props) => {
      const version = `${changed.Version()}:${edit.rev}:${edit.itemId}:${pendingItems.size}:${edit.repoLabelsLoading ? 1 : 0}:${edit.busy ? 1 : 0}:${edit.creating ? 1 : 0}:${edit.starting ? 1 : 0}:${edit.commenting ? 1 : 0}:${edit.merging ? 1 : 0}:${titleEditor.Version()}:${newLabelEditor.Version()}:${startDateEditor.Version()}:${targetDateEditor.Version()}:${commentEditor.Version()}:${localeId()}`
      return view.Memo("editor", version, () => buildEditorDialog(view, props))
    },
    onDismiss: () => {
      edit.itemId = ""
      edit.rev += 1
      redraw()
    },
  })

  ctx.AddPanel({
    id: PANEL_ID,
    title: I18n.T("githubKanban.tab"),
    description: I18n.T("githubKanban.description"),
    icon: KANBAN_ICON,
    order: 45,
    width: 640,
    launcher: false,
    mobile: { title: I18n.T("githubKanban.tab"), order: 45, kind: "menu", icon: KANBAN_ICON },
    render: (view, props) => {
      const version = `${changed.Version()}:${props.sessionId || ""}:${loading ? 1 : 0}:${pendingItems.size}:${refreshSeq}:${Math.round(props.width || 0)}:${Math.round(props.height || 0)}:${viewMode}:${selectedItems.size}:${activeItemId}:${columnStart}:${hiddenColumns.size}:${localeId()}`
      return view.Memo("panel", version, () => buildPanel(view, props))
    },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "open",
    title: I18n.T("githubKanban.openPanel"),
    order: 30,
    icon: KANBAN_ICON,
    opened: (sessionId) => Layout.PanelState(PANEL_ID, sessionId) !== "closed",
    run: (target) => {
      const id =
        typeof target === "string" && target ? target : (Sessions.Routed() && Sessions.Routed().id) || ""
      openPanel(id)
    },
  })

  ctx.AddSlot({
    id: "github-kanban-panel-end",
    at: "session.panel.end",
    order: 25,
    render: (view, props) => {
      const sessionId = props.sessionId
      if (!sessionId) return null
      const open = Layout.PanelState(PANEL_ID, sessionId) !== "closed"
      return ui.iconButton({
        key: "github-kanban-panel-button",
        icon: KANBAN_ICON,
        variant: "ghost",
        size: "small",
        label: I18n.T("githubKanban.openPanel"),
        help: I18n.T("githubKanban.openPanel"),
        pressed: open,
        onPress: view.Handler(() => openPanel(sessionId)),
      })
    },
  })

  function panelVisible() {
    const session = Sessions.Routed()
    if (!session) return false
    try {
      const state = Layout.PanelState(PANEL_ID, session.id)
      return state === "visible" || state === "selected"
    } catch (_) {
      return false
    }
  }

  ctx.AddCommand({
    id: "open",
    title: I18n.T("githubKanban.commandOpen"),
    group: I18n.T("githubKanban.tab"),
    order: 10,
    requiresSession: true,
    run: () => {
      const session = Sessions.Routed()
      if (session) openPanel(session.id)
    },
  })

  ctx.AddCommand({
    id: "refresh",
    title: I18n.T("githubKanban.commandRefresh"),
    group: I18n.T("githubKanban.tab"),
    order: 20,
    run: () => {
      task.spawn(async () => {
        await fetchBoard(true)
      })
    },
  })

  ctx.AddCommand({
    id: "focus-search",
    title: I18n.T("githubKanban.commandSearch"),
    group: I18n.T("githubKanban.tab"),
    order: 30,
    bind: "alt+f",
    enabled: panelVisible,
    run: () => {
      try {
        searchEditor.Focus()
      } catch (_) {}
    },
  })

  ctx.AddCommand({
    id: "copy-active",
    title: I18n.T("githubKanban.commandCopyActive"),
    group: I18n.T("githubKanban.tab"),
    order: 31,
    bind: "alt+c",
    enabled: panelVisible,
    run: () => {
      const item = activeItemId ? itemById(activeItemId) : null
      if (item) copyItemPrompt(item)
    },
  })

  ctx.AddCommand({
    id: "move-next",
    title: I18n.T("githubKanban.commandMoveNext"),
    group: I18n.T("githubKanban.tab"),
    order: 32,
    bind: "alt+right",
    enabled: panelVisible,
    run: () => moveActive(1),
  })

  ctx.AddCommand({
    id: "move-prev",
    title: I18n.T("githubKanban.commandMovePrev"),
    group: I18n.T("githubKanban.tab"),
    order: 33,
    bind: "alt+left",
    enabled: panelVisible,
    run: () => moveActive(-1),
  })

  ctx.AddCommand({
    id: "next-item",
    title: I18n.T("githubKanban.commandNextItem"),
    group: I18n.T("githubKanban.tab"),
    order: 34,
    bind: "alt+down",
    enabled: panelVisible,
    run: () => cycleActive(1),
  })

  ctx.AddCommand({
    id: "prev-item",
    title: I18n.T("githubKanban.commandPrevItem"),
    group: I18n.T("githubKanban.tab"),
    order: 35,
    bind: "alt+up",
    enabled: panelVisible,
    run: () => cycleActive(-1),
  })

  ctx.AddCommand({
    id: "toggle-minimize",
    title: I18n.T("githubKanban.commandToggleMinimize"),
    group: I18n.T("githubKanban.tab"),
    order: 36,
    bind: "alt+m",
    enabled: panelVisible,
    run: () => {
      const item = activeItemId ? itemById(activeItemId) : null
      if (item) toggleMinimized(item.id)
    },
  })

  connect(I18n.Changed, () => redraw())
  connect(Sessions.RoutedChanged, () => redraw())
  connect(Server.Connected, () => {
    if (typeof Server.IsLive === "function" && !Server.IsLive()) return
    task.spawn(async () => {
      await fetchBoard(false)
    })
  })
  if (typeof Server.OnEvent === "function") {
    connect(Server.OnEvent("rpc.github-kanban.", { server: "*" }), (payload) => {
      handleBoardEvent(payload)
      task.spawn(async () => {
        await fetchBoard(false)
      })
    })
  }

  task.spawn(async () => {
    await loadPrefs()
    await fetchBoard(false)
  })
  schedulePoll()
})
