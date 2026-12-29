import { test } from "node:test"
import assert from "node:assert/strict"
import {
  addAssigneesToContent,
  addCommentToContent,
  addLabelsToContent,
  clearItemFieldValue,
  createLabel,
  deleteIssueFieldValue,
  mergePullRequest,
  fetchBoard,
  fetchItemComments,
  fetchRepoLabels,
  fetchRateLimit,
  ghToken,
  graphqlRequest,
  normalizeLabelColor,
  parseIssueFields,
  parseProject,
  removeLabelsFromContent,
  setIssueFieldValue,
  updateItemFieldValue,
  updateItemSingleSelect,
  updateItemTitle,
  GithubError,
  GRAPHQL_URL,
} from "../src/github.ts"

function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })
}

function isGithubError(code: string) {
  return (error: unknown) => error instanceof GithubError && error.code === code
}

const fieldsNodes = [
  {
    __typename: "ProjectV2SingleSelectField",
    id: "F_STATUS",
    name: "Status",
    dataType: "SINGLE_SELECT",
    options: [
      { id: "OPT_TODO", name: "Todo", color: "GRAY" },
      { id: "OPT_DONE", name: "Done", color: "GREEN" },
    ],
  },
  {
    __typename: "ProjectV2SingleSelectField",
    id: "F_PRIORITY",
    name: "Priority",
    dataType: "SINGLE_SELECT",
    options: [{ id: "P_HIGH", name: "High", color: "RED" }],
  },
]

const issueNode = {
  id: "PVTI_1",
  fieldValues: {
    nodes: [
      { name: "Todo", optionId: "OPT_TODO", field: { id: "F_STATUS", name: "Status" } },
      { name: "High", optionId: "P_HIGH", field: { id: "F_PRIORITY", name: "Priority" } },
      { date: "2026-12-29", field: { id: "F_START", name: "Start date" } },
      { date: "2027-01-02", field: { id: "F_TARGET", name: "Target date" } },
      { title: "Iteration 2", iterationId: "IT_2", field: { id: "F_ITER", name: "Iteration" } },
    ],
  },
  content: {
    __typename: "Issue",
    number: 783,
    title: "Cardápio: revisar modelos",
    url: "https://github.com/CodeHamper/ch/issues/783",
    state: "OPEN",
    repository: { nameWithOwner: "CodeHamper/ch" },
    labels: { nodes: [{ name: "cardapio" }, { name: "solicitacao" }] },
    assignees: { nodes: [{ login: "carlosstenzel" }] },
  },
}

const draftNode = {
  id: "PVTI_2",
  fieldValues: { nodes: [] },
  content: { __typename: "DraftIssue", title: "Rascunho" },
}

test("parseProject maps fields, items, single selects, dates and iterations", () => {
  const project = {
    id: "PVT_1",
    title: "Backlog · CODEHAMPER",
    url: "https://github.com/orgs/CodeHamper/projects/1",
    fields: { nodes: fieldsNodes },
    items: { nodes: [issueNode, draftNode] },
  }
  const snapshot = parseProject(project, "CodeHamper", 1, 1234)

  assert.equal(snapshot.fetchedAt, 1234)
  assert.equal(snapshot.owner, "CodeHamper")
  assert.equal(snapshot.projectNumber, 1)
  assert.equal(snapshot.projectId, "PVT_1")
  assert.equal(snapshot.projectTitle, "Backlog · CODEHAMPER")
  assert.equal(snapshot.projectUrl, "https://github.com/orgs/CodeHamper/projects/1")
  assert.equal(snapshot.statusField?.id, "F_STATUS")
  assert.equal(snapshot.statusField?.name, "Status")
  assert.deepEqual(
    snapshot.statusField?.options.map((option) => option.name),
    ["Todo", "Done"],
  )
  assert.equal(snapshot.priorityField?.id, "F_PRIORITY")
  assert.equal(snapshot.items.length, 2)

  const issue = snapshot.items[0]
  assert.equal(issue.id, "PVTI_1")
  assert.equal(issue.title, "Cardápio: revisar modelos")
  assert.equal(issue.url, "https://github.com/CodeHamper/ch/issues/783")
  assert.equal(issue.repo, "CodeHamper/ch")
  assert.equal(issue.number, 783)
  assert.equal(issue.kind, "issue")
  assert.equal(issue.state, "OPEN")
  assert.deepEqual(issue.labels, ["cardapio", "solicitacao"])
  assert.deepEqual(issue.assignees, ["carlosstenzel"])
  assert.equal(issue.status, "Todo")
  assert.equal(issue.statusOptionId, "OPT_TODO")
  assert.equal(issue.priority, "High")
  assert.equal(issue.priorityOptionId, "P_HIGH")
  assert.equal(issue.startDate, "2026-12-29")
  assert.equal(issue.targetDate, "2027-01-02")
  assert.equal(issue.iteration, "Iteration 2")

  const draft = snapshot.items[1]
  assert.equal(draft.kind, "draft")
  assert.equal(draft.number, 0)
  assert.equal(draft.url, "")
  assert.equal(draft.title, "Rascunho")
  assert.equal(draft.status, "")
})

