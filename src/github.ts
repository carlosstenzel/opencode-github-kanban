import { execFile } from "node:child_process"
import { promisify } from "node:util"

export const GRAPHQL_URL = "https://api.github.com/graphql"

export type GithubErrorCode = "NO_TOKEN" | "SCOPE" | "NOT_FOUND" | "RATE_LIMIT" | "AUTH" | "API"

export class GithubError extends Error {
  code: GithubErrorCode
  retryAt?: number

  constructor(code: GithubErrorCode, message: string, retryAt?: number) {
    super(message)
    this.name = "GithubError"
    this.code = code
    this.retryAt = retryAt
  }
}

export interface SelectOption {
  id: string
  name: string
  color: string
}

export interface BoardField {
  id: string
  name: string
  dataType: string
  options: SelectOption[]
  issueFieldId: string
}

export interface IssueFieldDef {
  id: string
  name: string
  dataType: string
  options: SelectOption[]
}

export type BoardItemKind = "issue" | "pull_request" | "draft"

export interface PrStatus {
  id: string
  headOid: string
  number: number
  url: string
  state: string
  isDraft: boolean
  reviewDecision: string
  checks: string
}

export interface IssueLabel {
  id: string
  name: string
  color: string
}

export interface IssueComment {
  id: string
  author: string
  body: string
  createdAt: string
}

export interface BoardItem {
  id: string
  title: string
  url: string
  repo: string
  number: number
  kind: BoardItemKind
  state: string
  contentId: string
  repoId: string
  labels: string[]
  labelDetails: IssueLabel[]
  assignees: string[]
  status: string
  statusOptionId: string
  priority: string
  priorityOptionId: string
  startDate: string
  targetDate: string
  iteration: string
  iterationId: string
  prNumber: number
  prUrl: string
  prState: string
  prDraft: boolean
  prReview: string
  prChecks: string
  subTotal: number
  subCompleted: number
  blockedBy: number
  prId: string
  comments: IssueComment[]
  commentCount: number
  prHeadOid: string
  statusUpdatedAt: number
}

export interface BoardSnapshot {
  fetchedAt: number
  owner: string
  projectNumber: number
  projectId: string
  projectTitle: string
  projectUrl: string
  fields: BoardField[]
  statusField: BoardField | null
  priorityField: BoardField | null
  startDateField: BoardField | null
  targetDateField: BoardField | null
  iterationField: BoardField | null
  issueFields: IssueFieldDef[]
  viewerLogin: string
  viewerId: string
  items: BoardItem[]
}

const SCOPE_HINT = "gh auth refresh -h github.com -s read:project -s project"

/* Token ----------------------------------------------------------------------------------------- */

export interface GhTokenOptions {
  env?: Record<string, string | undefined>
  runGhToken?: () => Promise<string>
}

async function readGhTokenCommand(): Promise<string> {
  const run = promisify(execFile)
  const { stdout } = await run("gh", ["auth", "token"], { timeout: 15_000 })
  return String(stdout)
}

export async function ghToken(options: GhTokenOptions = {}): Promise<string> {
  const env = options.env ?? process.env
  const fromEnv = String(env.GITHUB_TOKEN ?? env.GH_TOKEN ?? "").trim()
  if (fromEnv) return fromEnv
  try {
    const raw = options.runGhToken ? await options.runGhToken() : await readGhTokenCommand()
    const token = String(raw ?? "").trim()
    if (token) return token
  } catch {
    // fall through to the error below
  }
  throw new GithubError(
    "NO_TOKEN",
    "Nenhum token do GitHub encontrado. Rode `gh auth login` ou defina GITHUB_TOKEN.",
  )
}

/* GraphQL --------------------------------------------------------------------------------------- */

interface GraphQLError {
  type?: string
  message?: string
  path?: Array<string | number>
}

interface GraphQLBody {
  data?: any
  errors?: GraphQLError[]
}

