import type { BoardField, BoardItem, BoardSnapshot, IssueComment, IssueFieldDef, IssueLabel } from "./github.ts"

export const CACHE_VERSION = 2

export interface CachedBoard {
  version: number
  syncedAt: number
  snapshot: BoardSnapshot
}

export function cacheKey(org: string, project: number): string {
  return `board:${org.trim().toLowerCase()}/${project}`
}

export function encodeBoard(snapshot: BoardSnapshot, syncedAt: number): CachedBoard {
  return { version: CACHE_VERSION, syncedAt, snapshot }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function asBoolean(value: unknown): boolean {
  return value === true
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []
}

function normalizeLabel(raw: any): IssueLabel {
  const value = raw && typeof raw === "object" ? raw : {}
  return { id: asString(value.id), name: asString(value.name), color: asString(value.color) }
}

function normalizeComment(raw: any): IssueComment {
  const value = raw && typeof raw === "object" ? raw : {}
  return {
    id: asString(value.id),
    author: asString(value.author),
    body: asString(value.body),
    createdAt: asString(value.createdAt),
  }
}

/**
 * Fill in defaults for every BoardItem field so an older or partially written
 * cache never breaks the strict board DTO schema.
 */
export function normalizeItem(raw: any): BoardItem {
  const value = raw && typeof raw === "object" ? raw : {}
  const kind = value.kind === "pull_request" || value.kind === "draft" ? value.kind : "issue"
  const labels = asStrings(value.labels)
  const labelDetails: IssueLabel[] = Array.isArray(value.labelDetails)
    ? value.labelDetails.map(normalizeLabel)
    : labels.map((name) => ({ id: "", name, color: "" }))
  const comments = Array.isArray(value.comments) ? value.comments.map(normalizeComment) : []
  return {
    id: asString(value.id),
    title: asString(value.title),
    url: asString(value.url),
    repo: asString(value.repo),
    number: asNumber(value.number),
    kind,
    state: asString(value.state),
    contentId: asString(value.contentId),
    repoId: asString(value.repoId),
    labels: labels.length > 0 ? labels : labelDetails.map((label) => label.name),
    labelDetails,
    assignees: asStrings(value.assignees),
    status: asString(value.status),
    statusOptionId: asString(value.statusOptionId),
    priority: asString(value.priority),
    priorityOptionId: asString(value.priorityOptionId),
    startDate: asString(value.startDate),
    targetDate: asString(value.targetDate),
    iteration: asString(value.iteration),
    iterationId: asString(value.iterationId),
    prNumber: asNumber(value.prNumber),
    prUrl: asString(value.prUrl),
    prState: asString(value.prState),
    prDraft: asBoolean(value.prDraft),
    prReview: asString(value.prReview),
    prChecks: asString(value.prChecks),
    subTotal: asNumber(value.subTotal),
    subCompleted: asNumber(value.subCompleted),
    blockedBy: asNumber(value.blockedBy),
    prId: asString(value.prId),
    comments,
    commentCount: asNumber(value.commentCount) || comments.length,
    prHeadOid: asString(value.prHeadOid),
    statusUpdatedAt: asNumber(value.statusUpdatedAt),
  }
}

function normalizeField(raw: any): BoardField {
  const value = raw && typeof raw === "object" ? raw : {}
  const options = Array.isArray(value.options)
    ? value.options
        .filter((option: any) => option && typeof option === "object")
        .map((option: any) => ({
          id: asString(option.id),
          name: asString(option.name),
          color: asString(option.color),
        }))
    : []
  return {
    id: asString(value.id),
    name: asString(value.name),
    dataType: asString(value.dataType),
    options,
    issueFieldId: asString(value.issueFieldId),
  }
}

function normalizeIssueField(raw: any): IssueFieldDef {
  const value = raw && typeof raw === "object" ? raw : {}
  return {
    id: asString(value.id),
    name: asString(value.name),
    dataType: asString(value.dataType),
    options: Array.isArray(value.options)
      ? value.options.map((option: any) => ({
          id: asString(option?.id),
          name: asString(option?.name),
          color: asString(option?.color),
        }))
      : [],
  }
}

function normalizeFieldOrNull(raw: any): BoardField | null {
  if (!raw || typeof raw !== "object") return null
  return normalizeField(raw)
}

export function normalizeSnapshot(raw: any): BoardSnapshot {
  const value = raw && typeof raw === "object" ? raw : {}
  const fields = Array.isArray(value.fields) ? value.fields.map(normalizeField) : []
  return {
    fetchedAt: asNumber(value.fetchedAt),
    owner: asString(value.owner),
    projectNumber: asNumber(value.projectNumber),
    projectId: asString(value.projectId),
    projectTitle: asString(value.projectTitle),
    projectUrl: asString(value.projectUrl),
    fields,
    statusField: normalizeFieldOrNull(value.statusField),
    priorityField: normalizeFieldOrNull(value.priorityField),
    startDateField: normalizeFieldOrNull(value.startDateField),
    targetDateField: normalizeFieldOrNull(value.targetDateField),
    iterationField: normalizeFieldOrNull(value.iterationField),
    issueFields: Array.isArray(value.issueFields) ? value.issueFields.map(normalizeIssueField) : [],
    viewerLogin: asString(value.viewerLogin),
    viewerId: asString(value.viewerId),
    items: Array.isArray(value.items) ? value.items.map(normalizeItem) : [],
  }
}

export function decodeBoard(raw: unknown): CachedBoard | null {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Partial<CachedBoard>
  if (value.version !== CACHE_VERSION) return null
  if (typeof value.syncedAt !== "number" || !Number.isFinite(value.syncedAt)) return null
  const snapshot = value.snapshot as Partial<BoardSnapshot> | undefined
  if (!snapshot || typeof snapshot !== "object") return null
  if (!Array.isArray(snapshot.items) || !Array.isArray(snapshot.fields)) return null
  if (typeof snapshot.projectId !== "string") return null
  return { version: CACHE_VERSION, syncedAt: value.syncedAt, snapshot: normalizeSnapshot(snapshot) }
}