test("parseProject reads issue-field backed priority and dates", () => {
  const project = {
    id: "PVT_3",
    title: "Board",
    url: "https://github.com/orgs/CodeHamper/projects/1",
    fields: {
      nodes: [
        {
          id: "F_STATUS",
          name: "Status",
          dataType: "SINGLE_SELECT",
          options: [{ id: "OPT_TODO", name: "Todo", color: "GRAY" }],
        },
        { id: "F_PRIORITY", name: "Priority", dataType: "SINGLE_SELECT", options: [] },
        { id: "F_START", name: "Start date", dataType: "DATE" },
        { id: "F_TARGET", name: "Target date", dataType: "DATE" },
      ],
    },
    items: {
      nodes: [
        {
          id: "PVTI_9",
          fieldValues: {
            nodes: [
              {
                __typename: "ProjectV2ItemIssueFieldValue",
                field: { id: "F_PRIORITY", name: "Priority", dataType: "SINGLE_SELECT" },
                issueFieldValue: {
                  __typename: "IssueFieldSingleSelectValue",
                  name: "Urgent",
                  optionId: "IFSSO_1",
                  value: "Urgent",
                },
              },
              {
                __typename: "ProjectV2ItemIssueFieldValue",
                field: { id: "F_START", name: "Start date", dataType: "DATE" },
                issueFieldValue: { __typename: "IssueFieldDateValue", value: "2026-12-28" },
              },
              {
                __typename: "ProjectV2ItemIssueFieldValue",
                field: { id: "F_TARGET", name: "Target date", dataType: "DATE" },
                issueFieldValue: { __typename: "IssueFieldDateValue", value: "2026-12-29" },
              },
            ],
          },
          content: {
            __typename: "Issue",
            number: 783,
            title: "Cardápio",
            url: "https://github.com/CodeHamper/ch/issues/783",
            state: "OPEN",
            repository: { nameWithOwner: "CodeHamper/ch" },
            labels: { nodes: [] },
            assignees: { nodes: [] },
          },
        },
      ],
    },
  }
  const snapshot = parseProject(project, "CodeHamper", 1, 99)
  assert.equal(snapshot.priorityField?.id, "F_PRIORITY")
  const item = snapshot.items[0]
  assert.equal(item.priority, "Urgent")
  assert.equal(item.priorityOptionId, "IFSSO_1")
  assert.equal(item.startDate, "2026-12-28")
  assert.equal(item.targetDate, "2026-12-29")
  assert.equal(item.status, "")
})

test("parseProject falls back to the first single-select when Status is missing", () => {
  const project = {
    id: "PVT_2",
    title: "Board",
    url: "",
    fields: {
      nodes: [
        { id: "F_PRIORITY", name: "Priority", dataType: "SINGLE_SELECT", options: [{ id: "P_HIGH", name: "High", color: "RED" }] },
        { id: "F_STAGE", name: "Stage", dataType: "SINGLE_SELECT", options: [{ id: "S_TODO", name: "Todo", color: "GRAY" }] },
      ],
    },
    items: { nodes: [] },
  }
  const snapshot = parseProject(project, "acme", 2)
  assert.equal(snapshot.statusField?.id, "F_STAGE")
  assert.equal(snapshot.priorityField?.id, "F_PRIORITY")
})

test("fetchBoard paginates the organization project and sends the expected request", async () => {
  const calls: Array<{ url: string; body: any; headers: any }> = []
  const fetchImpl = (async (url: any, init: any) => {
    const body = JSON.parse(String(init.body))
    calls.push({ url: String(url), body, headers: init.headers })
    if (calls.length === 1) {
      return jsonResponse({
        data: {
          organization: {
            projectV2: {
              id: "PVT_1",
              title: "Backlog",
              url: "https://github.com/orgs/CodeHamper/projects/1",
              fields: { nodes: fieldsNodes },
              items: {
                pageInfo: { hasNextPage: true, endCursor: "CURSOR_1" },
                nodes: [issueNode],
              },
            },
          },
        },
      })
    }
    return jsonResponse({
      data: {
        organization: {
          projectV2: {
            items: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [draftNode],
            },
          },
        },
      },
    })
  }) as typeof fetch

  const snapshot = await fetchBoard({
    owner: "CodeHamper",
    projectNumber: 1,
    token: "token-123",
    fetchImpl,
    now: () => 5000,
  })

  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, GRAPHQL_URL)
  assert.equal(calls[0].headers.authorization, "Bearer token-123")
  assert.deepEqual(calls[0].body.variables, { owner: "CodeHamper", number: 1, after: null })
  assert.match(calls[0].body.query, /organization\(login: \$owner\)/)
  assert.match(calls[0].body.query, /projectV2\(number: \$number\)/)
  assert.match(calls[0].body.query, /ProjectV2ItemIssueFieldValue/)
  assert.match(calls[0].body.query, /IssueFieldDateValue/)
  assert.match(calls[0].body.query, /IssueFieldSingleSelectValue/)
  assert.deepEqual(calls[1].body.variables, { owner: "CodeHamper", number: 1, after: "CURSOR_1" })

  assert.equal(snapshot.fetchedAt, 5000)
  assert.equal(snapshot.items.length, 2)
  assert.deepEqual(
    snapshot.items.map((item) => item.id),
    ["PVTI_1", "PVTI_2"],
  )
})

test("fetchBoard falls back to the user project when the organization is not found", async () => {
  const queries: string[] = []
  const fetchImpl = (async (_url: any, init: any) => {
    const body = JSON.parse(String(init.body))
    queries.push(body.query)
    if (body.query.includes("organization(")) {
      return jsonResponse({ errors: [{ type: "NOT_FOUND", message: "Could not resolve to an Organization with the login of 'carlosstenzel'." }] })
    }
    return jsonResponse({
      data: {
        user: {
          projectV2: {
            id: "PVT_9",
            title: "Pessoal",
            url: "https://github.com/users/carlosstenzel/projects/9",
            fields: { nodes: fieldsNodes },
            items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [issueNode] },
          },
        },
      },
    })
  }) as typeof fetch

  const snapshot = await fetchBoard({
    owner: "carlosstenzel",
    projectNumber: 9,
    token: "token",
    fetchImpl,
  })

  assert.equal(queries.length, 2)
  assert.match(queries[1], /user\(login: \$owner\)/)
  assert.equal(snapshot.projectId, "PVT_9")
  assert.equal(snapshot.items.length, 1)
})

