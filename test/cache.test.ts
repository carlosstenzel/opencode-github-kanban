import { test } from "node:test"
import assert from "node:assert/strict"
import { CACHE_VERSION, cacheKey, decodeBoard, encodeBoard } from "../src/cache.ts"
import type { BoardSnapshot } from "../src/github.ts"

function sampleSnapshot(): BoardSnapshot {
  return {
    fetchedAt: 1234,
    owner: "CodeHamper",
    projectNumber: 1,
    projectId: "PVT_1",
    projectTitle: "Backlog",
    projectUrl: "https://github.com/orgs/CodeHamper/projects/1",
    fields: [
      {
        id: "F_STATUS",
        name: "Status",
        dataType: "SINGLE_SELECT",
        options: [{ id: "OPT_TODO", name: "Todo", color: "GRAY" }],
        issueFieldId: "",
      },
    ],
    statusField: {
      id: "F_STATUS",
      name: "Status",
      dataType: "SINGLE_SELECT",
      options: [{ id: "OPT_TODO", name: "Todo", color: "GRAY" }],
      issueFieldId: "",
    },
    priorityField: null,
    startDateField: null,
    targetDateField: null,
    iterationField: null,
    issueFields: [],
    viewerLogin: "carlosstenzel",
    viewerId: "U_1",
    items: [
      {
        id: "PVTI_1",
        title: "Cardapio",
        url: "https://github.com/CodeHamper/ch/issues/783",
        repo: "CodeHamper/ch",
        number: 783,
        kind: "issue",
        state: "OPEN",
        contentId: "I_1",
        repoId: "R_1",
        labels: ["cardapio"],
        labelDetails: [{ id: "L_1", name: "cardapio", color: "f9c513" }],
        assignees: ["carlosstenzel"],
        status: "Todo",
        statusOptionId: "OPT_TODO",
        priority: "",
        priorityOptionId: "",
        startDate: "",
        targetDate: "",
        iteration: "",
        iterationId: "",
        prNumber: 0,
        prUrl: "",
        prState: "",
        prDraft: false,
        prReview: "",
        prChecks: "",
        subTotal: 0,
        subCompleted: 0,
        blockedBy: 0,
        prId: "",
        comments: [],
        commentCount: 0,
        prHeadOid: "",
        statusUpdatedAt: 0,
      },
    ],
  }
}

test("cacheKey is stable and case-insensitive", () => {
  assert.equal(cacheKey("CodeHamper", 1), "board:codehamper/1")
  assert.equal(cacheKey("  CodeHamper ", 1), cacheKey("codehamper", 1))
})

test("encodeBoard and decodeBoard round-trip a snapshot", () => {
  const snapshot = sampleSnapshot()
  const encoded = encodeBoard(snapshot, 4321)
  assert.equal(encoded.version, CACHE_VERSION)
  const decoded = decodeBoard(JSON.parse(JSON.stringify(encoded)))
  assert.ok(decoded)
  assert.equal(decoded.syncedAt, 4321)
  assert.deepEqual(decoded.snapshot, snapshot)
})

test("decodeBoard rejects malformed or old entries", () => {
  assert.equal(decodeBoard(undefined), null)
  assert.equal(decodeBoard(null), null)
  assert.equal(decodeBoard("nope"), null)
  const encoded = encodeBoard(sampleSnapshot(), 1)
  assert.equal(decodeBoard({ ...encoded, version: 0 }), null)
  assert.equal(decodeBoard({ ...encoded, syncedAt: "now" }), null)
  assert.equal(decodeBoard({ version: CACHE_VERSION, syncedAt: 1, snapshot: {} }), null)
  assert.equal(
    decodeBoard({ version: CACHE_VERSION, syncedAt: 1, snapshot: { projectId: "P", items: [], fields: [] } })?.syncedAt,
    1,
  )
})

test("decodeBoard normalizes items from older caches that miss newer fields", () => {
  const encoded = encodeBoard(sampleSnapshot(), 4321)
  const raw = JSON.parse(JSON.stringify(encoded))
  const item = raw.snapshot.items[0]
  delete item.prId
  delete item.prHeadOid
  delete item.comments
  delete item.commentCount
  delete item.statusUpdatedAt
  delete item.labelDetails
  const decoded = decodeBoard(raw)
  assert.ok(decoded)
  const normalized = decoded.snapshot.items[0]
  assert.equal(normalized.prId, "")
  assert.equal(normalized.prHeadOid, "")
  assert.deepEqual(normalized.comments, [])
  assert.equal(normalized.commentCount, 0)
  assert.deepEqual(normalized.labelDetails, [{ id: "", name: "cardapio", color: "" }])
  assert.equal(normalized.statusUpdatedAt, 0)
})

test("decodeBoard keeps the comment count when comments are stripped but count remains", () => {
  const encoded = encodeBoard(sampleSnapshot(), 10)
  const raw = JSON.parse(JSON.stringify(encoded))
  raw.snapshot.items[0].commentCount = 3
  delete raw.snapshot.items[0].comments
  const decoded = decodeBoard(raw)
  assert.ok(decoded)
  assert.equal(decoded.snapshot.items[0].commentCount, 3)
})
