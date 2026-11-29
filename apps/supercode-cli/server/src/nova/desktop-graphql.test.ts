import { describe, expect, test } from "bun:test"

import { executeDesktopGraphql } from "./desktop-graphql"

describe("Nova desktop GraphQL", () => {
  test("native grants are not exposed through GraphQL and workspace queries use opaque IDs", async () => {
    const workspace = { workspaceId: "w1", projectId: "p1", threadId: "s1", path: "/project", branch: "main", sourceRef: "refs/heads/main", baseSha: "a".repeat(40), mode: "current" as const }
    let bound: unknown
    const workspaces = {
      projects: async () => [{ id: "p1", name: "Project", path: "/project", repositoryFullName: null, isGit: true }],
      bind: async (input: unknown) => { bound = input; return workspace },
      inspect: async () => ({ ...workspace, paths: ["README.md"], diff: "", diffTruncated: false, pendingPatch: null, files: [] }),
    }
    const result = await executeDesktopGraphql({ query: "mutation { bindWorkspace(sessionId: \"s1\", projectId: \"p1\") { workspaceId } }" }, { workspaces })
    expect(result.errors).toBeUndefined()
    expect(bound).toEqual({ sessionId: "s1", projectId: "p1" })
    const inspected = await executeDesktopGraphql({ query: "{ workspace(sessionId: \"s1\") { workspaceId paths diffTruncated files { path status } } }" }, { workspaces })
    expect(inspected.errors).toBeUndefined()
    expect("data" in inspected && inspected.data?.workspace).toMatchObject({ diffTruncated: false })
    expect((await executeDesktopGraphql({ query: "mutation { grantProject(path: \"/etc\") { id } }" })).errors).toBeDefined()
  })

  test("approval mutations preserve the reviewed action bindings", async () => {
    let received: unknown
    const input = { approvalId: "a1", decision: "denied", sessionId: "s1", runId: "r1", toolInvocationId: null, capability: "github.comment", normalizedArgsHash: "hash1" }
    const result = await executeDesktopGraphql({ query: "mutation($input: ApprovalDecision!) { decideApproval(input: $input) { state status } }", variables: { input } }, {
      decideApproval: async (value) => { received = value; return { state: "ready", status: "denied" } },
    })
    expect(result.errors).toBeUndefined()
    expect(received).toEqual(input)
  })
  test("executes typed session and history queries with variables", async () => {
    const result = await executeDesktopGraphql({
      query: "query($id: ID!) { sessions { state sessions { id objective } } sessionHistory(id: $id) { state messages { content } hasMore } }",
      variables: { id: "session-1" },
    }, {
      listSessions: async () => ({ state: "ready", sessions: [{ id: "session-1", objective: "Hello", status: "idle", updatedAt: "today", activeRunId: null }] }),
      readSession: async (id) => ({ state: "ready", messages: [{ id, role: "user", content: "Hello", sequence: 1 }], activities: [], hasMore: false, nextSequence: 1 }),
    })
    expect(result.errors).toBeUndefined()
    expect(JSON.parse(JSON.stringify("data" in result ? result.data : null))).toEqual({ sessions: { state: "ready", sessions: [{ id: "session-1", objective: "Hello" }] }, sessionHistory: { state: "ready", messages: [{ content: "Hello" }], hasMore: false } })
  })

  test("rejects malformed and excessively complex queries", async () => {
    expect((await executeDesktopGraphql({ query: "{" })).errors).toBeDefined()
    expect((await executeDesktopGraphql({ query: `{ ${Array(51).fill("__typename").join(" ")} }` })).errors).toBeDefined()
    expect((await executeDesktopGraphql({ query: "{ sessions { state } }", extra: true })).errors).toBeDefined()
  })

  test("creates a thread only for an explicit mutation", async () => {
    let calls = 0
    const result = await executeDesktopGraphql({ query: "mutation($objective: String!) { createSession(objective: $objective) { state session { id objective } } }", variables: { objective: "Build a feature" } }, {
      createSession: async (objective) => {
        calls++
        return { state: "ready", session: { id: "s1", objective, status: "idle", updatedAt: "today", activeRunId: null } }
      },
    })
    expect(calls).toBe(1)
    expect(JSON.parse(JSON.stringify("data" in result ? result.data : null))).toEqual({ createSession: { state: "ready", session: { id: "s1", objective: "Build a feature" } } })
  })

  test("exposes approval metadata through GraphQL", async () => {
    const result = await executeDesktopGraphql({ query: "{ approvals { state approvals { id capability preview } } }" }, {
      listApprovals: async () => ({ state: "ready", approvals: [{ id: "a1", sessionId: "s1", runId: "r1", toolInvocationId: "tool1", normalizedArgsHash: "hash1", capability: "github.comment", status: "pending", expiresAt: "2030-01-01", mutation: null, preview: null }] }),
    })
    expect(result.errors).toBeUndefined()
    expect(JSON.parse(JSON.stringify("data" in result ? result.data : null))).toEqual({ approvals: { state: "ready", approvals: [{ id: "a1", capability: "github.comment", preview: null }] } })
  })
})
