import { describe, expect, test } from "bun:test"

import { decideDesktopApproval, listDesktopApprovals } from "./desktop-approvals"

describe("desktop approvals", () => {
  const input = { approvalId: "a1", decision: "approved", sessionId: "s1", runId: "r1", toolInvocationId: "tool1", normalizedArgsHash: "hash1", capability: "github.comment" }
  test("sends the reviewed bindings exactly once and reports stale decisions", async () => {
    let calls = 0
    const result = await decideDesktopApproval(input, {
      readToken: async () => ({ access_token: "test-token" }),
      fetcher: async (url, init) => {
        calls++
        expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/approvals/a1")
        const { approvalId, ...decision } = input
        expect(JSON.parse(String(init.body))).toEqual(decision)
        return new Response(null, { status: 409 })
      },
    })
    expect(calls).toBe(1)
    expect(result.state).toBe("stale")
  })

  test("rejects invalid decisions and unauthenticated callers without a request", async () => {
    const fetcher = async () => { throw new Error("Must not fetch") }
    expect((await decideDesktopApproval({ ...input, decision: "approve-everything" }, { fetcher })).state).toBe("invalid")
    expect((await decideDesktopApproval(input, { readToken: async () => null, fetcher })).state).toBe("sign-in-required")
    expect((await decideDesktopApproval({ ...input, approvalId: "../a1" }, { fetcher })).state).toBe("invalid")
  })

  test("uncertain decision failures are never retried", async () => {
    let calls = 0
    expect((await decideDesktopApproval(input, {
      readToken: async () => ({ access_token: "test-token" }),
      fetcher: async () => { calls++; throw new Error("Disconnected after commit") },
    })).state).toBe("unavailable")
    expect(calls).toBe(1)
  })
  test("reads approval previews without returning credentials", async () => {
    const result = await listDesktopApprovals({
      readToken: async () => ({ access_token: "test-token" }),
      fetcher: async (url, init) => {
        expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/approvals")
        expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-token")
        return Response.json({ approvals: [{ id: "a1", sessionId: "s1", runId: "r1", toolInvocationId: "tool1", normalizedArgsHash: "hash1", capability: "github.comment", status: "pending", expiresAt: "2030-01-01T00:00:00Z", mutation: { tool: "github.comment", text: "Hello", target: { repository: "owner/repo", issueNumber: 3 } } }] })
      },
    })
    expect(result.state).toBe("ready")
    expect(result.approvals[0]?.preview).toContain("owner/repo")
    expect(JSON.stringify(result)).not.toContain("test-token")
  })
})
