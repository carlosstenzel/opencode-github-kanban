import { Rpc } from "@opencode/plugin/rpc"

const statusOptionSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    color: { type: "string" },
  },
  required: ["id", "name", "color"],
  additionalProperties: false,
} as const

const labelSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    color: { type: "string" },
  },
  required: ["id", "name", "color"],
  additionalProperties: false,
} as const

const commentSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    author: { type: "string" },
    body: { type: "string" },
    createdAt: { type: "string" },
  },
  required: ["id", "author", "body", "createdAt"],
  additionalProperties: false,
} as const

const boardItemSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    url: { type: "string" },
    repo: { type: "string" },
    number: { type: "number" },
    kind: { type: "string" },
    state: { type: "string" },
    contentId: { type: "string" },
    repoId: { type: "string" },
    labels: { type: "array", items: { type: "string" } },
    labelDetails: { type: "array", items: labelSchema },
    assignees: { type: "array", items: { type: "string" } },
    status: { type: "string" },
    statusOptionId: { type: "string" },
    priority: { type: "string" },
    priorityOptionId: { type: "string" },
    startDate: { type: "string" },
    targetDate: { type: "string" },
    iteration: { type: "string" },
    iterationId: { type: "string" },
    prNumber: { type: "number" },
    prUrl: { type: "string" },
    prState: { type: "string" },
    prDraft: { type: "boolean" },
    prReview: { type: "string" },
    prChecks: { type: "string" },
    subTotal: { type: "number" },
    subCompleted: { type: "number" },
    blockedBy: { type: "number" },
    sessionId: { type: "string" },
    prId: { type: "string" },
    comments: { type: "array", items: commentSchema },
    commentCount: { type: "number" },
    statusUpdatedAt: { type: "number" },
    statusSince: { type: "number" },
    sessionBusy: { type: "boolean" },
    sessionOutcome: { type: "string" },
  },
  required: [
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
  ],
  additionalProperties: false,
} as const

const boardChoiceSchema = {
  type: "object",
  properties: {
    key: { type: "string" },
    org: { type: "string" },
    project: { type: "number" },
    title: { type: "string" },
  },
  required: ["key", "org", "project", "title"],
  additionalProperties: false,
} as const

const boardOutputSchema = {
  type: "object",
  properties: {
    configured: { type: "boolean" },
    org: { type: "string" },
    project: { type: "number" },
    boardKey: { type: "string" },
    boards: { type: "array", items: boardChoiceSchema },
    syncedAt: { type: "number" },
    error: { type: "string" },
    errorCode: { type: "string" },
    projectTitle: { type: "string" },
    projectUrl: { type: "string" },
    fieldName: { type: "string" },
    statusOptions: { type: "array", items: statusOptionSchema },
    priorityOptions: { type: "array", items: statusOptionSchema },
    iterationOptions: { type: "array", items: statusOptionSchema },
    viewerLogin: { type: "string" },
    hasStartDate: { type: "boolean" },
    hasTargetDate: { type: "boolean" },
    canUndo: { type: "boolean" },
    items: { type: "array", items: boardItemSchema },
  },
  required: [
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
  ],
  additionalProperties: false,
} as const

const setFieldOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    syncedAt: { type: "number" },
  },
  required: ["ok", "error", "errorCode", "syncedAt"],
  additionalProperties: false,
} as const

const createLabelOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    syncedAt: { type: "number" },
    label: labelSchema,
  },
  required: ["ok", "error", "errorCode", "syncedAt", "label"],
  additionalProperties: false,
} as const

const repoLabelsOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    labels: { type: "array", items: labelSchema },
  },
  required: ["ok", "error", "errorCode", "labels"],
  additionalProperties: false,
} as const

const startSessionOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    sessionID: { type: "string" },
    directory: { type: "string" },
    branch: { type: "string" },
  },
  required: ["ok", "error", "errorCode", "sessionID", "directory", "branch"],
  additionalProperties: false,
} as const

const bulkOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    syncedAt: { type: "number" },
    moved: { type: "number" },
  },
  required: ["ok", "error", "errorCode", "syncedAt", "moved"],
  additionalProperties: false,
} as const

const searchOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    syncedAt: { type: "number" },
    items: { type: "array", items: boardItemSchema },
  },
  required: ["ok", "error", "errorCode", "syncedAt", "items"],
  additionalProperties: false,
} as const

const commentOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    syncedAt: { type: "number" },
    comment: commentSchema,
  },
  required: ["ok", "error", "errorCode", "syncedAt", "comment"],
  additionalProperties: false,
} as const

const commentsOutputSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    errorCode: { type: "string" },
    syncedAt: { type: "number" },
    comments: { type: "array", items: commentSchema },
    commentCount: { type: "number" },
  },
  required: ["ok", "error", "errorCode", "syncedAt", "comments", "commentCount"],
  additionalProperties: false,
} as const

export const GitHubKanban = Rpc.define({
  id: "github-kanban",
  methods: {
    board: {
      input: {
        type: "object",
        properties: {
          refresh: { type: "boolean" },
          board: { type: "string" },
        },
        additionalProperties: false,
      },
      output: boardOutputSchema,
    },
    setField: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          field: { type: "string", enum: ["status"] },
          optionId: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId", "field", "optionId"],
        additionalProperties: false,
      },
      output: setFieldOutputSchema,
    },
    updateTitle: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          title: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId", "title"],
        additionalProperties: false,
      },
      output: setFieldOutputSchema,
    },
    setLabels: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          labelIds: { type: "array", items: { type: "string" } },
          board: { type: "string" },
        },
        required: ["itemId", "labelIds"],
        additionalProperties: false,
      },
      output: setFieldOutputSchema,
    },
    createLabel: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          name: { type: "string" },
          color: { type: "string" },
          description: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId", "name", "color"],
        additionalProperties: false,
      },
      output: createLabelOutputSchema,
    },
    repoLabels: {
      input: {
        type: "object",
        properties: {
          repo: { type: "string" },
        },
        required: ["repo"],
        additionalProperties: false,
      },
      output: repoLabelsOutputSchema,
    },
    updateField: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          field: { type: "string", enum: ["priority", "startDate", "targetDate", "iteration"] },
          value: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId", "field", "value"],
        additionalProperties: false,
      },
      output: setFieldOutputSchema,
    },
    assignToMe: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId"],
        additionalProperties: false,
      },
      output: setFieldOutputSchema,
    },
    startSession: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          prompt: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId"],
        additionalProperties: false,
      },
      output: startSessionOutputSchema,
    },
    search: {
      input: {
        type: "object",
        properties: {
          query: { type: "string" },
          board: { type: "string" },
        },
        additionalProperties: false,
      },
      output: searchOutputSchema,
    },
    moveItems: {
      input: {
        type: "object",
        properties: {
          itemIds: { type: "array", items: { type: "string" } },
          optionId: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemIds", "optionId"],
        additionalProperties: false,
      },
      output: bulkOutputSchema,
    },
    undoLast: {
      input: {
        type: "object",
        properties: {
          board: { type: "string" },
        },
        additionalProperties: false,
      },
      output: bulkOutputSchema,
    },
    addComment: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          body: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId", "body"],
        additionalProperties: false,
      },
      output: commentOutputSchema,
    },
    comments: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          board: { type: "string" },
        },
        required: ["itemId"],
        additionalProperties: false,
      },
      output: commentsOutputSchema,
    },
    mergePr: {
      input: {
        type: "object",
        properties: {
          itemId: { type: "string" },
          method: { type: "string", enum: ["MERGE", "SQUASH", "REBASE"] },
          board: { type: "string" },
        },
        required: ["itemId"],
        additionalProperties: false,
      },
      output: setFieldOutputSchema,
    },
  },
  events: {
    updated: {
      schema: {
        type: "object",
        properties: {
          syncedAt: { type: "number" },
        },
        required: ["syncedAt"],
        additionalProperties: false,
      },
    },
    alert: {
      schema: {
        type: "object",
        properties: {
          kind: { type: "string" },
          itemId: { type: "string" },
          title: { type: "string" },
          message: { type: "string" },
        },
        required: ["kind", "itemId", "title", "message"],
        additionalProperties: false,
      },
    },
  },
} as const)
