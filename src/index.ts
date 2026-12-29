import { Plugin } from "@opencode/plugin"
import { GitHubKanban } from "./rpc.ts"
import { parseOptions } from "./options.ts"
import { cacheKey, decodeBoard, encodeBoard } from "./cache.ts"
import { ensureWorktree, planWorktree } from "./worktree.ts"
import {
  autoMoveTarget,
  followUpReason,
  followUpSignature,
  followUpText,
} from "./automation.ts"
import {
  addAssigneesToContent,
  addCommentToContent,
  addLabelsToContent,
  clearItemFieldValue,
  createLabel,
  deleteIssueFieldValue,
  fetchBoard,
  fetchItemComments,
  fetchRateLimit,
  fetchRepoLabels,
  ghToken,
  GithubError,
  mergePullRequest,
  normalizeLabelColor,
  removeLabelsFromContent,
  setIssueFieldValue,
  updateItemFieldValue,
  updateItemSingleSelect,
  updateItemTitle,
  type BoardField,
  type BoardItem,
  type BoardSnapshot,
  type IssueLabel,
} from "./github.ts"

const EMPTY_LABEL: IssueLabel = { id: "", name: "", color: "" }

interface ItemSession {
  sessionID: string
  directory: string
  branch: string
}

interface BoardState {
  org: string
  project: number
  key: string
  storageKey: string
  sessionsKey: string
  snapshot: BoardSnapshot | null
  syncedAt: number
  lastError: string
  lastErrorCode: string
  inflight: Promise<void> | null
  itemSessions: Map<string, ItemSession>
  statusKey: string
  statusSince: Map<string, number>
  undoLast: Array<{ itemId: string; previousOptionId: string }>
  followUpSent: Map<string, string>
  sessionInfo: Map<string, { busy: boolean; outcome: string }>
  alerted: Map<string, string>
  mutationGen: number
  followUpKey: string
  alertedKey: string
  rateLimitedUntil: number
}

type EditableFieldName = "priority" | "startDate" | "targetDate" | "iteration"

function describeError(error: unknown): { message: string; code: string } {
  if (error instanceof GithubError) return { message: error.message, code: error.code }
  if (error instanceof Error) return { message: error.message, code: "API" }
  return { message: String(error), code: "API" }
}

function itemDto(item: BoardItem, sessionId: string, state?: BoardState) {
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    repo: item.repo,
    number: item.number,
    kind: item.kind,
    state: item.state,
    contentId: item.contentId,
    repoId: item.repoId,
    labels: [...item.labels],
    labelDetails: item.labelDetails.map((label) => ({
      id: label.id,
      name: label.name,
      color: label.color,
    })),
    assignees: [...item.assignees],
    status: item.status,
    statusOptionId: item.statusOptionId,
    priority: item.priority,
    priorityOptionId: item.priorityOptionId,
    startDate: item.startDate,
    targetDate: item.targetDate,
    iteration: item.iteration,
    iterationId: item.iterationId,
    prNumber: item.prNumber,
    prUrl: item.prUrl,
    prState: item.prState,
    prDraft: item.prDraft,
    prReview: item.prReview,
    prChecks: item.prChecks,
    subTotal: item.subTotal,
    subCompleted: item.subCompleted,
    blockedBy: item.blockedBy,
    sessionId,
    prId: item.prId ?? "",
    comments: Array.isArray(item.comments)
      ? item.comments.map((comment) => ({
          id: comment.id,
          author: comment.author,
          body: comment.body,
          createdAt: comment.createdAt,
        }))
      : [],
    commentCount: typeof item.commentCount === "number" ? item.commentCount : 0,
    statusUpdatedAt: typeof item.statusUpdatedAt === "number" ? item.statusUpdatedAt : 0,
    statusSince: state?.statusSince.get(item.id) ?? 0,
    sessionBusy: state?.sessionInfo.get(item.id)?.busy ?? false,
    sessionOutcome: state?.sessionInfo.get(item.id)?.outcome ?? "",
  }
}

function optionDto(option: { id: string; name: string; color: string }) {
  return { id: option.id, name: option.name, color: option.color }
}