test("fetchBoard throws NOT_FOUND when neither organization nor user has the project", async () => {
  const fetchImpl = (async () =>
    jsonResponse({ data: { organization: null, user: null } })) as typeof fetch
  await assert.rejects(
    () => fetchBoard({ owner: "acme", projectNumber: 42, token: "token", fetchImpl }),
    isGithubError("NOT_FOUND"),
  )
})

test("graphqlRequest maps insufficient project scopes to SCOPE", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      errors: [
        {
          type: "INSUFFICIENT_SCOPES",
          message: "Your token has not been granted the required scopes to execute this query. The 'id' field requires one of the following scopes: ['read:project'].",
        },
      ],
    })) as typeof fetch

  await assert.rejects(
    () => graphqlRequest({ token: "t", query: "{ viewer { login } }", fetchImpl }),
    (error: unknown) =>
      error instanceof GithubError &&
      error.code === "SCOPE" &&
      error.message.includes("gh auth refresh -h github.com -s read:project -s project"),
  )
})

test("graphqlRequest maps HTTP failures to auth and rate limit errors", async () => {
  const unauthorized = (async () =>
    jsonResponse({ message: "Bad credentials" }, 401)) as typeof fetch
  await assert.rejects(
    () => graphqlRequest({ token: "t", query: "{ viewer { login } }", fetchImpl: unauthorized }),
    isGithubError("AUTH"),
  )

  const limited = (async () =>
    jsonResponse({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" })) as typeof fetch
  await assert.rejects(
    () => graphqlRequest({ token: "t", query: "{ viewer { login } }", fetchImpl: limited }),
    isGithubError("RATE_LIMIT"),
  )

  const forbidden = (async () =>
    jsonResponse({ message: "Resource not accessible by integration" }, 403)) as typeof fetch
  await assert.rejects(
    () => graphqlRequest({ token: "t", query: "{ viewer { login } }", fetchImpl: forbidden }),
    isGithubError("SCOPE"),
  )
})

test("graphqlRequest returns data on success", async () => {
  const fetchImpl = (async () =>
    jsonResponse({ data: { viewer: { login: "carlosstenzel" } } })) as typeof fetch
  const data = await graphqlRequest<any>({ token: "t", query: "{ viewer { login } }", fetchImpl })
  assert.equal(data.viewer.login, "carlosstenzel")
})

test("updateItemSingleSelect sends the field value mutation payload", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: "PVTI_1" } } } })
  }) as typeof fetch

  await updateItemSingleSelect({
    token: "token",
    projectId: "PVT_1",
    itemId: "PVTI_1",
    fieldId: "F_STATUS",
    optionId: "OPT_DONE",
    fetchImpl,
  })

  assert.match(captured.query, /updateProjectV2ItemFieldValue/)
  assert.deepEqual(captured.variables, {
    input: {
      projectId: "PVT_1",
      itemId: "PVTI_1",
      fieldId: "F_STATUS",
      value: { singleSelectOptionId: "OPT_DONE" },
    },
  })
})

test("parseProject reads content id, repository id and label details", () => {
  const project = {
    id: "PVT_4",
    title: "Board",
    url: "",
    fields: { nodes: fieldsNodes },
    items: {
      nodes: [
        {
          id: "PVTI_4",
          fieldValues: { nodes: [] },
          content: {
            __typename: "Issue",
            id: "I_783",
            number: 783,
            title: "Cardápio",
            url: "https://github.com/CodeHamper/ch/issues/783",
            state: "OPEN",
            repository: { id: "R_ch", nameWithOwner: "CodeHamper/ch" },
            labels: {
              nodes: [
                { id: "L_1", name: "cardapio", color: "1f883d" },
                { id: "L_2", name: "solicitacao", color: "0969da" },
              ],
            },
            assignees: { nodes: [] },
          },
        },
      ],
    },
  }
  const snapshot = parseProject(project, "CodeHamper", 1, 7)
  const item = snapshot.items[0]
  assert.equal(item.contentId, "I_783")
  assert.equal(item.repoId, "R_ch")
  assert.deepEqual(item.labels, ["cardapio", "solicitacao"])
  assert.deepEqual(item.labelDetails, [
    { id: "L_1", name: "cardapio", color: "1f883d" },
    { id: "L_2", name: "solicitacao", color: "0969da" },
  ])
})

test("updateItemTitle sends the issue and pull request title mutations", async () => {
  const calls: any[] = []
  const fetchImpl = (async (_url: any, init: any) => {
    calls.push(JSON.parse(String(init.body)))
    return jsonResponse({ data: { updateIssue: { issue: { id: "I_1", title: "New" } } } })
  }) as typeof fetch

  await updateItemTitle({
    token: "token",
    contentId: "I_1",
    kind: "issue",
    title: "New title",
    fetchImpl,
  })
  assert.match(calls[0].query, /updateIssue\(input: \$input\)/)
  assert.deepEqual(calls[0].variables, { input: { id: "I_1", title: "New title" } })

  await updateItemTitle({
    token: "token",
    contentId: "PR_1",
    kind: "pull_request",
    title: "PR title",
    fetchImpl,
  })
  assert.match(calls[1].query, /updatePullRequest\(input: \$input\)/)
  assert.deepEqual(calls[1].variables, { input: { pullRequestId: "PR_1", title: "PR title" } })
})

