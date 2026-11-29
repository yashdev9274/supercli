import { describe, expect, test } from "bun:test"

import { createDesktopSession, listDesktopSessions, readDesktopSession } from "./desktop-sessions"

describe("desktop Nova sessions", () => {
  test("requires a CLI token without making a network request", async () => {
    let requested = false
    const result = await listDesktopSessions({
      readToken: async () => null,
      fetcher: async () => { requested = true; throw new Error("unexpected") },
    })
    expect(result.state).toBe("sign-in-required")
    expect(requested).toBe(false)
  })

  test("uses the fixed Nova desktop endpoint and returns validated session data", async () => {
    const result = await listDesktopSessions({
      readToken: async () => ({ access_token: "test-token" }),
      fetcher: async (url, init) => {
        expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/sessions")
        expect(init?.redirect).toBe("error")
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-token")
        return Response.json({ sessions: [{ id: "s1", objective: "Test", status: "idle", updatedAt: "now", activeRunId: null, privateField: "discard" }] })
      },
    })
    expect(result).toEqual({ state: "ready", sessions: [{ id: "s1", objective: "Test", status: "idle", updatedAt: "now", activeRunId: null }] })
  })

  test("handles expired credentials and malformed upstream responses", async () => {
    const readToken = async () => ({ access_token: "test-token" })
    expect((await listDesktopSessions({ readToken, fetcher: async () => new Response(null, { status: 401 }) })).state).toBe("sign-in-required")
    expect((await listDesktopSessions({ readToken, fetcher: async () => Response.json({ sessions: [null] }) })).state).toBe("unavailable")
  })

  test("reads bounded history from the matching session and rejects invalid identifiers", async () => {
    const readToken = async () => ({ access_token: "test-token" })
    let called = false
    const fetcher = async (url: string) => {
      called = true
      expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/sessions/session-1/sync?after=0&limit=100")
      return Response.json({ messages: [{ id: "m1", role: "user", content: "Hello", sequence: 1 }], activities: [], hasMore: false, nextSequence: 1 })
    }
    expect((await readDesktopSession("../other", { readToken, fetcher })).state).toBe("unavailable")
    expect(called).toBe(false)
    expect(await readDesktopSession("session-1", { readToken, fetcher })).toEqual({ state: "ready", messages: [{ id: "m1", role: "user", content: "Hello", sequence: 1 }], activities: [], hasMore: false, nextSequence: 1 })
  })

  test("creates a session once and reports uncertain failures without retrying", async () => {
    let calls = 0
    const readToken = async () => ({ access_token: "test-token" })
    const result = await createDesktopSession("  Build a feature  ", { readToken, fetcher: async (url, init) => {
      calls++
      expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/sessions")
      expect(init.method).toBe("POST")
      expect(JSON.parse(String(init.body))).toEqual({ objective: "Build a feature", mode: "agent" })
      throw new Error("network timeout")
    } })
    expect(result.state).toBe("unavailable")
    expect(calls).toBe(1)
  })

  test("loads subsequent pages and rejects non-advancing cursors", async () => {
    const readToken = async () => ({ access_token: "test-token" })
    const fetcher = async (url: string) => {
      expect(url).toContain("after=100&limit=100")
      return Response.json({ messages: [], activities: [], hasMore: true, nextSequence: 100 })
    }
    expect((await readDesktopSession("session-1", { after: 100, readToken, fetcher })).state).toBe("unavailable")
    expect((await readDesktopSession("session-1", { after: -1, readToken, fetcher })).state).toBe("unavailable")
  })
})