export default Plugin.define({
  id: "github-kanban",
  async setup(ctx) {
    const {
      org,
      project,
      boards: boardChoices,
      syncIntervalSeconds,
      reposDir,
      worktreesDir,
      baseBranch,
      autoMove,
      followUp,
    } = parseOptions(ctx.options)

    const boards: BoardState[] = boardChoices.map((choice) => ({
      org: choice.org,
      project: choice.project,
      key: `${choice.org}/${choice.project}`,
      storageKey: cacheKey(choice.org, choice.project),
      sessionsKey: `sessions:${choice.org.trim().toLowerCase()}/${choice.project}`,
      snapshot: null,
      syncedAt: 0,
      lastError: "",
      lastErrorCode: "",
      inflight: null,
      itemSessions: new Map<string, ItemSession>(),
      statusKey: `status-since:${choice.org.trim().toLowerCase()}/${choice.project}`,
      statusSince: new Map<string, number>(),
      undoLast: [],
      followUpSent: new Map<string, string>(),
      sessionInfo: new Map<string, { busy: boolean; outcome: string }>(),
      alerted: new Map<string, string>(),
      mutationGen: 0,
      followUpKey: `follow-ups:${choice.org.trim().toLowerCase()}/${choice.project}`,
      alertedKey: `alerts:${choice.org.trim().toLowerCase()}/${choice.project}`,
      rateLimitedUntil: 0,
    }))
    const configured = boards.length > 0

    const abort = new AbortController()
    const storage = ctx.storage
    const RATE_LIMIT_RESERVE = 500

    function findState(key: unknown): BoardState | null {
      if (boards.length === 0) return null
      const wanted = typeof key === "string" ? key.trim().toLowerCase() : ""
      if (!wanted) return boards[0]
      const match = boards.find(
        (state) =>
          state.key.toLowerCase() === wanted ||
          state.storageKey.toLowerCase() === wanted ||
          `${state.org.toLowerCase()}/${state.project}` === wanted,
      )
      return match ?? boards[0]
    }

    async function restoreCache(): Promise<void> {
      if (!configured || !storage) return
      for (const state of boards) {
        try {
          const raw = await storage.get(state.storageKey)
          const cached = decodeBoard(raw)
          if (cached) {
            state.snapshot = cached.snapshot
            state.syncedAt = cached.syncedAt
          }
        } catch {
          // ignore cache read failures
        }
        try {
          const rawSessions = await storage.get(state.sessionsKey)
          if (Array.isArray(rawSessions)) {
            for (const entry of rawSessions) {
              if (!Array.isArray(entry)) continue
              const [itemId, sessionID, directory, branch] = entry
              if (typeof itemId === "string" && typeof sessionID === "string" && sessionID) {
                state.itemSessions.set(itemId, {
                  sessionID,
                  directory: typeof directory === "string" ? directory : "",
                  branch: typeof branch === "string" ? branch : "",
                })
              }
            }
          }
        } catch {
          // ignore session cache read failures
        }
        try {
          const rawStatus = await storage.get(state.statusKey)
          const entries = Array.isArray(rawStatus)
            ? rawStatus
            : rawStatus && typeof rawStatus === "object"
              ? Object.entries(rawStatus as Record<string, unknown>)
              : []
          for (const entry of entries) {
            if (!Array.isArray(entry)) continue
            const [id, ts] = entry
            if (typeof id === "string" && typeof ts === "number" && Number.isFinite(ts)) {
              state.statusSince.set(id, ts)
            }
          }
        } catch {
          // ignore status cache read failures
        }
        try {
          const rawFollow = await storage.get(state.followUpKey)
          if (Array.isArray(rawFollow)) {
            for (const entry of rawFollow) {
              if (!Array.isArray(entry)) continue
              const [id, signature] = entry
              if (typeof id === "string" && typeof signature === "string") state.followUpSent.set(id, signature)
            }
          }
        } catch {
          // ignore follow-up cache read failures
        }
        try {
          const rawAlerts = await storage.get(state.alertedKey)
          if (Array.isArray(rawAlerts)) {
            for (const entry of rawAlerts) {
              if (!Array.isArray(entry)) continue
              const [id, signature] = entry
              if (typeof id === "string" && typeof signature === "string") state.alerted.set(id, signature)
            }
          }
        } catch {
          // ignore alert cache read failures
        }
      }
    }

    async function persistMaps(state: BoardState): Promise<void> {
      if (!storage) return
      try {
        await storage.set(state.followUpKey, JSON.parse(JSON.stringify(Array.from(state.followUpSent.entries()))))
      } catch {
        // ignore follow-up cache write failures
      }
      try {
        await storage.set(state.alertedKey, JSON.parse(JSON.stringify(Array.from(state.alerted.entries()))))
      } catch {
        // ignore alert cache write failures
      }
    }

    function bumpMutation(state: BoardState): void {
      state.mutationGen += 1
    }

    async function persistStatusSince(state: BoardState): Promise<void> {
      if (!storage) return
      try {
        const data = JSON.parse(JSON.stringify(Array.from(state.statusSince.entries())))
        await storage.set(state.statusKey, data)
      } catch {
        // ignore status cache write failures
      }
    }

    async function persistCache(state: BoardState): Promise<void> {
      if (!storage || !state.snapshot) return
      try {
        const data = JSON.parse(JSON.stringify(encodeBoard(state.snapshot, state.syncedAt)))
        await storage.set(state.storageKey, data)
      } catch {
        // ignore cache write failures
      }
    }

    async function persistSessions(state: BoardState): Promise<void> {
      if (!storage) return
      try {
        const data = JSON.parse(
          JSON.stringify(
            Array.from(state.itemSessions.entries()).map(([itemId, entry]) => [
              itemId,
              entry.sessionID,
              entry.directory,
              entry.branch,
            ]),
          ),
        )
        await storage.set(state.sessionsKey, data)
      } catch {
        // ignore session cache write failures
      }
    }

    let alertSink: (payload: { kind: string; itemId: string; title: string; message: string }) => void = () => {}

    function emitAlert(state: BoardState, kind: string, item: BoardItem, message: string, signature?: string): void {
      const key = `${kind}:${item.id}`
      const value = signature || message
      if (state.alerted.get(key) === value) return
      state.alerted.set(key, value)
      try {
        alertSink({ kind, itemId: item.id, title: item.title, message })
      } catch {
        // best-effort alert delivery
      }
    }

    function emitTransitionAlerts(state: BoardState, prev: BoardSnapshot, next: BoardSnapshot): void {
      const previous = new Map<string, BoardItem>()
      for (const item of prev.items) previous.set(item.id, item)
      for (const item of next.items) {
        const before = previous.get(item.id)
        if (!before) continue
        if (before.statusOptionId !== item.statusOptionId) {
          if (/review|revis|aguardando|waiting|approv|aprova|valida/i.test(item.status || "")) {
            emitAlert(state, "status", item, `Aguardando você em "${item.status}"`, item.statusOptionId || item.status)
          }
        }
        if (before.prChecks !== item.prChecks && (item.prChecks === "FAILURE" || item.prChecks === "ERROR")) {
          emitAlert(state, "checks", item, `CI falhou no PR #${item.prNumber}`, `${item.prHeadOid}:${item.prChecks}`)
        }
        if (before.prReview !== item.prReview && item.prReview === "CHANGES_REQUESTED") {
          emitAlert(state, "review", item, `Mudanças solicitadas no PR #${item.prNumber}`, `${item.prHeadOid}:${item.prReview}`)
        }
        if (item.blockedBy > before.blockedBy) {
          emitAlert(state, "blocked", item, `Bloqueado por ${item.blockedBy} item(ns)`)
        }
      }
    }

    async function refreshSessionInfo(state: BoardState): Promise<void> {
      for (const [itemId, entry] of Array.from(state.itemSessions.entries())) {
        try {
          const info = (await ctx.session.get({ sessionID: entry.sessionID })) as any
          const time = info && typeof info === "object" ? info.time ?? {} : {}
          const busyAt = Number(time.busy)
          const idleAt = Number(time.idle)
          const busy =
            Number.isFinite(busyAt) && busyAt > 0 && (!Number.isFinite(idleAt) || idleAt === 0 || busyAt > idleAt)
          const outcome =
            info && typeof info === "object" && info.outcome != null ? String(info.outcome) : ""
          state.sessionInfo.set(itemId, { busy, outcome })
          if (!busy && outcome) {
            const signature = `${outcome}:${Number.isFinite(idleAt) ? idleAt : 0}`
            if (state.alerted.get(`session:${itemId}`) !== signature) {
              state.alerted.set(`session:${itemId}`, signature)
              const item = state.snapshot?.items.find((candidate) => candidate.id === itemId)
              if (item) {
                try {
                  alertSink({ kind: "session", itemId, title: item.title, message: outcome })
                } catch {
                  // ignore
                }
              }
            }
          }
        } catch {
          state.sessionInfo.set(itemId, { busy: false, outcome: state.sessionInfo.get(itemId)?.outcome ?? "" })
        }
      }
    }

    async function sendFollowUps(state: BoardState, next: BoardSnapshot): Promise<void> {
      for (const [itemId, entry] of Array.from(state.itemSessions.entries())) {
        const item = next.items.find((candidate) => candidate.id === itemId)
        if (!item) continue
        const reason = followUpReason(item)
        if (!reason) {
          if (state.followUpSent.has(itemId)) state.followUpSent.delete(itemId)
          continue
        }
        const signature = followUpSignature(item)
        if (state.followUpSent.get(itemId) === signature) continue
        state.followUpSent.set(itemId, signature)
        const text = followUpText(reason, item)
        try {
          await ctx.session.prompt({ sessionID: entry.sessionID, text, delivery: "queue" })
        } catch {
          // best-effort follow-up
        }
      }
    }

    async function applyAutoMoves(state: BoardState, prev: BoardSnapshot, next: BoardSnapshot): Promise<void> {
      const field = next.statusField
      if (!field) return
      const previous = new Map<string, BoardItem>()
      for (const item of prev.items) previous.set(item.id, item)
      const changes: Array<{ itemId: string; previousOptionId: string }> = []
      for (const item of next.items) {
        const before = previous.get(item.id)
        if (!before) continue
        const target = autoMoveTarget(before, item, field.options, {
          hasSession: state.itemSessions.has(item.id),
          viewerLogin: next.viewerLogin,
        })
        if (!target) continue
        try {
          const token = await ghToken()
          await updateItemSingleSelect({
            token,
            projectId: next.projectId,
            itemId: item.id,
            fieldId: field.id,
            optionId: target.id,
            signal: abort.signal,
          })
          if (before.statusOptionId) changes.push({ itemId: item.id, previousOptionId: before.statusOptionId })
          item.status = target.name
          item.statusOptionId = target.id
          state.statusSince.set(item.id, Date.now())
        } catch {
          // best-effort auto move
        }
      }
      if (changes.length > 0) {
        state.undoLast = changes
        bumpMutation(state)
        await persistStatusSince(state)
      }
    }

    async function syncOnce(state: BoardState): Promise<void> {
      if (state.inflight) return state.inflight
      if (state.rateLimitedUntil > Date.now()) return
      state.inflight = (async () => {
        try {
          const prev = state.snapshot
          let next: BoardSnapshot | null = null
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const token = await ghToken()
            const gen = state.mutationGen
            next = await fetchBoard({
              owner: state.org,
              projectNumber: state.project,
              token,
              signal: abort.signal,
            })
            if (state.mutationGen === gen) break
          }
          if (!next) return
          const stamp = next.fetchedAt || Date.now()
          const previousStatus = new Map<string, string>()
          if (prev) for (const item of prev.items) previousStatus.set(item.id, item.statusOptionId)
          const keep = new Set<string>()
          for (const item of next.items) {
            keep.add(item.id)
            const same =
              prev !== null && prev.items.length > 0 && previousStatus.get(item.id) === item.statusOptionId
            if (same && state.statusSince.has(item.id)) continue
            const updated = Number(item.statusUpdatedAt) || 0
            state.statusSince.set(item.id, updated > 0 && updated <= stamp ? updated : stamp)
          }
          for (const id of Array.from(state.statusSince.keys())) {
            if (!keep.has(id)) state.statusSince.delete(id)
          }
          state.snapshot = next
          state.syncedAt = stamp
          state.lastError = ""
          state.lastErrorCode = ""
          state.rateLimitedUntil = 0
          if (prev && prev.items.length > 0) emitTransitionAlerts(state, prev, next)
          await refreshSessionInfo(state)
          if (followUp) await sendFollowUps(state, next)
          if (autoMove && prev && prev.items.length > 0) await applyAutoMoves(state, prev, next)
          await persistCache(state)
          await persistStatusSince(state)
          await persistMaps(state)
          try {
            const limitInfo = await fetchRateLimit({ token: await ghToken(), signal: abort.signal })
            if (limitInfo.remaining < RATE_LIMIT_RESERVE && limitInfo.resetAt > Date.now()) {
              state.rateLimitedUntil = limitInfo.resetAt
            }
          } catch {}
        } catch (error) {
          const detail = describeError(error)
          state.lastError = detail.message
          state.lastErrorCode = detail.code
          if (detail.code === "RATE_LIMIT") {
            const retryAt = error instanceof GithubError && typeof error.retryAt === "number" ? error.retryAt : 0
            const now = Date.now()
            state.rateLimitedUntil =
              retryAt > now ? Math.min(retryAt, now + 60 * 60 * 1000) : now + 10 * 60 * 1000
          }
        } finally {
          state.inflight = null
        }
      })()
      return state.inflight
    }

    function fail(state: BoardState | null, error: string, errorCode: string) {
      return { ok: false, error, errorCode, syncedAt: state?.syncedAt ?? 0 }
    }

    function succeed(state: BoardState | null) {
      return { ok: true, error: "", errorCode: "", syncedAt: state?.syncedAt ?? 0 }
    }

    function boardDto(state: BoardState | null) {
      const snapshot = state?.snapshot ?? null
      const statusField = snapshot?.statusField ?? null
      return {
        configured,
        org: state?.org ?? org,
        project: state?.project ?? project,
        boardKey: state?.key ?? "",
        boards: boards.map((entry) => ({
          key: entry.key,
          org: entry.org,
          project: entry.project,
          title: entry.snapshot?.projectTitle ?? "",
        })),
        syncedAt: state?.syncedAt ?? 0,
        error: state?.lastError ?? "",
        errorCode: state?.lastErrorCode ?? "",
        projectTitle: snapshot?.projectTitle ?? "",
        projectUrl: snapshot?.projectUrl ?? "",
        fieldName: statusField?.name ?? "Status",
        statusOptions: (statusField?.options ?? []).map(optionDto),
        priorityOptions: (snapshot?.priorityField?.options ?? []).map(optionDto),
        iterationOptions: (snapshot?.iterationField?.options ?? []).map(optionDto),
        viewerLogin: snapshot?.viewerLogin ?? "",
        hasStartDate: Boolean(snapshot?.startDateField),
        hasTargetDate: Boolean(snapshot?.targetDateField),
        canUndo: Boolean(state && state.undoLast.length > 0),
        items: (snapshot?.items ?? []).map((item) =>
          itemDto(item, state?.itemSessions.get(item.id)?.sessionID ?? "", state ?? undefined),
        ),
      }
    }

    let announce: () => void = () => {}

    function resolveEditableField(current: BoardSnapshot, field: EditableFieldName): BoardField | null {
      if (field === "priority") return current.priorityField
      if (field === "startDate") return current.startDateField
      if (field === "targetDate") return current.targetDateField
      if (field === "iteration") return current.iterationField
      return null
    }

    function applyLocalField(item: BoardItem, field: EditableFieldName, value: string, definition: BoardField) {
      if (field === "priority") {
        const option = definition.options.find((candidate) => candidate.id === value)
        item.priority = option ? option.name : value === "" ? "" : item.priority
        item.priorityOptionId = value
      } else if (field === "startDate") {
        item.startDate = value
      } else if (field === "targetDate") {
        item.targetDate = value
      } else if (field === "iteration") {
        const option = definition.options.find((candidate) => candidate.id === value)
        item.iteration = option ? option.name : value === "" ? "" : item.iteration
        item.iterationId = value
      }
    }

    const repoLabelCache = new Map<string, IssueLabel[]>()

    async function loadRepoLabels(repo: string): Promise<IssueLabel[]> {
      const token = await ghToken()
      const labels = await fetchRepoLabels({ token, repo, signal: abort.signal })
      repoLabelCache.set(repo, labels)
      return labels
    }

    function findItem(state: BoardState, itemId: string): BoardItem | null {
      if (!state.snapshot) return null
      return state.snapshot.items.find((candidate) => candidate.id === itemId) ?? null
    }

    await restoreCache()

    const registration = await ctx.rpc.register(GitHubKanban, {
      board: async (input, _context) => {
        const request = (input ?? {}) as { refresh?: boolean; board?: string }
        const state = findState(request.board)
        if (state && (request.refresh === true || state.syncedAt === 0)) await syncOnce(state)
        return boardDto(state)
      },

      setField: async (input, _context) => {
        const request = (input ?? {}) as {
          itemId: string
          field: "status"
          optionId: string
          board?: string
        }
        const state = findState(request.board)
        if (!configured || !state) {
          return fail(state, "Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        const current = state.snapshot
        if (!current) {
          return fail(state, state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        }

        const targetField = current.statusField
        if (!targetField) {
          return fail(state, `Campo "${request.field}" não existe no projeto.`, "NOT_FOUND")
        }
        const option = targetField.options.find((candidate) => candidate.id === request.optionId)
        if (!option) return fail(state, "Opção não encontrada no campo.", "NOT_FOUND")
        const item = current.items.find((candidate) => candidate.id === request.itemId)
        if (!item) return fail(state, "Item não encontrado no quadro.", "NOT_FOUND")
        if (/^done$|conclu|feito|finaliz/i.test(option.name) && item.subTotal > 0 && item.subCompleted < item.subTotal) {
          return fail(
            state,
            `Conclua os sub-itens antes de mover para ${option.name} (${item.subCompleted}/${item.subTotal}).`,
            "INVALID",
          )
        }
        const previousOptionId = item.statusOptionId

        try {
          const token = await ghToken()
          await updateItemSingleSelect({
            token,
            projectId: current.projectId,
            itemId: request.itemId,
            fieldId: targetField.id,
            optionId: option.id,
            signal: abort.signal,
          })
          item.status = option.name
          item.statusOptionId = option.id
          state.statusSince.set(item.id, Date.now())
          if (previousOptionId && previousOptionId !== option.id) {
            state.undoLast = [{ itemId: request.itemId, previousOptionId }]
          }
          bumpMutation(state)
          return succeed(state)
        } catch (error) {
          const detail = describeError(error)
          return fail(state, detail.message, detail.code)
        }
      },

      updateField: async (input, _context) => {
        const request = (input ?? {}) as {
          itemId: string
          field: EditableFieldName
          value: string
          board?: string
        }
        const state = findState(request.board)
        if (!configured || !state) {
          return fail(state, "Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        const current = state.snapshot
        if (!current) return fail(state, state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        const item = findItem(state, request.itemId)
        if (!item) return fail(state, "Item não encontrado no quadro.", "NOT_FOUND")
        if (item.kind === "draft" || !item.contentId) return fail(state, "Este item não pode ser editado.", "INVALID")
        const value = String(request.value ?? "").trim()
        const definition = resolveEditableField(current, request.field)
        if (!definition) return fail(state, `Campo "${request.field}" não existe no projeto.`, "NOT_FOUND")
        if (!value) {
          try {
            const token = await ghToken()
            if (definition.issueFieldId) {
              if (item.kind !== "issue") {
                return fail(state, "Este campo não pode ser editado em pull requests.", "INVALID")
              }
              await deleteIssueFieldValue({
                token,
                issueId: item.contentId,
                fieldId: definition.issueFieldId,
                signal: abort.signal,
              })
            } else {
              await clearItemFieldValue({
                token,
                projectId: current.projectId,
                itemId: request.itemId,
                fieldId: definition.id,
                signal: abort.signal,
              })
            }
            applyLocalField(item, request.field, "", definition)
            bumpMutation(state)
            return succeed(state)
          } catch (error) {
            const detail = describeError(error)
            return fail(state, detail.message, detail.code)
          }
        }
        const isDateField = request.field === "startDate" || request.field === "targetDate"
        if (isDateField && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
          return fail(state, "Use o formato AAAA-MM-DD.", "INVALID")
        }
        if (definition.dataType === "SINGLE_SELECT" || definition.dataType === "ITERATION") {
          const option = definition.options.find((candidate) => candidate.id === value)
          if (!option) return fail(state, "Opção não encontrada no campo.", "NOT_FOUND")
        }

        try {
          const token = await ghToken()
          if (definition.issueFieldId) {
            if (item.kind !== "issue") {
              return fail(state, "Este campo não pode ser editado em pull requests.", "INVALID")
            }
            const issueValue: Record<string, unknown> =
              definition.dataType === "DATE"
                ? { dateValue: value }
                : definition.dataType === "SINGLE_SELECT"
                  ? { singleSelectOptionId: value }
                  : definition.dataType === "TEXT"
                    ? { textValue: value }
                    : definition.dataType === "NUMBER"
                      ? { numberValue: Number(value) }
                      : {}
            if (Object.keys(issueValue).length === 0) {
              return fail(state, "Tipo de campo não suportado.", "INVALID")
            }
            await setIssueFieldValue({
              token,
              issueId: item.contentId,
              fieldId: definition.issueFieldId,
              value: issueValue,
              signal: abort.signal,
            })
          } else {
            const projectValue: Record<string, unknown> | null =
              definition.dataType === "SINGLE_SELECT"
                ? { singleSelectOptionId: value }
                : definition.dataType === "DATE"
                  ? { date: value }
                  : definition.dataType === "ITERATION"
                    ? { iterationId: value }
                    : null
            if (!projectValue) return fail(state, "Tipo de campo não suportado.", "INVALID")
            await updateItemFieldValue({
              token,
              projectId: current.projectId,
              itemId: request.itemId,
              fieldId: definition.id,
              value: projectValue,
              signal: abort.signal,
            })
          }
          applyLocalField(item, request.field, value, definition)
          bumpMutation(state)
          return succeed(state)
        } catch (error) {
          const detail = describeError(error)
          return fail(state, detail.message, detail.code)
        }
      },

      assignToMe: async (input, _context) => {
        const request = (input ?? {}) as { itemId: string; board?: string }
        const state = findState(request.board)
        if (!configured || !state) {
          return fail(state, "Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        const current = state.snapshot
        if (!current) return fail(state, state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        const item = findItem(state, request.itemId)
        if (!item) return fail(state, "Item não encontrado no quadro.", "NOT_FOUND")
        if (item.kind === "draft" || !item.contentId) return fail(state, "Este item não pode ser editado.", "INVALID")
        const login = current.viewerLogin
        const viewerId = current.viewerId
        if (!login || !viewerId) {
          return fail(state, "Não foi possível identificar o usuário do token do GitHub.", "API")
        }
        if (item.assignees.includes(login)) return succeed(state)
        try {
          const token = await ghToken()
          await addAssigneesToContent({
            token,
            contentId: item.contentId,
            assigneeIds: [viewerId],
            signal: abort.signal,
          })
          item.assignees = [...item.assignees, login]
          bumpMutation(state)
          return succeed(state)
        } catch (error) {
          const detail = describeError(error)
          return fail(state, detail.message, detail.code)
        }
      },

      startSession: async (input, _context) => {
        const request = (input ?? {}) as { itemId: string; prompt?: string; board?: string }
        const state = findState(request.board)
        const rejected = (error: string, errorCode: string) => ({
          ok: false,
          error,
          errorCode,
          sessionID: "",
          directory: "",
          branch: "",
        })
        if (!configured || !state) {
          return rejected("Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        const current = state.snapshot
        if (!current) return rejected(state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        const item = findItem(state, request.itemId)
        if (!item) return rejected("Item não encontrado no quadro.", "NOT_FOUND")
        if (item.kind === "draft") return rejected("Este item não tem issue ou PR.", "INVALID")

        const existing = state.itemSessions.get(item.id)
        if (existing) {
          try {
            await ctx.session.get({ sessionID: existing.sessionID })
            return { ok: true, error: "", errorCode: "", ...existing }
          } catch {
            state.itemSessions.delete(item.id)
          }
        }

        if (!reposDir) {
          return rejected("Configure `reposDir` nas opções do plugin com a pasta dos clones locais.", "INVALID")
        }
        const plan = planWorktree({
          reposDir,
          worktreesDir,
          repo: item.repo,
          number: item.number,
          title: item.title,
        })
        let worktree: { directory: string; branch: string }
        try {
          worktree = await ensureWorktree({ plan, baseBranch })
        } catch (error) {
          return rejected(describeError(error).message, "API")
        }
        try {
          const text = String(request.prompt ?? "").trim() || `${item.title}\n${item.url}`.trim()
          const created = await ctx.session.create({
            title: `${plan.repoName}#${item.number} ${item.title}`.trim(),
            location: { directory: worktree.directory },
          })
          const sessionID = String((created as { id?: unknown } | null)?.id ?? "")
          if (!sessionID) return rejected("Não foi possível criar a sessão.", "API")
          const entry = { sessionID, directory: worktree.directory, branch: worktree.branch }
          state.itemSessions.set(item.id, entry)
          await persistSessions(state)
          try {
            await ctx.session.prompt({ sessionID, text })
          } catch {
            // The session exists already; a failed opening prompt must not orphan it.
          }
          if (autoMove && current.statusField && /^todo$|^to do$|a fazer|backlog/i.test(item.status)) {
            const target = current.statusField.options.find((candidate) =>
              /in progress|em andamento|doing/i.test(candidate.name),
            )
            if (target && target.id !== item.statusOptionId) {
              try {
                const token = await ghToken()
                await updateItemSingleSelect({
                  token,
                  projectId: current.projectId,
                  itemId: item.id,
                  fieldId: current.statusField.id,
                  optionId: target.id,
                  signal: abort.signal,
                })
                item.status = target.name
                item.statusOptionId = target.id
                state.statusSince.set(item.id, Date.now())
                await persistCache(state)
              } catch {
                // best-effort auto move on start
              }
            }
          }
          bumpMutation(state)
          return { ok: true, error: "", errorCode: "", ...entry }
        } catch (error) {
          const detail = describeError(error)
          return rejected(detail.message, detail.code)
        }
      },

      updateTitle: async (input, _context) => {
        const request = (input ?? {}) as { itemId: string; title: string; board?: string }
        const state = findState(request.board)
        if (!configured || !state) {
          return fail(state, "Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        if (!state.snapshot) return fail(state, state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        const item = findItem(state, request.itemId)
        if (!item) return fail(state, "Item não encontrado no quadro.", "NOT_FOUND")
        const title = String(request.title ?? "").trim()
        if (!title) return fail(state, "O título não pode ficar vazio.", "INVALID")
        if (item.kind === "draft" || !item.contentId) return fail(state, "Este item não pode ser editado.", "INVALID")
        try {
          const token = await ghToken()
          await updateItemTitle({
            token,
            contentId: item.contentId,
            kind: item.kind,
            title,
            signal: abort.signal,
          })
          item.title = title
          bumpMutation(state)
          return succeed(state)
        } catch (error) {
          const detail = describeError(error)
          return fail(state, detail.message, detail.code)
        }
      },

      setLabels: async (input, _context) => {
        const request = (input ?? {}) as { itemId: string; labelIds: string[]; board?: string }
        const state = findState(request.board)
        if (!configured || !state) {
          return fail(state, "Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        if (!state.snapshot) return fail(state, state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        const item = findItem(state, request.itemId)
        if (!item) return fail(state, "Item não encontrado no quadro.", "NOT_FOUND")
        if (item.kind === "draft" || !item.contentId) return fail(state, "Este item não pode ser editado.", "INVALID")

        const desired = [...new Set((request.labelIds ?? []).map((id) => String(id)))]
        const currentIds = item.labelDetails.filter((label) => label.id).map((label) => label.id)
        const labelIdsToAdd = desired.filter((id) => !currentIds.includes(id))
        const labelIdsToRemove = currentIds.filter((id) => !desired.includes(id))
        if (labelIdsToAdd.length === 0 && labelIdsToRemove.length === 0) return succeed(state)

        try {
          const token = await ghToken()
          if (labelIdsToAdd.length > 0) {
            await addLabelsToContent({
              token,
              contentId: item.contentId,
              labelIds: labelIdsToAdd,
              signal: abort.signal,
            })
          }
          if (labelIdsToRemove.length > 0) {
            await removeLabelsFromContent({
              token,
              contentId: item.contentId,
              labelIds: labelIdsToRemove,
              signal: abort.signal,
            })
          }
          const known = new Map<string, IssueLabel>()
          for (const label of item.labelDetails) known.set(label.id, label)
          for (const label of repoLabelCache.get(item.repo) ?? []) known.set(label.id, label)
          if (labelIdsToAdd.some((id) => !known.has(id))) {
            const labels = await fetchRepoLabels({ token, repo: item.repo, signal: abort.signal })
            repoLabelCache.set(item.repo, labels)
            for (const label of labels) known.set(label.id, label)
          }
          const next = desired
            .map((id) => known.get(id))
            .filter((label): label is IssueLabel => Boolean(label))
          item.labelDetails = next
          item.labels = next.map((label) => label.name)
          bumpMutation(state)
          return succeed(state)
        } catch (error) {
          const detail = describeError(error)
          return fail(state, detail.message, detail.code)
        }
      },

      createLabel: async (input, _context) => {
        const request = (input ?? {}) as {
          itemId: string
          name: string
          color: string
          description?: string
          board?: string
        }
        const state = findState(request.board)
        const rejected = (error: string, errorCode: string) => ({
          ...fail(state, error, errorCode),
          label: { ...EMPTY_LABEL },
        })
        if (!configured || !state) {
          return rejected("Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        if (!state.snapshot) return rejected(state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        const item = findItem(state, request.itemId)
        if (!item) return rejected("Item não encontrado no quadro.", "NOT_FOUND")
        const name = String(request.name ?? "").trim()
        if (!name) return rejected("O nome da label não pode ficar vazio.", "INVALID")
        if (item.kind === "draft" || !item.contentId || !item.repoId) {
          return rejected("Este item não pode receber labels.", "INVALID")
        }
        try {
          const token = await ghToken()
          const label = await createLabel({
            token,
            repositoryId: item.repoId,
            name,
            color: normalizeLabelColor(request.color ?? ""),
            description: request.description,
            signal: abort.signal,
          })
          await addLabelsToContent({
            token,
            contentId: item.contentId,
            labelIds: [label.id],
            signal: abort.signal,
          })
          const cached = repoLabelCache.get(item.repo)
          if (cached && !cached.some((entry) => entry.id === label.id)) cached.push(label)
          if (!item.labelDetails.some((entry) => entry.id === label.id)) item.labelDetails.push(label)
          item.labels = item.labelDetails.map((entry) => entry.name)
          bumpMutation(state)
          return { ok: true, error: "", errorCode: "", syncedAt: state.syncedAt, label }
        } catch (error) {
          const detail = describeError(error)
          return rejected(detail.message, detail.code)
        }
      },

      repoLabels: async (input, _context) => {
        const request = (input ?? {}) as { repo: string }
        const repo = String(request.repo ?? "").trim()
        if (!repo) return { ok: false, error: "Repositório não informado.", errorCode: "INVALID", labels: [] }
        try {
          const labels = await loadRepoLabels(repo)
          return { ok: true, error: "", errorCode: "", labels }
        } catch (error) {
          const detail = describeError(error)
          return { ok: false, error: detail.message, errorCode: detail.code, labels: [] }
        }
      },

      search: async (input, _context) => {
        const request = (input ?? {}) as { query?: string; board?: string }
        const state = findState(request.board)
        if (!configured || !state) {
          return {
            ok: false,
            error: "Configure `org` e `project` nas opções do plugin.",
            errorCode: "NOT_CONFIGURED",
            syncedAt: state?.syncedAt ?? 0,
            items: [],
          }
        }
        if (!state.snapshot) await syncOnce(state)
        if (!state.snapshot) {
          return {
            ok: false,
            error: state.lastError || "Não foi possível carregar o projeto.",
            errorCode: state.lastErrorCode || "API",
            syncedAt: state.syncedAt,
            items: [],
          }
        }
        const tokens = String(request.query ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean)
        const matched = state.snapshot.items.filter((item) => {
          if (tokens.length === 0) return true
          const haystack = [
            item.title,
            item.repo,
            `#${item.number}`,
            String(item.number),
            item.status,
            item.priority,
            ...item.labels,
            ...item.assignees,
          ]
            .join(" ")
            .toLowerCase()
          return tokens.every((token) => haystack.includes(token))
        })
        return {
          ok: true,
          error: "",
          errorCode: "",
          syncedAt: state.syncedAt,
          items: matched.map((item) =>
            itemDto(item, state.itemSessions.get(item.id)?.sessionID ?? "", state),
          ),
        }
      },

      moveItems: async (input, _context) => {
        const request = (input ?? {}) as { itemIds: string[]; optionId: string; board?: string }
        const state = findState(request.board)
        const rejected = (error: string, errorCode: string) => ({
          ok: false,
          error,
          errorCode,
          syncedAt: state?.syncedAt ?? 0,
          moved: 0,
        })
        if (!configured || !state) {
          return rejected("Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        const current = state.snapshot
        if (!current) {
          return rejected(state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        }
        const targetField = current.statusField
        if (!targetField) return rejected("Campo de status não existe no projeto.", "NOT_FOUND")
        const option = targetField.options.find((candidate) => candidate.id === request.optionId)
        if (!option) return rejected("Opção não encontrada no campo.", "NOT_FOUND")
        const ids = Array.isArray(request.itemIds) ? request.itemIds : []
        if (ids.length === 0) return rejected("Nenhum item selecionado.", "INVALID")
        const doneRe = /^done$|conclu|feito|finaliz/i
        const changes: Array<{ itemId: string; previousOptionId: string }> = []
        let firstError = ""
        try {
          const token = await ghToken()
          for (const itemId of ids) {
            const item = current.items.find((candidate) => candidate.id === itemId)
            if (!item) continue
            if (item.statusOptionId === option.id) continue
            if (doneRe.test(option.name) && item.subTotal > 0 && item.subCompleted < item.subTotal) {
              firstError = `Conclua os sub-itens de "${item.title}" antes de mover para ${option.name}.`
              continue
            }
            const previousOptionId = item.statusOptionId
            await updateItemSingleSelect({
              token,
              projectId: current.projectId,
              itemId: item.id,
              fieldId: targetField.id,
              optionId: option.id,
              signal: abort.signal,
            })
            item.status = option.name
            item.statusOptionId = option.id
            state.statusSince.set(item.id, Date.now())
            changes.push({ itemId: item.id, previousOptionId })
          }
        } catch (error) {
          const detail = describeError(error)
          if (changes.length > 0) {
            state.undoLast = changes
            bumpMutation(state)
            await persistCache(state)
            return {
              ok: true,
              error: detail.message,
              errorCode: "PARTIAL",
              syncedAt: state.syncedAt,
              moved: changes.length,
            }
          }
          return rejected(detail.message, detail.code)
        }
        if (changes.length > 0) {
          state.undoLast = changes
          bumpMutation(state)
          await persistCache(state)
          return {
            ok: true,
            error: firstError,
            errorCode: firstError ? "PARTIAL" : "",
            syncedAt: state.syncedAt,
            moved: changes.length,
          }
        }
        if (firstError) return rejected(firstError, "INVALID")
        return { ok: true, error: "", errorCode: "", syncedAt: state.syncedAt, moved: 0 }
      },

      undoLast: async (input, _context) => {
        const request = (input ?? {}) as { board?: string }
        const state = findState(request.board)
        if (!configured || !state || !state.snapshot) {
          return {
            ok: false,
            error: "Nada para desfazer.",
            errorCode: "INVALID",
            syncedAt: state?.syncedAt ?? 0,
            moved: 0,
          }
        }
        const entries = state.undoLast ?? []
        if (entries.length === 0) {
          return { ok: false, error: "Nada para desfazer.", errorCode: "INVALID", syncedAt: state.syncedAt, moved: 0 }
        }
        const current = state.snapshot
        const targetField = current.statusField
        if (!targetField) {
          return {
            ok: false,
            error: "Campo de status não existe no projeto.",
            errorCode: "NOT_FOUND",
            syncedAt: state.syncedAt,
            moved: 0,
          }
        }
        let restored = 0
        try {
          const token = await ghToken()
          for (const entry of entries) {
            const item = current.items.find((candidate) => candidate.id === entry.itemId)
            if (!item) continue
            if (item.statusOptionId === entry.previousOptionId) continue
            await updateItemSingleSelect({
              token,
              projectId: current.projectId,
              itemId: item.id,
              fieldId: targetField.id,
              optionId: entry.previousOptionId,
              signal: abort.signal,
            })
            const option = targetField.options.find((candidate) => candidate.id === entry.previousOptionId)
            if (option) {
              item.status = option.name
              item.statusOptionId = option.id
            } else {
              item.statusOptionId = entry.previousOptionId
            }
            state.statusSince.set(item.id, Date.now())
            restored += 1
          }
        } catch (error) {
          const detail = describeError(error)
          return { ok: false, error: detail.message, errorCode: detail.code, syncedAt: state.syncedAt, moved: restored }
        }
        state.undoLast = []
        bumpMutation(state)
        await persistCache(state)
        return { ok: true, error: "", errorCode: "", syncedAt: state.syncedAt, moved: restored }
      },

      addComment: async (input, _context) => {
        const request = (input ?? {}) as { itemId: string; body: string; board?: string }
        const state = findState(request.board)
        const rejected = (error: string, errorCode: string) => ({
          ok: false,
          error,
          errorCode,
          syncedAt: state?.syncedAt ?? 0,
          comment: { id: "", author: "", body: "", createdAt: "" },
        })
        if (!configured || !state) {
          return rejected("Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        if (!state.snapshot) {
          return rejected(state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        }
        const item = findItem(state, request.itemId)
        if (!item) return rejected("Item não encontrado no quadro.", "NOT_FOUND")
        const body = String(request.body ?? "").trim()
        if (!body) return rejected("O comentário não pode ficar vazio.", "INVALID")
        if (item.kind === "draft" || !item.contentId) {
          return rejected("Este item não pode receber comentários.", "INVALID")
        }
        try {
          const token = await ghToken()
          const comment = await addCommentToContent({
            token,
            subjectId: item.contentId,
            body,
            signal: abort.signal,
          })
          item.comments = [...(item.comments ?? []), comment].slice(-10)
          item.commentCount = (item.commentCount ?? 0) + 1
          bumpMutation(state)
          return { ok: true, error: "", errorCode: "", syncedAt: state.syncedAt, comment }
        } catch (error) {
          const detail = describeError(error)
          return rejected(detail.message, detail.code)
        }
      },

      comments: async (input, _context) => {
        const request = (input ?? {}) as { itemId: string; board?: string }
        const state = findState(request.board)
        const rejected = (error: string, errorCode: string) => ({
          ok: false,
          error,
          errorCode,
          syncedAt: state?.syncedAt ?? 0,
          comments: [],
          commentCount: 0,
        })
        if (!configured || !state) {
          return rejected("Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        if (!state.snapshot) {
          return rejected(state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        }
        const item = findItem(state, request.itemId)
        if (!item) return rejected("Item não encontrado no quadro.", "NOT_FOUND")
        if (item.kind === "draft" || !item.contentId) {
          return {
            ok: true,
            error: "",
            errorCode: "",
            syncedAt: state.syncedAt,
            comments: item.comments ?? [],
            commentCount: item.commentCount ?? 0,
          }
        }
        try {
          const token = await ghToken()
          const result = await fetchItemComments({ token, contentId: item.contentId, signal: abort.signal })
          item.comments = result.comments
          item.commentCount = result.totalCount
          return {
            ok: true,
            error: "",
            errorCode: "",
            syncedAt: state.syncedAt,
            comments: result.comments,
            commentCount: result.totalCount,
          }
        } catch (error) {
          const detail = describeError(error)
          return rejected(detail.message, detail.code)
        }
      },

      mergePr: async (input, _context) => {
        const request = (input ?? {}) as { itemId: string; method?: string; board?: string }
        const state = findState(request.board)
        if (!configured || !state) {
          return fail(state, "Configure `org` e `project` nas opções do plugin.", "NOT_CONFIGURED")
        }
        if (!state.snapshot) await syncOnce(state)
        const current = state.snapshot
        if (!current) {
          return fail(state, state.lastError || "Não foi possível carregar o projeto.", state.lastErrorCode || "API")
        }
        const item = findItem(state, request.itemId)
        if (!item) return fail(state, "Item não encontrado no quadro.", "NOT_FOUND")
        if (!item.prId) return fail(state, "Este item não tem um pull request vinculado.", "INVALID")
        if ((item.prState || "").toUpperCase() !== "OPEN") {
          return fail(state, "O pull request não está aberto.", "INVALID")
        }
        try {
          const token = await ghToken()
          await mergePullRequest({
            token,
            pullRequestId: item.prId,
            method: request.method,
            expectedHeadOid: item.prHeadOid || undefined,
            signal: abort.signal,
          })
          item.prState = "MERGED"
          bumpMutation(state)
          return succeed(state)
        } catch (error) {
          const detail = describeError(error)
          return fail(state, detail.message, detail.code)
        }
      },
    })

    function safeEmit(name: string, payload: unknown): void {
      try {
        const result = (registration.events as any).emit(name, payload)
        if (result && typeof result.then === "function") result.catch(() => {})
      } catch {
        // event delivery is best-effort
      }
    }

    alertSink = (payload) => {
      safeEmit("alert", payload)
    }

    announce = () => {
      const latest = boards.reduce((max, state) => Math.max(max, state.syncedAt), 0)
      safeEmit("updated", { syncedAt: latest })
    }

    async function syncAll(): Promise<void> {
      for (const state of boards) await syncOnce(state)
    }

    if (configured) void syncAll().then(announce)
    const timer = configured
      ? setInterval(() => {
          void syncAll().then(announce)
        }, syncIntervalSeconds * 1000)
      : null

    return () => {
      if (timer) clearInterval(timer)
      abort.abort()
    }
  },
})