test("add and remove label mutations send labelableId and labelIds", async () => {
  const calls: any[] = []
  const fetchImpl = (async (_url: any, init: any) => {
    calls.push(JSON.parse(String(init.body)))
    return jsonResponse({ data: {} })
  }) as typeof fetch

  await addLabelsToContent({ token: "t", contentId: "I_1", labelIds: ["L_1", "L_2"], fetchImpl })
  assert.match(calls[0].query, /addLabelsToLabelable\(input: \$input\)/)
  assert.deepEqual(calls[0].variables, { input: { labelableId: "I_1", labelIds: ["L_1", "L_2"] } })

  await removeLabelsFromContent({ token: "t", contentId: "I_1", labelIds: ["L_2"], fetchImpl })
  assert.match(calls[1].query, /removeLabelsFromLabelable\(input: \$input\)/)
  assert.deepEqual(calls[1].variables, { input: { labelableId: "I_1", labelIds: ["L_2"] } })

  await addLabelsToContent({ token: "t", contentId: "I_1", labelIds: [], fetchImpl })
  await removeLabelsFromContent({ token: "t", contentId: "I_1", labelIds: [], fetchImpl })
  assert.equal(calls.length, 2)
})

test("normalizeLabelColor keeps valid hex colors and falls back", () => {
  assert.equal(normalizeLabelColor("#AABBCC"), "aabbcc")
  assert.equal(normalizeLabelColor(" 1f883d "), "1f883d")
  assert.equal(normalizeLabelColor("bad"), "ededed")
  assert.equal(normalizeLabelColor(""), "ededed")
})

test("createLabel sends the createLabel mutation and returns the label", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({
      data: { createLabel: { label: { id: "L_NEW", name: "novo", color: "0969da" } } },
    })
  }) as typeof fetch

  const label = await createLabel({
    token: "t",
    repositoryId: "R_ch",
    name: "novo",
    color: "#0969da",
    fetchImpl,
  })

  assert.match(captured.query, /createLabel\(input: \$input\)/)
  assert.deepEqual(captured.variables, {
    input: { repositoryId: "R_ch", name: "novo", color: "0969da" },
  })
  assert.deepEqual(label, { id: "L_NEW", name: "novo", color: "0969da" })
})

test("fetchRepoLabels reads repository labels for owner/name", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({
      data: {
        repository: {
          labels: {
            nodes: [
              { id: "L_1", name: "bug", color: "cf222e" },
              { id: "L_2", name: "cardapio", color: "1f883d" },
            ],
          },
        },
      },
    })
  }) as typeof fetch

  const labels = await fetchRepoLabels({ token: "t", repo: "CodeHamper/ch", fetchImpl })
  assert.deepEqual(captured.variables, { owner: "CodeHamper", name: "ch" })
  assert.match(captured.query, /repository\(owner: \$owner, name: \$name\)/)
  assert.deepEqual(labels, [
    { id: "L_1", name: "bug", color: "cf222e" },
    { id: "L_2", name: "cardapio", color: "1f883d" },
  ])

  await assert.rejects(
    () => fetchRepoLabels({ token: "t", repo: "invalid", fetchImpl }),
    isGithubError("NOT_FOUND"),
  )
})

test("ghToken prefers environment tokens and falls back to the gh CLI", async () => {
  assert.equal(await ghToken({ env: { GITHUB_TOKEN: "abc" }, runGhToken: async () => "zzz" }), "abc")
  assert.equal(await ghToken({ env: { GH_TOKEN: "def" }, runGhToken: async () => "zzz" }), "def")
  assert.equal(await ghToken({ env: {}, runGhToken: async () => " zzz\n" }), "zzz")
  await assert.rejects(
    () =>
      ghToken({
        env: {},
        runGhToken: async () => {
          throw new Error("not logged in")
        },
      }),
    isGithubError("NO_TOKEN"),
  )
})

test("parseProject attaches issue field ids, options and date/iteration fields", () => {
  const project = {
    id: "PVT_IF",
    title: "Board",
    url: "https://github.com/orgs/CodeHamper/projects/1",
    fields: {
      nodes: [
        {
          __typename: "ProjectV2SingleSelectField",
          id: "F_STATUS",
          name: "Status",
          dataType: "SINGLE_SELECT",
          options: [{ id: "OPT_TODO", name: "Todo", color: "GRAY" }],
        },
        { __typename: "ProjectV2SingleSelectField", id: "F_PRIORITY", name: "Priority", dataType: "SINGLE_SELECT", options: [] },
        { __typename: "ProjectV2Field", id: "F_START", name: "Start date", dataType: "DATE" },
        { __typename: "ProjectV2Field", id: "F_TARGET", name: "Target date", dataType: "DATE" },
        {
          __typename: "ProjectV2IterationField",
          id: "F_ITER",
          name: "Iteration",
          dataType: "ITERATION",
          configuration: { iterations: [{ id: "IT_1", title: "Iteration 1" }, { id: "IT_2", title: "Iteration 2" }] },
        },
      ],
    },
    items: { nodes: [] },
  }
  const issueFields = [
    {
      id: "IFSS_1",
      name: "Priority",
      dataType: "SINGLE_SELECT",
      options: [
        { id: "IFSSO_1", name: "Urgent", color: "" },
        { id: "IFSSO_2", name: "High", color: "" },
      ],
    },
    { id: "IFD_1", name: "Start date", dataType: "DATE", options: [] },
    { id: "IFD_2", name: "Target date", dataType: "DATE", options: [] },
  ]
  const snapshot = parseProject(project, "CodeHamper", 1, 10, issueFields)
  assert.equal(snapshot.priorityField?.issueFieldId, "IFSS_1")
  assert.deepEqual(
    snapshot.priorityField?.options.map((option) => option.id),
    ["IFSSO_1", "IFSSO_2"],
  )
  assert.equal(snapshot.startDateField?.id, "F_START")
  assert.equal(snapshot.startDateField?.issueFieldId, "IFD_1")
  assert.equal(snapshot.targetDateField?.issueFieldId, "IFD_2")
  assert.equal(snapshot.iterationField?.id, "F_ITER")
  assert.deepEqual(
    snapshot.iterationField?.options.map((option) => option.name),
    ["Iteration 1", "Iteration 2"],
  )
  assert.equal(snapshot.statusField?.issueFieldId, "")
  assert.equal(snapshot.viewerLogin, "")
})