export interface GraphQLRequestOptions {
  token: string
  query: string
  variables?: Record<string, unknown>
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

function errorFromResponse(
  status: number,
  bodyText: string,
  body: GraphQLBody | null,
  headers: Headers,
): GithubError {
  const errors = Array.isArray(body?.errors) ? body.errors : []
  const types = new Set(
    errors
      .map((entry) => String(entry?.type ?? "").trim().toUpperCase())
      .filter(Boolean),
  )
  const messages = errors.map((entry) => String(entry?.message ?? "").trim()).filter(Boolean)
  const messageText = messages.join(" ").toLowerCase()
  const remaining = headers.get("x-ratelimit-remaining")

  const retryReset = headers.get("x-ratelimit-reset")
  const retryAfter = headers.get("retry-after")
  let retryAt = 0
  if (retryReset) {
    const seconds = Number(retryReset)
    if (Number.isFinite(seconds) && seconds > 0) retryAt = seconds * 1000
  }
  if (!retryAt && retryAfter) {
    const delay = Number(retryAfter)
    if (Number.isFinite(delay) && delay > 0) retryAt = Date.now() + delay * 1000
  }
  if (
    status === 429 ||
    types.has("RATE_LIMITED") ||
    remaining === "0" ||
    messageText.includes("rate limit")
  ) {
    const hint = retryAt > 0 ? ` Ser\u00e1 renovado em ${new Date(retryAt).toISOString()}.` : ""
    return new GithubError(
      "RATE_LIMIT",
      `Limite de requisições da API do GitHub atingido.${hint}`,
      retryAt > 0 ? retryAt : undefined,
    )
  }
  if (status === 401 || types.has("UNAUTHENTICATED") || messageText.includes("bad credentials")) {
    return new GithubError("AUTH", "Token do GitHub inválido ou expirado. Rode `gh auth login` novamente.")
  }
  if (
    status === 403 ||
    types.has("INSUFFICIENT_SCOPES") ||
    types.has("FORBIDDEN") ||
    messageText.includes("insufficient_scopes") ||
    messageText.includes("read:project") ||
    messageText.includes("has not been granted the required scopes") ||
    messageText.includes("resource not accessible")
  ) {
    return new GithubError("SCOPE", `O token do GitHub não tem acesso a Projects. Rode: ${SCOPE_HINT}`)
  }
  if (
    types.has("NOT_FOUND") ||
    messageText.includes("could not resolve to a projectv2") ||
    messageText.includes("could not resolve to an organization") ||
    messageText.includes("could not resolve to a user") ||
    messageText.includes("could not resolve to a repository")
  ) {
    return new GithubError("NOT_FOUND", "Projeto não encontrado. Confira `org` e `project` nas opções do plugin.")
  }
  const detail = messages[0] ?? bodyText.slice(0, 200)
  return new GithubError("API", `Falha na API do GitHub (HTTP ${status}): ${detail}`)
}

export async function graphqlRequest<T = any>(options: GraphQLRequestOptions): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch
  const response = await fetchImpl(GRAPHQL_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${options.token}`,
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "opencode-github-kanban",
    },
    body: JSON.stringify({ query: options.query, variables: options.variables ?? {} }),
    signal: options.signal,
  })
  const bodyText = await response.text()
  let body: GraphQLBody | null = null
  try {
    body = JSON.parse(bodyText) as GraphQLBody
  } catch {
    body = null
  }
  if (!response.ok) throw errorFromResponse(response.status, bodyText, body, response.headers)
  const errors = Array.isArray(body?.errors) ? body.errors : []
  const data = (body?.data ?? null) as T
  if (errors.length > 0) {
    // GitHub Projects answers partial errors (one inaccessible item) with data + errors.
    // Keep the data and let the parser hide the unreadable items; anything else fails.
    const partial =
      data !== null &&
      typeof data === "object" &&
      errors.every(
        (entry) => Array.isArray(entry?.path) && entry.path.some((segment) => segment === "items"),
      )
    if (!partial) throw errorFromResponse(response.status, bodyText, body, response.headers)
  }
  return data
}

export interface RateLimitInfo {
  remaining: number
  resetAt: number
}

export interface FetchRateLimitOptions {
  token: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export const RATE_LIMIT_QUERY = `query GitHubKanbanRateLimit {
  rateLimit {
    remaining
    resetAt
  }
}`

export async function fetchRateLimit(options: FetchRateLimitOptions): Promise<RateLimitInfo> {
  const data = await graphqlRequest<{ rateLimit?: { remaining?: number; resetAt?: string } }>({
    token: options.token,
    query: RATE_LIMIT_QUERY,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
  const rate = data?.rateLimit ?? {}
  const remaining = Number(rate.remaining)
  const resetAt = Date.parse(String(rate.resetAt ?? ""))
  return {
    remaining: Number.isFinite(remaining) ? remaining : 0,
    resetAt: Number.isFinite(resetAt) ? resetAt : 0,
  }
}

/* Queries --------------------------------------------------------------------------------------- */

const PROJECT_FIELDS = `
  id
  title
  url
  fields(first: 50) {
    nodes {
      __typename
      ... on ProjectV2FieldCommon {
        id
        name
        dataType
      }
      ... on ProjectV2SingleSelectField {
        options {
          id
          name
          color
        }
      }
      ... on ProjectV2IterationField {
        configuration {
          iterations {
            id
            title
          }
        }
      }
    }
  }
  items(first: 100, after: $after) {
    pageInfo {
      hasNextPage
      endCursor
    }
    nodes {
      id
      fieldValues(first: 30) {
        nodes {
          ... on ProjectV2ItemFieldSingleSelectValue {
            name
            optionId
            updatedAt
            field {
              ... on ProjectV2FieldCommon {
                id
                name
              }
            }
          }
          ... on ProjectV2ItemFieldTextValue {
            text
            field {
              ... on ProjectV2FieldCommon {
                id
                name
              }
            }
          }
          ... on ProjectV2ItemFieldDateValue {
            date
            field {
              ... on ProjectV2FieldCommon {
                id
                name
              }
            }
          }
          ... on ProjectV2ItemFieldNumberValue {
            number
            field {
              ... on ProjectV2FieldCommon {
                id
                name
              }
            }
          }
          ... on ProjectV2ItemFieldIterationValue {
            title
            iterationId
            field {
              ... on ProjectV2FieldCommon {
                id
                name
              }
            }
          }
          ... on ProjectV2ItemIssueFieldValue {
            field {
              ... on ProjectV2FieldCommon {
                id
                name
                dataType
              }
            }
            issueFieldValue {
              __typename
              ... on IssueFieldSingleSelectValue {
                name
                optionId
                value
              }
              ... on IssueFieldDateValue {
                value
              }
              ... on IssueFieldNumberValue {
                value
              }
              ... on IssueFieldTextValue {
                value
              }
            }
          }
        }
      }
      content {
        __typename
        ... on Issue {
          id
          number
          title
          url
          state
          repository {
            id
            nameWithOwner
          }
          labels(first: 20) {
            nodes {
              id
              name
              color
            }
          }
          assignees(first: 10) {
            nodes {
              login
            }
          }
          comments {
            totalCount
          }
          subIssuesSummary {
            total
            completed
          }
          issueDependenciesSummary {
            blockedBy
            totalBlockedBy
          }
          closedByPullRequestsReferences(first: 5) {
            nodes {
              id
              number
              url
              state
              isDraft
              reviewDecision
              headRefOid
              commits(last: 1) {
                nodes {
                  commit {
                    statusCheckRollup {
                      state
                    }
                  }
                }
              }
            }
          }
        }
        ... on PullRequest {
          id
          number
          title
          url
          state
          isDraft
          reviewDecision
          headRefOid
          repository {
            id
            nameWithOwner
          }
          labels(first: 20) {
            nodes {
              id
              name
              color
            }
          }
          assignees(first: 10) {
            nodes {
              login
            }
          }
          comments {
            totalCount
          }
          commits(last: 1) {
            nodes {
              commit {
                statusCheckRollup {
                  state
                }
              }
            }
          }
        }
        ... on DraftIssue {
          title
        }
      }
    }
  }
`

const ISSUE_FIELDS_SELECTION = `
  issueFields(first: 50) {
    nodes {
      __typename
      ... on IssueFieldCommon {
        name
        dataType
      }
      ... on IssueFieldSingleSelect {
        id
        options {
          id
          name
        }
      }
      ... on IssueFieldMultiSelect {
        id
        options {
          id
          name
        }
      }
      ... on IssueFieldDate {
        id
      }
      ... on IssueFieldText {
        id
      }
      ... on IssueFieldNumber {
        id
      }
    }
  }
`

const ORGANIZATION_QUERY = `query GitHubKanbanOrganizationProject($owner: String!, $number: Int!, $after: String) {
  viewer {
    login
    id
  }
  organization(login: $owner) {
    ${ISSUE_FIELDS_SELECTION}
    projectV2(number: $number) {
      ${PROJECT_FIELDS}
    }
  }
}`

const USER_QUERY = `query GitHubKanbanUserProject($owner: String!, $number: Int!, $after: String) {
  viewer {
    login
    id
  }
  user(login: $owner) {
    ${ISSUE_FIELDS_SELECTION}
    projectV2(number: $number) {
      ${PROJECT_FIELDS}
    }
  }
}`

const UPDATE_FIELD_MUTATION = `mutation GitHubKanbanUpdateField($input: UpdateProjectV2ItemFieldValueInput!) {
  updateProjectV2ItemFieldValue(input: $input) {
    projectV2Item {
      id
    }
  }
}`

const CLEAR_ITEM_FIELD_MUTATION = `mutation GitHubKanbanClearField($input: ClearProjectV2ItemFieldValueInput!) {
  clearProjectV2ItemFieldValue(input: $input) {
    projectV2Item {
      id
    }
  }
}`

const DELETE_ISSUE_FIELD_VALUE_MUTATION = `mutation GitHubKanbanDeleteIssueField($input: DeleteIssueFieldValueInput!) {
  deleteIssueFieldValue(input: $input) {
    issue {
      id
    }
    success
  }
}`

/* Parsing --------------------------------------------------------------------------------------- */

function textValue(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function toCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.floor(value))
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed))
  }
  return 0
}

function toTimestamp(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value > 0 ? Math.floor(value) : 0
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function normalizeFieldName(name: string): string {
  return name.trim().toLowerCase()
}

const START_NAMES = new Set(["start date", "startdate", "start", "data de início", "data de inicio", "início", "inicio"])
const TARGET_NAMES = new Set([
  "target date",
  "targetdate",
  "target",
  "due date",
  "due",
  "data de entrega",
  "entrega",
  "prazo",
  "data alvo",
])

function findStatusField(fields: BoardField[]): BoardField | null {
  const named = fields.find((field) => {
    const name = normalizeFieldName(field.name)
    return name === "status" || name === "estado" || name === "situação" || name === "situacao"
  })
  if (named && named.options.length > 0) return named
  const fallback = fields.find((field) => {
    const name = normalizeFieldName(field.name)
    return (
      field.options.length > 0 &&
      name !== "priority" &&
      name !== "prioridade" &&
      name !== "prioridad"
    )
  })
  return fallback ?? null
}

function findPriorityField(fields: BoardField[]): BoardField | null {
  return (
    fields.find((field) => {
      const name = normalizeFieldName(field.name)
      return name === "priority" || name === "prioridade" || name === "prioridad"
    }) ?? null
  )
}

function findStartDateField(fields: BoardField[]): BoardField | null {
  return fields.find((field) => START_NAMES.has(normalizeFieldName(field.name))) ?? null
}

function findTargetDateField(fields: BoardField[]): BoardField | null {
  return fields.find((field) => TARGET_NAMES.has(normalizeFieldName(field.name))) ?? null
}

function findIterationField(fields: BoardField[]): BoardField | null {
  return fields.find((field) => field.dataType === "ITERATION") ?? null
}

export function parseIssueFields(data: any): IssueFieldDef[] {
  const container = data?.organization ?? data?.user ?? null
  const nodes = Array.isArray(container?.issueFields?.nodes) ? container.issueFields.nodes : []
  return nodes
    .filter((node: any) => node && textValue(node.id) && textValue(node.name))
    .map((node: any) => ({
      id: textValue(node.id),
      name: textValue(node.name),
      dataType: textValue(node.dataType),
      options: Array.isArray(node.options)
        ? node.options
            .filter((option: any) => option && textValue(option.id))
            .map((option: any) => ({
              id: textValue(option.id),
              name: textValue(option.name),
              color: textValue(option.color),
            }))
        : [],
    }))
}

function checksFromCommits(commits: any): string {
  const commit = Array.isArray(commits?.nodes) ? commits.nodes[0]?.commit : null
  return textValue(commit?.statusCheckRollup?.state)
}

function parsePrStatus(content: any, kind: BoardItemKind): PrStatus | null {
  if (kind === "pull_request") {
    return {
      id: textValue(content.id),
      headOid: textValue(content.headRefOid),
      number: typeof content.number === "number" ? content.number : 0,
      url: textValue(content.url),
      state: textValue(content.state),
      isDraft: content.isDraft === true,
      reviewDecision: textValue(content.reviewDecision),
      checks: checksFromCommits(content.commits),
    }
  }
  if (kind !== "issue") return null
  const nodes = Array.isArray(content.closedByPullRequestsReferences?.nodes)
    ? content.closedByPullRequestsReferences.nodes
    : []
  const candidates: PrStatus[] = nodes
    .filter((node: any) => node && typeof node.number === "number")
    .map((node: any) => ({
      id: textValue(node.id),
      headOid: textValue(node.headRefOid),
      number: node.number,
      url: textValue(node.url),
      state: textValue(node.state),
      isDraft: node.isDraft === true,
      reviewDecision: textValue(node.reviewDecision),
      checks: checksFromCommits(node.commits),
    }))
  if (candidates.length === 0) return null
  return candidates.find((candidate) => candidate.state === "OPEN") ?? candidates[0]
}

function parseItem(
  node: any,
  statusField: BoardField | null,
  priorityField: BoardField | null,
): BoardItem {
  const content = node.content ?? {}
  const typeName = textValue(content.__typename)
  const kind: BoardItemKind =
    typeName === "Issue" ? "issue" : typeName === "PullRequest" ? "pull_request" : "draft"

  const labelDetails: IssueLabel[] = Array.isArray(content.labels?.nodes)
    ? content.labels.nodes
        .filter((label: any) => label && textValue(label.name))
        .map((label: any) => ({
          id: textValue(label.id),
          name: textValue(label.name),
          color: textValue(label.color),
        }))
    : []

  const pr = parsePrStatus(content, kind)

  const item: BoardItem = {
    id: String(node.id),
    title: textValue(content.title),
    url: textValue(content.url),
    repo: textValue(content.repository?.nameWithOwner),
    number: typeof content.number === "number" ? content.number : 0,
    kind,
    state: textValue(content.state),
    contentId: textValue(content.id),
    repoId: textValue(content.repository?.id),
    labels: labelDetails.map((label) => label.name),
    labelDetails,
    assignees: Array.isArray(content.assignees?.nodes)
      ? content.assignees.nodes.map((assignee: any) => textValue(assignee?.login)).filter(Boolean)
      : [],
    status: "",
    statusOptionId: "",
    priority: "",
    priorityOptionId: "",
    startDate: "",
    targetDate: "",
    iteration: "",
    iterationId: "",
    prNumber: pr ? pr.number : 0,
    prUrl: pr ? pr.url : "",
    prState: pr ? pr.state : "",
    prDraft: pr ? pr.isDraft : false,
    prReview: pr ? pr.reviewDecision : "",
    prChecks: pr ? pr.checks : "",
    subTotal: 0,
    subCompleted: 0,
    blockedBy: 0,
    prId: pr ? pr.id : "",
    comments: [],
    commentCount: 0,
    prHeadOid: pr ? pr.headOid : "",
    statusUpdatedAt: 0,
  }

  const subSummary = content.subIssuesSummary
  if (subSummary && typeof subSummary === "object") {
    item.subTotal = toCount(subSummary.total)
    item.subCompleted = toCount(subSummary.completed)
  }
  const depsSummary = content.issueDependenciesSummary
  if (depsSummary && typeof depsSummary === "object") {
    item.blockedBy = toCount(depsSummary.blockedBy)
  }
  const comments = content.comments
  if (comments && typeof comments === "object") {
    item.commentCount = toCount(comments.totalCount)
    if (Array.isArray(comments.nodes)) {
      item.comments = comments.nodes
        .filter((comment: any) => comment && typeof comment === "object")
        .map((comment: any) => ({
          id: textValue(comment.id),
          author: textValue(comment.author?.login),
          body: textValue(comment.body),
          createdAt: textValue(comment.createdAt),
        }))
    }
  }

  const values = Array.isArray(node.fieldValues?.nodes) ? node.fieldValues.nodes : []
  for (const value of values) {
    if (!value || typeof value !== "object") continue
    const field = value.field ?? {}
    const fieldId = textValue(field.id)
    const fieldName = normalizeFieldName(textValue(field.name))

    const issueValue =
      value.issueFieldValue && typeof value.issueFieldValue === "object" ? value.issueFieldValue : null
    if (issueValue) {
      const raw = issueValue.value
      const rawText =
        typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : ""
      const optionName = textValue(issueValue.name) || rawText
      const optionId = textValue(issueValue.optionId)
      if (statusField && fieldId === statusField.id) {
        item.status = optionName
        item.statusOptionId = optionId
        item.statusUpdatedAt = toTimestamp(value.updatedAt)
      } else if (priorityField && fieldId === priorityField.id) {
        item.priority = optionName
        item.priorityOptionId = optionId
      } else if (START_NAMES.has(fieldName)) {
        item.startDate = rawText
      } else if (TARGET_NAMES.has(fieldName)) {
        item.targetDate = rawText
      }
      continue
    }

    if (statusField && fieldId === statusField.id) {
      item.status = textValue(value.name) || textValue(value.text)
      item.statusOptionId = textValue(value.optionId)
      item.statusUpdatedAt = toTimestamp(value.updatedAt)
    } else if (priorityField && fieldId === priorityField.id) {
      item.priority = textValue(value.name) || textValue(value.text)
      item.priorityOptionId = textValue(value.optionId)
    } else if (START_NAMES.has(fieldName)) {
      item.startDate = textValue(value.date)
    } else if (TARGET_NAMES.has(fieldName)) {
      item.targetDate = textValue(value.date)
    }

    if (typeof value.iterationId === "string" && value.iterationId.length > 0) {
      item.iteration = textValue(value.title)
      item.iterationId = value.iterationId
    }
  }

  return item
}

export function parseProject(
  project: any,
  owner: string,
  projectNumber: number,
  fetchedAt = Date.now(),
  issueFields: IssueFieldDef[] = [],
): BoardSnapshot {
  const rawFields = Array.isArray(project?.fields?.nodes) ? project.fields.nodes : []
  const baseFields: BoardField[] = rawFields
    .filter((node: any) => node && typeof node.id === "string")
    .map((node: any) => {
      const options: SelectOption[] = []
      if (Array.isArray(node.options)) {
        for (const option of node.options) {
          if (option && typeof option.id === "string") {
            options.push({
              id: String(option.id),
              name: textValue(option.name),
              color: textValue(option.color),
            })
          }
        }
      }
      const iterations = Array.isArray(node.configuration?.iterations) ? node.configuration.iterations : []
      for (const iteration of iterations) {
        if (iteration && typeof iteration.id === "string") {
          options.push({
            id: String(iteration.id),
            name: textValue(iteration.title),
            color: "",
          })
        }
      }
      return {
        id: String(node.id),
        name: textValue(node.name),
        dataType: textValue(node.dataType),
        options,
        issueFieldId: "",
      }
    })

  const fields: BoardField[] = baseFields.map((field) => {
    const name = normalizeFieldName(field.name)
    const match = issueFields.find((def) => {
      if (normalizeFieldName(def.name) !== name) return false
      return !field.dataType || !def.dataType || field.dataType === def.dataType
    })
    if (!match) return field
    return {
      ...field,
      issueFieldId: match.id,
      options: field.options.length > 0 ? field.options : match.options.map((option) => ({ ...option })),
    }
  })

  const statusField = findStatusField(fields)
  const priorityField = findPriorityField(fields)
  const startDateField = findStartDateField(fields)
  const targetDateField = findTargetDateField(fields)
  const iterationField = findIterationField(fields)
  const rawItems = Array.isArray(project?.items?.nodes) ? project.items.nodes : []
  const items: BoardItem[] = rawItems
    .filter((node: any) => node && typeof node.id === "string")
    .map((node: any) => parseItem(node, statusField, priorityField))

  return {
    fetchedAt,
    owner,
    projectNumber,
    projectId: textValue(project?.id),
    projectTitle: textValue(project?.title),
    projectUrl: textValue(project?.url),
    fields,
    statusField,
    priorityField,
    startDateField,
    targetDateField,
    iterationField,
    issueFields,
    viewerLogin: "",
    viewerId: "",
    items,
  }
}

/* Fetching -------------------------------------------------------------------------------------- */

export interface FetchBoardOptions {
  owner: string
  projectNumber: number
  token?: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  now?: () => number
}

type ProjectKind = "organization" | "user"

interface ProjectPage {
  project: any
  viewer: any
  issueFields: any
}

async function fetchProjectPage(
  kind: ProjectKind,
  owner: string,
  projectNumber: number,
  after: string | null,
  options: { token: string; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<ProjectPage> {
  const query = kind === "organization" ? ORGANIZATION_QUERY : USER_QUERY
  const variables = { owner, number: projectNumber, after }
  let data: any
  try {
    data = await graphqlRequest<any>({
      token: options.token,
      query,
      variables,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    })
  } catch (error) {
    // issueFields is a preview connection: some hosts/accounts reject it. Retry
    // without it so the board still loads (fields fall back to project values).
    if (!(error instanceof GithubError) || !/issueFields|IssueField/i.test(error.message)) throw error
    data = await graphqlRequest<any>({
      token: options.token,
      query: query.replace(ISSUE_FIELDS_SELECTION, ""),
      variables,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    })
  }
  const container = kind === "organization" ? data?.organization : data?.user
  return {
    project: container?.projectV2 ?? null,
    viewer: data?.viewer ?? null,
    issueFields: container?.issueFields ?? null,
  }
}

export async function fetchBoard(options: FetchBoardOptions): Promise<BoardSnapshot> {
  const token = options.token ?? (await ghToken())
  const owner = options.owner.trim()
  const projectNumber = options.projectNumber
  const now = options.now ?? Date.now

  let kind: ProjectKind = "organization"
  let project: any = null
  let viewer: any = null
  let issueFieldNodes: any = null

  try {
    const page = await fetchProjectPage("organization", owner, projectNumber, null, {
      token,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    })
    project = page.project
    viewer = page.viewer
    issueFieldNodes = page.issueFields
  } catch (error) {
    if (!(error instanceof GithubError) || error.code !== "NOT_FOUND") throw error
  }

  if (!project) {
    kind = "user"
    try {
      const page = await fetchProjectPage("user", owner, projectNumber, null, {
        token,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
      })
      project = page.project
      viewer = viewer ?? page.viewer
      issueFieldNodes = page.issueFields
    } catch (error) {
      if (!(error instanceof GithubError) || error.code !== "NOT_FOUND") throw error
    }
  }

  if (!project) {
    throw new GithubError(
      "NOT_FOUND",
      `Projeto ${projectNumber} de ${owner} não encontrado. Confira \`org\` e \`project\` nas opções do plugin.`,
    )
  }

  const nodes: any[] = [...(Array.isArray(project?.items?.nodes) ? project.items.nodes : [])]
  let pageInfo = project?.items?.pageInfo
  while (pageInfo?.hasNextPage && pageInfo.endCursor) {
    const page = await fetchProjectPage(kind, owner, projectNumber, String(pageInfo.endCursor), {
      token,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    })
    if (!page.project) break
    nodes.push(...(Array.isArray(page.project?.items?.nodes) ? page.project.items.nodes : []))
    pageInfo = page.project?.items?.pageInfo
  }

  const issueFields = parseIssueFields(
    kind === "organization" ? { organization: { issueFields: issueFieldNodes } } : { user: { issueFields: issueFieldNodes } },
  )
  const snapshot = parseProject(
    { ...project, items: { ...project.items, nodes } },
    owner,
    projectNumber,
    now(),
    issueFields,
  )
  snapshot.viewerLogin = textValue(viewer?.login)
  snapshot.viewerId = textValue(viewer?.id)
  return snapshot
}

