import { test } from "node:test"
import assert from "node:assert/strict"
import { branchName, ensureWorktree, planWorktree, slugify } from "../src/worktree.ts"

test("slugify strips accents and punctuation", () => {
  assert.equal(slugify("Cardápio: revisar e aprovar os modelos!"), "cardapio-revisar-e-aprovar-os-modelos")
  assert.equal(slugify("   "), "")
  assert.equal(slugify("a".repeat(80), 10), "aaaaaaaaaa")
})

test("branchName builds a kanban branch from number and title", () => {
  assert.equal(branchName(783, "Cardápio: revisar modelos"), "kanban/783-cardapio-revisar-modelos")
  assert.equal(branchName(783, ""), "kanban/783")
})

test("planWorktree resolves the local repo and worktree paths", () => {
  const plan = planWorktree({
    reposDir: "/repos",
    worktreesDir: "/wt",
    repo: "CodeHamper/ch",
    number: 783,
    title: "Cardápio: revisar modelos",
  })
  assert.equal(plan.repoName, "ch")
  assert.equal(plan.repoPath, "/repos/ch")
  assert.equal(plan.worktreeDir, "/wt/ch-783-cardapio-revisar-modelos")
  assert.equal(plan.branch, "kanban/783-cardapio-revisar-modelos")

  const fallback = planWorktree({ reposDir: "/repos", repo: "CodeHamper/ch", number: 1, title: "" })
  assert.match(fallback.worktreeDir, /opencode-github-kanban\/ch-1$/)
})

test("ensureWorktree creates a new branch worktree from origin/HEAD", async () => {
  const calls: string[][] = []
  const run = async (_command: string, args: string[]) => {
    calls.push(args)
    if (args.includes("--is-inside-work-tree")) return { stdout: "true\n", stderr: "" }
    if (args.includes("--show-toplevel")) return { stdout: "/repos/ch\n", stderr: "" }
    if (args.includes("refs/heads/kanban/783-fix")) throw new Error("not found")
    if (args.includes("refs/remotes/origin/HEAD")) return { stdout: "origin/development\n", stderr: "" }
    return { stdout: "", stderr: "" }
  }
  const plan = planWorktree({ reposDir: "/repos", worktreesDir: "/wt", repo: "CodeHamper/ch", number: 783, title: "Fix" })
  const result = await ensureWorktree({
    plan,
    run,
    exists: () => false,
    mkdir: () => {},
  })
  assert.deepEqual(result, { directory: "/wt/ch-783-fix", branch: "kanban/783-fix", created: true })
  assert.ok(
    calls.some(
      (args) =>
        args.includes("worktree") &&
        args.includes("-b") &&
        args.includes("kanban/783-fix") &&
        args.includes("origin/development"),
    ),
  )
})

test("ensureWorktree reuses an existing worktree and honors an explicit base branch", async () => {
  const calls: string[][] = []
  const run = async (_command: string, args: string[]) => {
    calls.push(args)
    if (args.includes("--is-inside-work-tree")) return { stdout: "true\n", stderr: "" }
    if (args.includes("--show-toplevel")) return { stdout: "/repos/ch\n", stderr: "" }
    if (args.includes("--git-common-dir")) {
      return { stdout: args[1] === "/wt/ch-5-thing" ? "/repos/ch/.git\n" : ".git\n", stderr: "" }
    }
    if (args.some((arg) => arg.includes("refs/heads/kanban/5-thing"))) throw new Error("not found")
    return { stdout: "", stderr: "" }
  }
  const plan = planWorktree({ reposDir: "/repos", worktreesDir: "/wt", repo: "CodeHamper/ch", number: 5, title: "Thing" })
  const existing = await ensureWorktree({ plan, run, exists: () => true, mkdir: () => {} })
  assert.equal(existing.created, false)
  assert.equal(existing.directory, plan.worktreeDir)

  const created = await ensureWorktree({ plan, baseBranch: "origin/main", run, exists: () => false, mkdir: () => {} })
  assert.equal(created.created, true)
  assert.ok(calls.some((args) => args.includes("origin/main")))
})

test("ensureWorktree fails when the repo directory is not a git checkout", async () => {
  const run = async () => ({ stdout: "false\n", stderr: "" })
  const plan = planWorktree({ reposDir: "/repos", worktreesDir: "/wt", repo: "CodeHamper/ch", number: 5, title: "Thing" })
  await assert.rejects(() => ensureWorktree({ plan, run, exists: () => false, mkdir: () => {} }), /repositório git/)
})

test("ensureWorktree refuses to reuse a directory that belongs to another repository", async () => {
  const run = async (_command: string, args: string[]) => {
    if (args.includes("--is-inside-work-tree")) return { stdout: "true\n", stderr: "" }
    if (args.includes("--git-common-dir")) {
      return { stdout: args[1] === "/repos/ch" ? ".git\n" : "/elsewhere/other/.git\n", stderr: "" }
    }
    return { stdout: "", stderr: "" }
  }
  const plan = planWorktree({ reposDir: "/repos", worktreesDir: "/wt", repo: "CodeHamper/ch", number: 5, title: "Thing" })
  await assert.rejects(
    () => ensureWorktree({ plan, run, exists: () => true, mkdir: () => {} }),
    /não pertence ao repositório/,
  )
})