test("parseProject exposes linked PR state, review decision and checks", () => {
  const project = {
    id: "PVT_PR",
    title: "Board",
    url: "https://github.com/orgs/CodeHamper/projects/1",
    fields: { nodes: fieldsNodes },
    items: {
      nodes: [
        {
          id: "PVTI_PR",
          fieldValues: { nodes: [] },
          content: {
            __typename: "PullRequest",
            id: "PR_1",
            number: 758,
            title: "Fix",
            url: "https://github.com/CodeHamper/ch/pull/758",
            state: "OPEN",
            isDraft: true,
            reviewDecision: "CHANGES_REQUESTED",
            headRefOid: "SHA_PR",
            repository: { id: "R_1", nameWithOwner: "CodeHamper/ch" },
            labels: { nodes: [] },
            assignees: { nodes: [] },
            commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
          },
        },
        {
          id: "PVTI_LINKED",
          fieldValues: { nodes: [] },
          content: {
            __typename: "Issue",
            id: "I_2",
            number: 783,
            title: "Cardapio",
            url: "https://github.com/CodeHamper/ch/issues/783",
            state: "OPEN",
            repository: { id: "R_1", nameWithOwner: "CodeHamper/ch" },
            labels: { nodes: [] },
            assignees: { nodes: [] },
            closedByPullRequestsReferences: {
              nodes: [
                {
                  id: "PR_758A",
                  number: 758,
                  url: "https://github.com/CodeHamper/ch/pull/758",
                  state: "CLOSED",
                  isDraft: false,
                  reviewDecision: "APPROVED",
                  headRefOid: "SHA_A",
                  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
                },
                {
                  id: "PR_759A",
                  number: 759,
                  url: "https://github.com/CodeHamper/ch/pull/759",
                  state: "OPEN",
                  isDraft: false,
                  reviewDecision: "REVIEW_REQUIRED",
                  headRefOid: "SHA_B",
                  commits: { nodes: [{ commit: { statusCheckRollup: { state: "PENDING" } } }] },
                },
              ],
            },
          },
        },
      ],
    },
  }
  const snapshot = parseProject(project, "CodeHamper", 1, 10)
  const pr = snapshot.items[0]
  assert.equal(pr.kind, "pull_request")
  assert.equal(pr.prNumber, 758)
  assert.equal(pr.prUrl, "https://github.com/CodeHamper/ch/pull/758")
  assert.equal(pr.prState, "OPEN")
  assert.equal(pr.prDraft, true)
  assert.equal(pr.prReview, "CHANGES_REQUESTED")
  assert.equal(pr.prChecks, "FAILURE")
  assert.equal(pr.prHeadOid, "SHA_PR")
  const linked = snapshot.items[1]
  assert.equal(linked.prNumber, 759)
  assert.equal(linked.prState, "OPEN")
  assert.equal(linked.prReview, "REVIEW_REQUIRED")
  assert.equal(linked.prChecks, "PENDING")
  assert.equal(linked.prHeadOid, "SHA_B")
  assert.equal(snapshot.items[0].iterationId, "")
})

test("parseIssueFields reads single select options and dates", () => {
  const defs = parseIssueFields({
    organization: {
      issueFields: {
        nodes: [
          {
            __typename: "IssueFieldSingleSelect",
            id: "IFSS_1",
            name: "Priority",
            dataType: "SINGLE_SELECT",
            options: [{ id: "IFSSO_1", name: "Urgent" }],
          },
          { __typename: "IssueFieldDate", id: "IFD_1", name: "Start date", dataType: "DATE" },
          { __typename: "IssueFieldText", name: "Notes", dataType: "TEXT" },
        ],
      },
    },
  })
  assert.deepEqual(defs, [
    { id: "IFSS_1", name: "Priority", dataType: "SINGLE_SELECT", options: [{ id: "IFSSO_1", name: "Urgent", color: "" }] },
    { id: "IFD_1", name: "Start date", dataType: "DATE", options: [] },
  ])
})

