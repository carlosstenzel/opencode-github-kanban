import { test } from "node:test"
import assert from "node:assert/strict"
import { parseOptions, DEFAULT_SYNC_SECONDS, MAX_SYNC_SECONDS, MIN_SYNC_SECONDS } from "../src/options.ts"

const emptyPaths = { reposDir: "", worktreesDir: "", baseBranch: "", autoMove: false, followUp: false }

test("parseOptions reads org, project and sync interval", () => {
  assert.deepEqual(parseOptions({ org: "CodeHamper", project: 1, syncIntervalSeconds: 120 }), {
    org: "CodeHamper",
    project: 1,
    boards: [{ org: "CodeHamper", project: 1 }],
    syncIntervalSeconds: 120,
    ...emptyPaths,
  })
})

test("parseOptions leaves org and project empty when missing", () => {
  assert.deepEqual(parseOptions(undefined), {
    org: "",
    project: 0,
    boards: [],
    syncIntervalSeconds: DEFAULT_SYNC_SECONDS,
    ...emptyPaths,
  })
  assert.deepEqual(parseOptions({ org: "   ", project: 0 }), {
    org: "",
    project: 0,
    boards: [],
    syncIntervalSeconds: DEFAULT_SYNC_SECONDS,
    ...emptyPaths,
  })
})

test("parseOptions coerces string values and clamps the sync interval", () => {
  assert.deepEqual(parseOptions({ org: " acme ", project: "7", syncIntervalSeconds: "30" }), {
    org: "acme",
    project: 7,
    boards: [{ org: "acme", project: 7 }],
    syncIntervalSeconds: 30,
    ...emptyPaths,
  })
  assert.equal(parseOptions({ syncIntervalSeconds: 1 }).syncIntervalSeconds, MIN_SYNC_SECONDS)
  assert.equal(parseOptions({ syncIntervalSeconds: 99999 }).syncIntervalSeconds, MAX_SYNC_SECONDS)
  assert.equal(parseOptions({ syncIntervalSeconds: "abc" }).syncIntervalSeconds, DEFAULT_SYNC_SECONDS)
  assert.equal(parseOptions({ project: -3 }).project, 0)
})

test("parseOptions reads local repository, worktree and base branch paths", () => {
  const options = parseOptions({
    org: "CodeHamper",
    project: 1,
    reposDir: "  /media/stenzel/externo/codehamper  ",
    worktreesDir: "/tmp/worktrees",
    baseBranch: " origin/development ",
  })
  assert.equal(options.reposDir, "/media/stenzel/externo/codehamper")
  assert.equal(options.worktreesDir, "/tmp/worktrees")
  assert.equal(options.baseBranch, "origin/development")
  assert.equal(parseOptions({ reposDir: 42 }).reposDir, "")
})

test("parseOptions reads a projects list for multi-board switching", () => {
  const options = parseOptions({
    projects: [
      "CodeHamper/1",
      { org: "Acme", project: "3" },
      "CodeHamper/1",
      "bad",
      { org: "", project: 2 },
      { org: "Other", project: 0 },
    ],
  })
  assert.deepEqual(options.boards, [
    { org: "CodeHamper", project: 1 },
    { org: "Acme", project: 3 },
  ])
  assert.equal(options.org, "CodeHamper")
  assert.equal(options.project, 1)

  const combined = parseOptions({
    org: "CodeHamper",
    project: 1,
    projects: ["CodeHamper/1", "other/2", { org: "Third", project: 4 }],
  })
  assert.deepEqual(combined.boards, [
    { org: "CodeHamper", project: 1 },
    { org: "other", project: 2 },
    { org: "Third", project: 4 },
  ])
  assert.equal(combined.project, 1)
})

test("parseOptions keeps automation flags off unless explicitly enabled", () => {
  const defaults = parseOptions({ org: "CodeHamper", project: 1 })
  assert.equal(defaults.autoMove, false)
  assert.equal(defaults.followUp, false)
  const enabled = parseOptions({ org: "CodeHamper", project: 1, autoMove: true, followUp: true })
  assert.equal(enabled.autoMove, true)
  assert.equal(enabled.followUp, true)
  const truthy = parseOptions({ org: "CodeHamper", project: 1, autoMove: "true", followUp: 1 })
  assert.equal(truthy.autoMove, false)
  assert.equal(truthy.followUp, false)
})
