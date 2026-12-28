export const MIN_SYNC_SECONDS = 10
export const MAX_SYNC_SECONDS = 3600
export const DEFAULT_SYNC_SECONDS = 60

export interface BoardChoice {
  org: string
  project: number
}

export interface GithubKanbanOptions {
  org: string
  project: number
  boards: BoardChoice[]
  syncIntervalSeconds: number
  reposDir: string
  worktreesDir: string
  baseBranch: string
  autoMove: boolean
  followUp: boolean
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function readProject(value: unknown): number {
  const raw =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 0
}

export function parseOptions(options: unknown): GithubKanbanOptions {
  const source = options && typeof options === "object" ? (options as Record<string, unknown>) : {}
  const org = readString(source.org)
  const project = readProject(source.project)
  const intervalRaw =
    typeof source.syncIntervalSeconds === "number"
      ? source.syncIntervalSeconds
      : typeof source.syncIntervalSeconds === "string"
        ? Number(source.syncIntervalSeconds)
        : Number.NaN
  const syncIntervalSeconds =
    Number.isFinite(intervalRaw) && intervalRaw > 0
      ? Math.min(MAX_SYNC_SECONDS, Math.max(MIN_SYNC_SECONDS, Math.floor(intervalRaw)))
      : DEFAULT_SYNC_SECONDS

  const boards: BoardChoice[] = []
  const seen = new Set<string>()
  function addBoard(owner: unknown, number: unknown) {
    const cleanOrg = readString(owner)
    const cleanProject = readProject(number)
    if (!cleanOrg || cleanProject <= 0) return
    const key = `${cleanOrg.toLowerCase()}/${cleanProject}`
    if (seen.has(key)) return
    seen.add(key)
    boards.push({ org: cleanOrg, project: cleanProject })
  }
  addBoard(org, project)
  if (Array.isArray(source.projects)) {
    for (const entry of source.projects) {
      if (typeof entry === "string") {
        const match = /^\s*([^/\s]+)\s*\/\s*(\d+)\s*$/.exec(entry)
        if (match) addBoard(match[1], match[2])
      } else if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>
        addBoard(record.org, record.project)
      }
    }
  }
  const primary = boards[0] ?? { org, project }

  return {
    org: primary.org,
    project: primary.project,
    boards,
    syncIntervalSeconds,
    reposDir: readString(source.reposDir),
    worktreesDir: readString(source.worktreesDir),
    baseBranch: readString(source.baseBranch),
    autoMove: source.autoMove === true,
    followUp: source.followUp === true,
  }
}