test("fetchBoard captures viewer and organization issue fields", async () => {
  const fetchImpl = (async (_url: any, init: any) => {
    const body = JSON.parse(String(init.body))
    assert.match(body.query, /viewer\s*\{/)
    assert.match(body.query, /issueFields\(first: 50\)/)
    assert.match(body.query, /ProjectV2IterationField/)
    assert.match(body.query, /closedByPullRequestsReferences/)
    assert.match(body.query, /statusCheckRollup/)
    assert.match(body.query, /headRefOid/)
    assert.match(body.query, /comments\s*\{\s*totalCount/)
    assert.doesNotMatch(body.query, /comments\(last:/)
    return jsonResponse({
      data: {
        viewer: { login: "carlosstenzel", id: "U_1" },
        organization: {
          issueFields: {
            nodes: [
              {
                __typename: "IssueFieldSingleSelect",
                id: "IFSS_1",
                name: "Priority",
                dataType: "SINGLE_SELECT",
                options: [{ id: "IFSSO_1", name: "Urgent" }],
              },
            ],
          },
          projectV2: {
            id: "PVT_1",
            title: "Backlog",
            url: "https://github.com/orgs/CodeHamper/projects/1",
            fields: { nodes: fieldsNodes },
            items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          },
        },
      },
    })
  }) as typeof fetch
  const snapshot = await fetchBoard({ owner: "CodeHamper", projectNumber: 1, token: "t", fetchImpl })
  assert.equal(snapshot.viewerLogin, "carlosstenzel")
  assert.equal(snapshot.viewerId, "U_1")
  assert.equal(snapshot.issueFields.length, 1)
  assert.equal(snapshot.priorityField?.issueFieldId, "IFSS_1")
})

test("updateItemFieldValue sends a generic value payload", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: "PVTI_1" } } } })
  }) as typeof fetch
  await updateItemFieldValue({
    token: "t",
    projectId: "PVT_1",
    itemId: "PVTI_1",
    fieldId: "F_DATE",
    value: { date: "2027-01-05" },
    fetchImpl,
  })
  assert.match(captured.query, /updateProjectV2ItemFieldValue/)
  assert.deepEqual(captured.variables.input, {
    projectId: "PVT_1",
    itemId: "PVTI_1",
    fieldId: "F_DATE",
    value: { date: "2027-01-05" },
  })
})

test("setIssueFieldValue sends the issue field mutation payload", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({ data: { setIssueFieldValue: { issue: { id: "I_1" } } } })
  }) as typeof fetch
  await setIssueFieldValue({
    token: "t",
    issueId: "I_1",
    fieldId: "IFD_1",
    value: { dateValue: "2027-01-05" },
    fetchImpl,
  })
  assert.match(captured.query, /setIssueFieldValue/)
  assert.deepEqual(captured.variables, {
    input: { issueId: "I_1", issueFields: [{ fieldId: "IFD_1", dateValue: "2027-01-05" }] },
  })
})

test("addAssigneesToContent sends assignee ids and skips empty lists", async () => {
  let captured: any = null
  let calls = 0
  const fetchImpl = (async (_url: any, init: any) => {
    calls += 1
    captured = JSON.parse(String(init.body))
    return jsonResponse({ data: { addAssigneesToAssignable: { assignable: { id: "I_1" } } } })
  }) as typeof fetch
  await addAssigneesToContent({ token: "t", contentId: "I_1", assigneeIds: ["U_1"], fetchImpl })
  assert.equal(calls, 1)
  assert.match(captured.query, /addAssigneesToAssignable/)
  assert.deepEqual(captured.variables, { input: { assignableId: "I_1", assigneeIds: ["U_1"] } })
  await addAssigneesToContent({ token: "t", contentId: "I_1", assigneeIds: [], fetchImpl })
  assert.equal(calls, 1)
})

test("parseProject reads sub-issue progress and open blockers", () => {
  const project = {
    id: "PVT_1",
    title: "Backlog",
    url: "https://github.com/orgs/CodeHamper/projects/1",
    fields: { nodes: fieldsNodes },
    items: {
      nodes: [
        {
          ...issueNode,
          content: {
            ...issueNode.content,
            subIssuesSummary: { total: 4, completed: 1 },
            issueDependenciesSummary: { blockedBy: 2, totalBlockedBy: 3 },
          },
        },
        draftNode,
      ],
    },
  }
  const snapshot = parseProject(project, "CodeHamper", 1, 10)
  assert.equal(snapshot.items[0].subTotal, 4)
  assert.equal(snapshot.items[0].subCompleted, 1)
  assert.equal(snapshot.items[0].blockedBy, 2)
  assert.equal(snapshot.items[1].subTotal, 0)
  assert.equal(snapshot.items[1].subCompleted, 0)
  assert.equal(snapshot.items[1].blockedBy, 0)
  assert.equal(parseProject({ ...project, items: { nodes: [issueNode] } }, "CodeHamper", 1, 10).items[0].subTotal, 0)
})

test("fetchBoard queries sub-issue summaries and issue dependencies", async () => {
  const queries: string[] = []
  const fetchImpl = (async (_url: any, init: any) => {
    const body = JSON.parse(String(init.body))
    queries.push(String(body.query))
    return jsonResponse({
      data: {
        organization: {
          projectV2: {
            id: "PVT_1",
            title: "Backlog",
            url: "https://github.com/orgs/CodeHamper/projects/1",
            fields: { nodes: fieldsNodes },
            items: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  ...issueNode,
                  content: {
                    ...issueNode.content,
                    subIssuesSummary: { total: 3, completed: 3 },
                    issueDependenciesSummary: { blockedBy: 1, totalBlockedBy: 1 },
                  },
                },
              ],
            },
          },
        },
      },
    })
  }) as typeof fetch
  const snapshot = await fetchBoard({ owner: "CodeHamper", projectNumber: 1, token: "t", fetchImpl })
  assert.match(queries[0], /subIssuesSummary/)
  assert.match(queries[0], /issueDependenciesSummary/)
  assert.equal(snapshot.items[0].subTotal, 3)
  assert.equal(snapshot.items[0].subCompleted, 3)
  assert.equal(snapshot.items[0].blockedBy, 1)
})

