import { execFile } from "node:child_process"
import { existsSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { promisify } from "node:util"

export interface RunResult {
  stdout: string
  stderr: string
}

export type Runner = (command: string, args: string[], options?: { cwd?: string; timeout?: number }) => Promise<RunResult>

const defaultRun: Runner = async (command, args, options) => {
  const result = await promisify(execFile)(command, args, {
    timeout: options?.timeout ?? 30_000,
    cwd: options?.cwd,
    maxBuffer: 4 * 1024 * 1024,
  })
  return { stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") }
}

export function slugify(text: string, max = 40): string {
  const slug = String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "")
  return slug
}

export function branchName(number: number, title: string): string {
  const slug = slugify(title, 40)
  return slug ? `kanban/${number}-${slug}` : `kanban/${number}`
}

export interface WorktreePlanOptions {
  reposDir: string
  worktreesDir?: string
  repo: string
  number: number
  title: string
}

export interface WorktreePlan {
  repoName: string
  repoPath: string
  worktreeDir: string
  branch: string
}

export function planWorktree(options: WorktreePlanOptions): WorktreePlan {
  const repo = String(options.repo ?? "")
  const repoName = repo.split("/")[1] || repo
  const repoPath = join(options.reposDir, repoName)
  const slug = slugify(options.title, 40)
  const folder = slug ? `${repoName}-${options.number}-${slug}` : `${repoName}-${options.number}`
  const base = options.worktreesDir && options.worktreesDir.trim() ? options.worktreesDir.trim() : join(tmpdir(), "opencode-github-kanban")
  return {
    repoName,
    repoPath,
    worktreeDir: join(base, folder),
    branch: branchName(options.number, options.title),
  }
}

export interface EnsureWorktreeOptions {
  plan: WorktreePlan
  baseBranch?: string
  run?: Runner
  exists?: (path: string) => boolean
  mkdir?: (path: string) => void
}

export interface EnsureWorktreeResult {
  directory: string
  branch: string
  created: boolean
}

async function resolveBase(root: string, baseBranch: string | undefined, run: Runner): Promise<string> {
  const explicit = String(baseBranch ?? "").trim()
  if (explicit) return explicit
  try {
    const result = await run("git", ["-C", root, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"])
    const remote = result.stdout.trim()
    if (remote) return remote
  } catch {
    // fall through to HEAD
  }
  return "HEAD"
}

export async function ensureWorktree(options: EnsureWorktreeOptions): Promise<EnsureWorktreeResult> {
  const run = options.run ?? defaultRun
  const exists = options.exists ?? existsSync
  const mkdir = options.mkdir ?? ((path: string) => mkdirSync(path, { recursive: true }))
  const { plan } = options

  const inside = await run("git", ["-C", plan.repoPath, "rev-parse", "--is-inside-work-tree"])
  if (inside.stdout.trim() !== "true") {
    throw new Error(`Não é um repositório git: ${plan.repoPath}`)
  }
  if (exists(plan.worktreeDir)) {
    // Reuse only a directory that is actually a worktree of this same repository.
    let compatible = false
    try {
      const repoCommon = await run("git", ["-C", plan.repoPath, "rev-parse", "--git-common-dir"])
      const targetCommon = await run("git", ["-C", plan.worktreeDir, "rev-parse", "--git-common-dir"])
      const repoDir = String(repoCommon.stdout ?? "").trim()
      const targetDir = String(targetCommon.stdout ?? "").trim()
      if (repoDir && targetDir) {
        compatible = resolve(plan.repoPath, repoDir) === resolve(plan.worktreeDir, targetDir)
      }
    } catch {
      compatible = false
    }
    if (!compatible) {
      throw new Error(
        `O diretório ${plan.worktreeDir} já existe e não pertence ao repositório ${plan.repoPath}.`,
      )
    }
    return { directory: plan.worktreeDir, branch: plan.branch, created: false }
  }

  const rootResult = await run("git", ["-C", plan.repoPath, "rev-parse", "--show-toplevel"])
  const root = rootResult.stdout.trim() || plan.repoPath

  let branchExists = false
  try {
    await run("git", ["-C", root, "rev-parse", "--verify", "--quiet", `refs/heads/${plan.branch}`])
    branchExists = true
  } catch {
    branchExists = false
  }

  mkdir(dirname(plan.worktreeDir))
  if (branchExists) {
    await run("git", ["-C", root, "worktree", "add", plan.worktreeDir, plan.branch])
  } else {
    const base = await resolveBase(root, options.baseBranch, run)
    await run("git", ["-C", root, "worktree", "add", "-b", plan.branch, plan.worktreeDir, base])
  }
  return { directory: plan.worktreeDir, branch: plan.branch, created: true }
}
