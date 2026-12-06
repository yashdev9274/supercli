import { expect, test } from "bun:test"
import type { LocalCodexClient } from "./codex-local"
import { localAgentConnection, localAgentEnabled, readDesktopLocalAgents, refreshDesktopLocalAgents, setLocalAgentConnection, setLocalAgentEnabled } from "./local-agent-connection"
import { installNovaClientPlatform, novaClientPlatform } from "@super/nova/client-platform"

test("local provider and model controls gate execution independently", () => {
  const client = {} as LocalCodexClient
  setLocalAgentConnection(client, [{ id: "claude-code", label: "Claude Code" }])
  expect(localAgentEnabled("claude-code")).toBe(true)
  setLocalAgentEnabled("claude-code", false)
  expect(localAgentEnabled("claude-code")).toBe(false)
  setLocalAgentEnabled("claude-code", true)
  setLocalAgentEnabled("claude-code", false, true)
  expect(localAgentEnabled("claude-code")).toBe(false)
  setLocalAgentEnabled("claude-code", true, true)
  expect(localAgentEnabled("claude-code")).toBe(true)
  expect(localAgentEnabled("unknown")).toBe(false)
  setLocalAgentConnection(null, [{ id: "claude-code", label: "Claude Code" }])
  expect(localAgentEnabled("claude-code")).toBe(false)
  setLocalAgentConnection(null)
})

test("desktop discovery rejects SPA HTML and malformed responses with actionable errors", async () => {
  const html = (async () => new Response("<!doctype html><div id='root'></div>", { headers: { "Content-Type": "text/html" } })) as unknown as typeof fetch
  await expect(readDesktopLocalAgents(html)).rejects.toThrow("local agent service needs a restart")
  await expect(readDesktopLocalAgents((async () => Response.json({ agents: null })) as unknown as typeof fetch)).rejects.toThrow("Invalid local agent discovery response")
  await expect(readDesktopLocalAgents((async () => new Response("invalid", { headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch)).rejects.toThrow("invalid local agent response")
})

test("automatic desktop discovery lists Cursor before pairing and refresh bypasses stale companions", async () => {
  const originalFetch = globalThis.fetch
  const previousPlatform = novaClientPlatform()
  const agents = [{ id: "cursor-agent", label: "Cursor Agent" }]
  installNovaClientPlatform({ connectLocalCodex: async () => ({ port: 43127, code: "fixture" }), workspaceRequest: async () => Response.json({}) })
  globalThis.fetch = (async (url) => {
    expect(url).toBe("/desktop/local-agents")
    return Response.json({ agents })
  }) as typeof fetch
  try {
    setLocalAgentConnection(null)
    await refreshDesktopLocalAgents()
    expect(localAgentConnection().agents).toEqual(agents)
    const stale = { agents: async () => { throw new Error("Stale companion") } } as unknown as LocalCodexClient
    setLocalAgentConnection(stale)
    await refreshDesktopLocalAgents()
    expect(localAgentConnection().agents).toEqual(agents)
    expect(localAgentConnection().client).toBe(stale)
  } finally {
    globalThis.fetch = originalFetch
    setLocalAgentConnection(null)
    installNovaClientPlatform(previousPlatform)
  }
})

test("desktop Cursor enables and answers without invoking the Codex folder picker", async () => {
  const originalFetch = globalThis.fetch
  const previousPlatform = novaClientPlatform()
  let turns = 0
  installNovaClientPlatform({
    connectLocalCodex: async () => { throw new Error("Folder picker must not open") },
    workspaceRequest: async () => Response.json({}),
    localAgentRequest: async (input) => {
      turns++
      expect(input).toEqual({ provider: "cursor-agent", content: "hello", workspaceId: undefined })
      return new Response('{"type":"text","content":"Hello from Cursor"}\n{"type":"finish","reason":"completed"}\n', { headers: { "Content-Type": "application/x-ndjson" } })
    },
  })
  globalThis.fetch = (async () => Response.json({ agents: [{ id: "cursor-agent", label: "Cursor Agent" }] })) as unknown as typeof fetch
  try {
    setLocalAgentConnection(null)
    await refreshDesktopLocalAgents()
    setLocalAgentEnabled("cursor-agent", false)
    expect(localAgentEnabled("cursor-agent")).toBe(false)
    setLocalAgentEnabled("cursor-agent", true)
    expect(localAgentEnabled("cursor-agent")).toBe(true)
    const events = []
    for await (const event of localAgentConnection().client!.agentTurn("cursor-agent", "hello", new AbortController().signal)) events.push(event)
    expect(turns).toBe(1)
    expect(events).toEqual([{ type: "text", content: "Hello from Cursor" }, { type: "finish", reason: "completed" }])
  } finally {
    globalThis.fetch = originalFetch
    setLocalAgentConnection(null)
    installNovaClientPlatform(previousPlatform)
  }
})

test("web companion rejects workspace selection instead of running in its startup folder", async () => {
  const { LocalCodexClient } = await import("./codex-local")
  const client = new LocalCodexClient(43127, "http://localhost:3000")
  await expect(client.agentTurn("claude-code", "Inspect project", new AbortController().signal, "selected-workspace").next()).rejects.toThrow("cannot select this workspace")
})