test("parseProject reads comments and linked pull request ids", () => {
  const project = {
    id: "PVT_1",
    title: "Backlog",
    url: "https://github.com/orgs/CodeHamper/projects/1",
    fields: { nodes: fieldsNodes },
    items: {
      nodes: [
        {
          ...issueNode,
          content: {
            ...issueNode.content,
            comments: {
              totalCount: 4,
              nodes: [{ id: "C1", author: { login: "ana" }, body: "oi", createdAt: "2026-12-27T10:00:00Z" }],
            },
            closedByPullRequestsReferences: {
              nodes: [
                {
                  id: "PR_1",
                  number: 12,
                  url: "https://github.com/CodeHamper/ch/pull/12",
                  state: "OPEN",
                  isDraft: false,
                  reviewDecision: "CHANGES_REQUESTED",
                  commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
                },
              ],
            },
          },
        },
      ],
    },
  }
  const snapshot = parseProject(project, "CodeHamper", 1, 10)
  const item = snapshot.items[0]
  assert.equal(item.commentCount, 4)
  assert.deepEqual(item.comments, [
    { id: "C1", author: "ana", body: "oi", createdAt: "2026-12-27T10:00:00Z" },
  ])
  assert.equal(item.prId, "PR_1")
  assert.equal(item.prNumber, 12)
  assert.equal(item.prChecks, "FAILURE")
  assert.equal(item.prReview, "CHANGES_REQUESTED")
})

test("addCommentToContent sends the AddCommentInput payload", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({
      data: {
        addComment: {
          commentEdge: {
            node: {
              id: "C_9",
              body: "hello",
              createdAt: "2026-12-28T12:00:00Z",
              author: { login: "carlosstenzel" },
            },
          },
        },
      },
    })
  }) as typeof fetch
  const comment = await addCommentToContent({ token: "t", subjectId: "I_1", body: "hello", fetchImpl })
  assert.match(captured.query, /addComment/)
  assert.deepEqual(captured.variables, { input: { subjectId: "I_1", body: "hello" } })
  assert.deepEqual(comment, {
    id: "C_9",
    author: "carlosstenzel",
    body: "hello",
    createdAt: "2026-12-28T12:00:00Z",
  })
})

test("mergePullRequest sends only the requested merge method", async () => {
  const captured: any[] = []
  const fetchImpl = (async (_url: any, init: any) => {
    captured.push(JSON.parse(String(init.body)))
    return jsonResponse({
      data: { mergePullRequest: { pullRequest: { id: "PR_1", state: "MERGED", merged: true } } },
    })
  }) as typeof fetch
  await mergePullRequest({ token: "t", pullRequestId: "PR_1", fetchImpl })
  await mergePullRequest({ token: "t", pullRequestId: "PR_1", method: "SQUASH", fetchImpl })
  assert.match(captured[0].query, /mergePullRequest/)
  assert.deepEqual(captured[0].variables, { input: { pullRequestId: "PR_1" } })
  assert.deepEqual(captured[1].variables, { input: { pullRequestId: "PR_1", mergeMethod: "SQUASH" } })
})

test("graphqlRequest keeps data when errors only point into the items list", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      data: { organization: { projectV2: { items: { nodes: [null] } } } },
      errors: [
        {
          type: "FORBIDDEN",
          path: ["organization", "projectV2", "items", "nodes", 0],
          message: "Resource not accessible by integration",
        },
      ],
    })) as typeof fetch
  const data = await graphqlRequest<any>({ token: "t", query: "{ x }", fetchImpl })
  assert.deepEqual(data, { organization: { projectV2: { items: { nodes: [null] } } } })
})

test("graphqlRequest fails when errors fall outside the items list", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      data: { organization: { projectV2: null } },
      errors: [
        { type: "FORBIDDEN", path: ["organization", "projectV2"], message: "Resource not accessible" },
      ],
    })) as typeof fetch
  await assert.rejects(
    () => graphqlRequest({ token: "t", query: "{ x }", fetchImpl }),
    isGithubError("SCOPE"),
  )
})

test("graphqlRequest classifies failures from status and error types, not body text", async () => {
  const plainText = (async () => new Response("rate limit", { status: 500 })) as typeof fetch
  await assert.rejects(
    () => graphqlRequest({ token: "t", query: "{ x }", fetchImpl: plainText }),
    isGithubError("API"),
  )
  const typed = (async () =>
    jsonResponse({ errors: [{ type: "RATE_LIMITED", message: "Something" }] })) as typeof fetch
  await assert.rejects(
    () => graphqlRequest({ token: "t", query: "{ x }", fetchImpl: typed }),
    isGithubError("RATE_LIMIT"),
  )
})

test("mergePullRequest locks the head commit when expectedHeadOid is given", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({
      data: { mergePullRequest: { pullRequest: { id: "PR_1", state: "MERGED", merged: true } } },
    })
  }) as typeof fetch
  await mergePullRequest({
    token: "t",
    pullRequestId: "PR_1",
    expectedHeadOid: "SHA_9",
    fetchImpl,
  })
  assert.deepEqual(captured.variables, {
    input: { pullRequestId: "PR_1", expectedHeadOid: "SHA_9" },
  })
})

test("fetchItemComments reads comments through node(id)", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({
      data: {
        node: {
          comments: {
            totalCount: 2,
            nodes: [{ id: "C1", author: { login: "ana" }, body: "oi", createdAt: "2026-12-27T10:00:00Z" }],
          },
        },
      },
    })
  }) as typeof fetch
  const result = await fetchItemComments({ token: "t", contentId: "I_1", fetchImpl })
  assert.match(captured.query, /node\(id: \$id\)/)
  assert.match(captured.query, /comments\(last: 10\)/)
  assert.deepEqual(captured.variables, { id: "I_1" })
  assert.equal(result.totalCount, 2)
  assert.deepEqual(result.comments, [{ id: "C1", author: "ana", body: "oi", createdAt: "2026-12-27T10:00:00Z" }])
})