/* Mutations ------------------------------------------------------------------------------------- */

export interface UpdateItemFieldOptions {
  token: string
  projectId: string
  itemId: string
  fieldId: string
  optionId: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export async function updateItemSingleSelect(options: UpdateItemFieldOptions): Promise<void> {
  await graphqlRequest({
    token: options.token,
    query: UPDATE_FIELD_MUTATION,
    variables: {
      input: {
        projectId: options.projectId,
        itemId: options.itemId,
        fieldId: options.fieldId,
        value: { singleSelectOptionId: options.optionId },
      },
    },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

export interface UpdateItemValueOptions extends MutationOptions {
  projectId: string
  itemId: string
  fieldId: string
  value: Record<string, unknown>
}

export async function updateItemFieldValue(options: UpdateItemValueOptions): Promise<void> {
  await graphqlRequest({
    token: options.token,
    query: UPDATE_FIELD_MUTATION,
    variables: {
      input: {
        projectId: options.projectId,
        itemId: options.itemId,
        fieldId: options.fieldId,
        value: options.value,
      },
    },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

export interface ClearItemFieldOptions extends MutationOptions {
  projectId: string
  itemId: string
  fieldId: string
}

export async function clearItemFieldValue(options: ClearItemFieldOptions): Promise<void> {
  await graphqlRequest({
    token: options.token,
    query: CLEAR_ITEM_FIELD_MUTATION,
    variables: {
      input: {
        projectId: options.projectId,
        itemId: options.itemId,
        fieldId: options.fieldId,
      },
    },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

export interface DeleteIssueFieldValueOptions extends MutationOptions {
  issueId: string
  fieldId: string
}

export async function deleteIssueFieldValue(options: DeleteIssueFieldValueOptions): Promise<void> {
  await graphqlRequest({
    token: options.token,
    query: DELETE_ISSUE_FIELD_VALUE_MUTATION,
    variables: {
      input: {
        issueId: options.issueId,
        fieldId: options.fieldId,
      },
    },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

const SET_ISSUE_FIELD_VALUE_MUTATION = `mutation GitHubKanbanSetIssueFieldValue($input: SetIssueFieldValueInput!) {
  setIssueFieldValue(input: $input) {
    issue {
      id
    }
  }
}`

export interface SetIssueFieldOptions extends MutationOptions {
  issueId: string
  fieldId: string
  value: Record<string, unknown>
}

export async function setIssueFieldValue(options: SetIssueFieldOptions): Promise<void> {
  await graphqlRequest({
    token: options.token,
    query: SET_ISSUE_FIELD_VALUE_MUTATION,
    variables: {
      input: {
        issueId: options.issueId,
        issueFields: [{ fieldId: options.fieldId, ...options.value }],
      },
    },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

const ADD_ASSIGNEES_MUTATION = `mutation GitHubKanbanAddAssignees($input: AddAssigneesToAssignableInput!) {
  addAssigneesToAssignable(input: $input) {
    assignable {
      ... on Issue {
        id
      }
      ... on PullRequest {
        id
      }
    }
  }
}`

export interface AssignMutationOptions extends MutationOptions {
  contentId: string
  assigneeIds: string[]
}

export async function addAssigneesToContent(options: AssignMutationOptions): Promise<void> {
  if (options.assigneeIds.length === 0) return
  await graphqlRequest({
    token: options.token,
    query: ADD_ASSIGNEES_MUTATION,
    variables: { input: { assignableId: options.contentId, assigneeIds: options.assigneeIds } },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

/* Item editing ---------------------------------------------------------------------------------- */

const UPDATE_ISSUE_MUTATION = `mutation GitHubKanbanUpdateIssueTitle($input: UpdateIssueInput!) {
  updateIssue(input: $input) {
    issue {
      id
      title
    }
  }
}`

const UPDATE_PULL_REQUEST_MUTATION = `mutation GitHubKanbanUpdatePullRequestTitle($input: UpdatePullRequestInput!) {
  updatePullRequest(input: $input) {
    pullRequest {
      id
      title
    }
  }
}`

const ADD_LABELS_MUTATION = `mutation GitHubKanbanAddLabels($input: AddLabelsToLabelableInput!) {
  addLabelsToLabelable(input: $input) {
    labelable {
      ... on Issue {
        id
      }
      ... on PullRequest {
        id
      }
    }
  }
}`

const REMOVE_LABELS_MUTATION = `mutation GitHubKanbanRemoveLabels($input: RemoveLabelsFromLabelableInput!) {
  removeLabelsFromLabelable(input: $input) {
    labelable {
      ... on Issue {
        id
      }
      ... on PullRequest {
        id
      }
    }
  }
}`

const CREATE_LABEL_MUTATION = `mutation GitHubKanbanCreateLabel($input: CreateLabelInput!) {
  createLabel(input: $input) {
    label {
      id
      name
      color
    }
  }
}`

const REPO_LABELS_QUERY = `query GitHubKanbanRepositoryLabels($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    labels(first: 100) {
      nodes {
        id
        name
        color
      }
    }
  }
}`

export interface MutationOptions {
  token: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export interface UpdateTitleOptions extends MutationOptions {
  contentId: string
  kind: "issue" | "pull_request"
  title: string
}

export async function updateItemTitle(options: UpdateTitleOptions): Promise<void> {
  const query = options.kind === "pull_request" ? UPDATE_PULL_REQUEST_MUTATION : UPDATE_ISSUE_MUTATION
  const input =
    options.kind === "pull_request"
      ? { pullRequestId: options.contentId, title: options.title }
      : { id: options.contentId, title: options.title }
  await graphqlRequest({
    token: options.token,
    query,
    variables: { input },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

export interface LabelMutationOptions extends MutationOptions {
  contentId: string
  labelIds: string[]
}

export async function addLabelsToContent(options: LabelMutationOptions): Promise<void> {
  if (options.labelIds.length === 0) return
  await graphqlRequest({
    token: options.token,
    query: ADD_LABELS_MUTATION,
    variables: { input: { labelableId: options.contentId, labelIds: options.labelIds } },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

export async function removeLabelsFromContent(options: LabelMutationOptions): Promise<void> {
  if (options.labelIds.length === 0) return
  await graphqlRequest({
    token: options.token,
    query: REMOVE_LABELS_MUTATION,
    variables: { input: { labelableId: options.contentId, labelIds: options.labelIds } },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

export interface CreateLabelOptions extends MutationOptions {
  repositoryId: string
  name: string
  color: string
  description?: string
}

export function normalizeLabelColor(color: string): string {
  const cleaned = String(color ?? "").trim().replace(/^#/, "")
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toLowerCase()
  return "ededed"
}

export async function createLabel(options: CreateLabelOptions): Promise<IssueLabel> {
  const input: Record<string, string> = {
    repositoryId: options.repositoryId,
    name: options.name,
    color: normalizeLabelColor(options.color),
  }
  const description = String(options.description ?? "").trim()
  if (description) input.description = description
  const data = await graphqlRequest<any>({
    token: options.token,
    query: CREATE_LABEL_MUTATION,
    variables: { input },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
  const label = data?.createLabel?.label ?? {}
  return {
    id: textValue(label.id),
    name: textValue(label.name) || options.name,
    color: textValue(label.color) || input.color,
  }
}

export interface FetchRepoLabelsOptions extends MutationOptions {
  repo: string
}

export async function fetchRepoLabels(options: FetchRepoLabelsOptions): Promise<IssueLabel[]> {
  const [owner, name] = options.repo.split("/")
  if (!owner || !name) {
    throw new GithubError("NOT_FOUND", "Repositório inválido para listar labels.")
  }
  const data = await graphqlRequest<any>({
    token: options.token,
    query: REPO_LABELS_QUERY,
    variables: { owner, name },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
  const nodes = Array.isArray(data?.repository?.labels?.nodes) ? data.repository.labels.nodes : []
  return nodes
    .filter((node: any) => node && textValue(node.name))
    .map((node: any) => ({
      id: textValue(node.id),
      name: textValue(node.name),
      color: textValue(node.color),
    }))
}


const ADD_COMMENT_MUTATION = `mutation GitHubKanbanAddComment($input: AddCommentInput!) {
  addComment(input: $input) {
    commentEdge {
      node {
        id
        body
        createdAt
        author {
          login
        }
      }
    }
  }
}`

export interface AddCommentOptions extends MutationOptions {
  subjectId: string
  body: string
}

export async function addCommentToContent(options: AddCommentOptions): Promise<IssueComment> {
  const data = await graphqlRequest<any>({
    token: options.token,
    query: ADD_COMMENT_MUTATION,
    variables: { input: { subjectId: options.subjectId, body: options.body } },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
  const node = data?.addComment?.commentEdge?.node ?? {}
  return {
    id: textValue(node.id),
    author: textValue(node.author?.login),
    body: textValue(node.body) || options.body,
    createdAt: textValue(node.createdAt),
  }
}

const MERGE_PR_MUTATION = `mutation GitHubKanbanMergePr($input: MergePullRequestInput!) {
  mergePullRequest(input: $input) {
    pullRequest {
      id
      state
      merged
    }
  }
}`

export interface MergePrOptions extends MutationOptions {
  pullRequestId: string
  method?: string
  expectedHeadOid?: string
}

export async function mergePullRequest(options: MergePrOptions): Promise<void> {
  const input: Record<string, unknown> = { pullRequestId: options.pullRequestId }
  if (options.method) input.mergeMethod = options.method
  if (options.expectedHeadOid) input.expectedHeadOid = options.expectedHeadOid
  await graphqlRequest({
    token: options.token,
    query: MERGE_PR_MUTATION,
    variables: { input },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
}

const ITEM_COMMENTS_QUERY = `query GitHubKanbanItemComments($id: ID!) {
  node(id: $id) {
    ... on Issue {
      comments(last: 10) {
        totalCount
        nodes {
          id
          author {
            login
          }
          body
          createdAt
        }
      }
    }
    ... on PullRequest {
      comments(last: 10) {
        totalCount
        nodes {
          id
          author {
            login
          }
          body
          createdAt
        }
      }
    }
  }
}`

export interface ItemComments {
  comments: IssueComment[]
  totalCount: number
}

export interface FetchItemCommentsOptions extends MutationOptions {
  contentId: string
}

export async function fetchItemComments(options: FetchItemCommentsOptions): Promise<ItemComments> {
  const data = await graphqlRequest<any>({
    token: options.token,
    query: ITEM_COMMENTS_QUERY,
    variables: { id: options.contentId },
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  })
  const connection = data?.node?.comments ?? {}
  const nodes = Array.isArray(connection.nodes) ? connection.nodes : []
  const comments = nodes
    .filter((comment: any) => comment && typeof comment === "object")
    .map((comment: any) => ({
      id: textValue(comment.id),
      author: textValue(comment.author?.login),
      body: textValue(comment.body),
      createdAt: textValue(comment.createdAt),
    }))
  return { comments, totalCount: toCount(connection.totalCount) }
}
