import { test } from "node:test"
import assert from "node:assert/strict"
import { GitHubKanban } from "../src/rpc.ts"

test("RPC contract exposes board, setField and editing methods plus the updated event", () => {
  assert.equal(GitHubKanban.id, "github-kanban")
  assert.deepEqual(Object.keys(GitHubKanban.methods).sort(), [
    "addComment",
    "assignToMe",
    "board",
    "comments",
    "createLabel",
    "mergePr",
    "moveItems",
    "repoLabels",
    "search",
    "setField",
    "setLabels",
    "startSession",
    "undoLast",
    "updateField",
    "updateTitle",
  ])
  assert.ok(GitHubKanban.events.updated)
  assert.equal(GitHubKanban.events.updated.schema.type, "object")
  assert.equal(
    (GitHubKanban.methods.board.input as any).properties.refresh.type,
    "boolean",
  )
  const setFieldInput = GitHubKanban.methods.setField.input as any
  assert.deepEqual(setFieldInput.properties.field.enum, ["status"])
  for (const required of ["itemId", "field", "optionId"]) {
    assert.ok(setFieldInput.required.includes(required), `missing required ${required}`)
  }
  const boardOutput = GitHubKanban.methods.board.output as any
  for (const required of [
    "configured",
    "org",
    "project",
    "boardKey",
    "boards",
    "syncedAt",
    "error",
    "errorCode",
    "projectTitle",
    "projectUrl",
    "fieldName",
    "statusOptions",
    "priorityOptions",
    "iterationOptions",
    "viewerLogin",
    "hasStartDate",
    "hasTargetDate",
    "canUndo",
    "items",
  ]) {
    assert.ok(boardOutput.required.includes(required), `missing output ${required}`)
  }
  assert.equal(boardOutput.additionalProperties, false)
})

test("item and option schemas match the fields the GUI reads", () => {
  const boardOutput = GitHubKanban.methods.board.output as any
  const item = boardOutput.properties.items.items
  for (const field of [
    "id",
    "title",
    "url",
    "repo",
    "number",
    "kind",
    "state",
    "contentId",
    "repoId",
    "labels",
    "labelDetails",
    "assignees",
    "status",
    "statusOptionId",
    "priority",
    "priorityOptionId",
    "startDate",
    "targetDate",
    "iteration",
    "iterationId",
    "prNumber",
    "prUrl",
    "prState",
    "prDraft",
    "prReview",
    "prChecks",
    "subTotal",
    "subCompleted",
    "blockedBy",
    "sessionId",
    "prId",
    "comments",
    "commentCount",
    "statusUpdatedAt",
    "statusSince",
    "sessionBusy",
    "sessionOutcome",
  ]) {
    assert.ok(item.required.includes(field), `missing item field ${field}`)
  }
  const option = boardOutput.properties.statusOptions.items
  assert.deepEqual(option.required, ["id", "name", "color"])
  const label = item.properties.labelDetails.items
  assert.deepEqual(label.required, ["id", "name", "color"])
  assert.equal(label.additionalProperties, false)
})

test("editing methods declare their inputs and outputs", () => {
  const methods = GitHubKanban.methods as any
  const updateTitle = methods.updateTitle
  assert.deepEqual(updateTitle.input.required, ["itemId", "title"])
  assert.equal(updateTitle.output.required.includes("ok"), true)
  const setLabels = methods.setLabels
  assert.deepEqual(setLabels.input.required, ["itemId", "labelIds"])
  assert.equal(setLabels.input.properties.labelIds.type, "array")
  assert.equal(setLabels.input.properties.labelIds.items.type, "string")
  const createLabel = methods.createLabel
  assert.deepEqual(createLabel.input.required, ["itemId", "name", "color"])
  assert.ok(createLabel.input.properties.description)
  assert.deepEqual(createLabel.output.required, ["ok", "error", "errorCode", "syncedAt", "label"])
  assert.deepEqual(createLabel.output.properties.label.required, ["id", "name", "color"])
  const repoLabels = methods.repoLabels
  assert.deepEqual(repoLabels.input.required, ["repo"])
  assert.deepEqual(repoLabels.output.required, ["ok", "error", "errorCode", "labels"])
  assert.deepEqual(repoLabels.output.properties.labels.items.required, ["id", "name", "color"])
})

test("methods accept an optional board key and the board lists configured boards", () => {
  const methods = GitHubKanban.methods as any
  for (const name of [
    "board",
    "setField",
    "updateTitle",
    "setLabels",
    "createLabel",
    "updateField",
    "assignToMe",
    "startSession",
    "comments",
  ]) {
    assert.equal(methods[name].input.properties.board.type, "string", `missing board input on ${name}`)
    assert.equal(
      (methods[name].input.required || []).includes("board"),
      false,
      `board must stay optional on ${name}`,
    )
  }
  const output = methods.board.output as any
  const boards = output.properties.boards
  assert.equal(boards.type, "array")
  assert.deepEqual(boards.items.required, ["key", "org", "project", "title"])
  assert.equal(boards.items.additionalProperties, false)
})

test("first-wave methods declare their inputs and outputs", () => {
  const methods = GitHubKanban.methods as any
  const updateField = methods.updateField
  assert.deepEqual(updateField.input.required, ["itemId", "field", "value"])
  assert.deepEqual(updateField.input.properties.field.enum, ["priority", "startDate", "targetDate", "iteration"])
  const assignToMe = methods.assignToMe
  assert.deepEqual(assignToMe.input.required, ["itemId"])
  const startSession = methods.startSession
  assert.deepEqual(startSession.input.required, ["itemId"])
  assert.ok(startSession.input.properties.prompt)
  assert.deepEqual(startSession.output.required, ["ok", "error", "errorCode", "sessionID", "directory", "branch"])
  assert.equal(startSession.output.additionalProperties, false)
})

test("agent-facing methods, comments, merge and alerts are declared", () => {
  const methods = GitHubKanban.methods as any
  assert.equal(methods.search.input.properties.query.type, "string")
  assert.deepEqual(methods.moveItems.input.required, ["itemIds", "optionId"])
  assert.equal(methods.moveItems.input.properties.itemIds.items.type, "string")
  assert.deepEqual(methods.moveItems.output.required, ["ok", "error", "errorCode", "syncedAt", "moved"])
  assert.deepEqual(methods.undoLast.output.required, ["ok", "error", "errorCode", "syncedAt", "moved"])
  assert.deepEqual(methods.addComment.input.required, ["itemId", "body"])
  assert.deepEqual(methods.addComment.output.properties.comment.required, ["id", "author", "body", "createdAt"])
  assert.deepEqual(methods.comments.input.required, ["itemId"])
  assert.deepEqual(methods.comments.output.required, ["ok", "error", "errorCode", "syncedAt", "comments", "commentCount"])
  assert.equal(methods.comments.output.properties.comments.items.required.join(","), "id,author,body,createdAt")
  assert.deepEqual(methods.mergePr.input.properties.method.enum, ["MERGE", "SQUASH", "REBASE"])
  const alert = GitHubKanban.events.alert as any
  assert.equal(alert.schema.type, "object")
  assert.deepEqual(alert.schema.required, ["kind", "itemId", "title", "message"])
})