test("fetchBoard retries without issueFields when the host rejects the preview connection", async () => {
  const queries: string[] = []
  const fetchImpl = (async (_url: any, init: any) => {
    const body = JSON.parse(String(init.body))
    queries.push(body.query)
    if (/organization\(/.test(body.query)) {
      return jsonResponse({
        errors: [{ type: "NOT_FOUND", message: "Could not resolve to an Organization with the login of 'someone'." }],
      })
    }
    if (/issueFields/.test(body.query)) {
      return jsonResponse({ errors: [{ message: "Field 'issueFields' doesn't exist on type 'User'" }] })
    }
    return jsonResponse({
      data: {
        viewer: { login: "v", id: "U" },
        user: {
          projectV2: {
            id: "PVT_1",
            title: "P",
            url: "https://github.com/users/someone/projects/1",
            fields: { nodes: fieldsNodes },
            items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          },
        },
      },
    })
  }) as typeof fetch
  const snapshot = await fetchBoard({ owner: "someone", projectNumber: 1, token: "t", fetchImpl })
  assert.equal(snapshot.projectId, "PVT_1")
  assert.equal(queries.filter((query) => /user\(/.test(query)).length, 2)
  assert.doesNotMatch(queries[queries.length - 1], /issueFields/)
})

test("parseProject reads the status value updatedAt for status age", () => {
  const project = {
    id: "PVT_1",
    title: "T",
    url: "https://github.com/orgs/CodeHamper/projects/1",
    fields: { nodes: fieldsNodes },
    items: {
      nodes: [
        {
          id: "PVTI_9",
          fieldValues: {
            nodes: [
              {
                name: "Todo",
                optionId: "OPT_TODO",
                updatedAt: "2026-12-20T10:00:00Z",
                field: { id: "F_STATUS", name: "Status" },
              },
            ],
          },
          content: {
            __typename: "Issue",
            number: 1,
            title: "Item",
            url: "https://github.com/CodeHamper/ch/issues/1",
            state: "OPEN",
            repository: { nameWithOwner: "CodeHamper/ch" },
            labels: { nodes: [] },
            assignees: { nodes: [] },
          },
        },
      ],
    },
  }
  const snapshot = parseProject(project, "CodeHamper", 1, 10)
  assert.equal(snapshot.items[0].statusOptionId, "OPT_TODO")
  assert.equal(snapshot.items[0].statusUpdatedAt, Date.parse("2026-12-20T10:00:00Z"))
  assert.equal(snapshot.items[0].commentCount, 0)
})

test("fetchBoard requests the status value updatedAt", async () => {
  let captured = ""
  const fetchImpl = (async (_url: any, init: any) => {
    captured = String(init.body)
    return jsonResponse({
      data: {
        viewer: { login: "v", id: "U" },
        organization: {
          projectV2: {
            id: "PVT_1",
            title: "P",
            url: "https://github.com/orgs/CodeHamper/projects/1",
            fields: { nodes: fieldsNodes },
            items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
            issueFields: { nodes: [] },
          },
        },
      },
    })
  }) as typeof fetch
  await fetchBoard({ owner: "CodeHamper", projectNumber: 1, token: "t", fetchImpl })
  assert.match(captured, /updatedAt/)
})

test("clearItemFieldValue sends the clear payload", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({ data: { clearProjectV2ItemFieldValue: { projectV2Item: { id: "PVTI_1" } } } })
  }) as typeof fetch
  await clearItemFieldValue({ token: "t", projectId: "PVT_1", itemId: "PVTI_1", fieldId: "F_DATE", fetchImpl })
  assert.match(captured.query, /clearProjectV2ItemFieldValue/)
  assert.deepEqual(captured.variables, { input: { projectId: "PVT_1", itemId: "PVTI_1", fieldId: "F_DATE" } })
})

test("deleteIssueFieldValue sends the issue field delete payload", async () => {
  let captured: any = null
  const fetchImpl = (async (_url: any, init: any) => {
    captured = JSON.parse(String(init.body))
    return jsonResponse({ data: { deleteIssueFieldValue: { issue: { id: "I_1" }, success: true } } })
  }) as typeof fetch
  await deleteIssueFieldValue({ token: "t", issueId: "I_1", fieldId: "IFD_1", fetchImpl })
  assert.match(captured.query, /deleteIssueFieldValue/)
  assert.deepEqual(captured.variables, { input: { issueId: "I_1", fieldId: "IFD_1" } })
})

test("graphqlRequest classifies the HTTP 200 GraphQL rate limit error and exposes the reset time", async () => {
  const resetSeconds = Math.floor(Date.parse("2026-12-29T21:28:11Z") / 1000)
  const fetchImpl = async () =>
    jsonResponse(
      { errors: [{ message: "API rate limit already exceeded for user ID 3890516." }], data: null },
      200,
      { "x-ratelimit-reset": String(resetSeconds), "x-ratelimit-remaining": "0" },
    )
  await assert.rejects(
    graphqlRequest({ token: "t", query: "{ viewer { login } }", fetchImpl: fetchImpl as unknown as typeof fetch }),
    (error: unknown) => {
      assert.ok(error instanceof GithubError)
      assert.equal(error.code, "RATE_LIMIT")
      assert.equal(error.retryAt, resetSeconds * 1000)
      return true
    },
  )
})

test("fetchRateLimit reads remaining points and the reset time", async () => {
  let sentBody: any = null
  const fetchImpl = async (_url: string, init?: RequestInit) => {
    sentBody = JSON.parse(String(init?.body ?? "{}"))
    return jsonResponse({ data: { rateLimit: { remaining: 1234, resetAt: "2026-12-29T21:28:11Z" } } })
  }
  const info = await fetchRateLimit({ token: "t", fetchImpl: fetchImpl as unknown as typeof fetch })
  assert.deepEqual(info, { remaining: 1234, resetAt: Date.parse("2026-12-29T21:28:11Z") })
  assert.match(sentBody.query, /rateLimit\s*\{\s*remaining\s+resetAt/)
})
