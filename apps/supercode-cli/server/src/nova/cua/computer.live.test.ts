import { expect, test } from "bun:test"
import { startWorkspaceCompanion } from "../workspaces/server"
import { DesktopComputerAgent } from "./desktop-computer"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { verifyComputerDeviceProof } from "@super/nova/computer-device"

test.skipIf(process.env.NOVA_CUA_LIVE !== "1")("live paired companion can enable Cua, observe apps, and stop", async () => {
  const origin = "http://localhost:3003"
  const companion = startWorkspaceCompanion({ roots: [process.cwd()], origins: [origin], port: 0 })
  const base = `http://127.0.0.1:${companion.server.port}`
  let token = ""
  const request = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  try {
    expect((await request("/computer/status")).status).toBe(401)
    token = (await (await request("/pair", { code: companion.code })).json()).token
    expect((await (await request("/computer/status")).json()).enabled).toBe(false)
    expect((await (await request("/computer/enable")).json()).enabled).toBe(true)
    const observation = await (await request("/computer/call", { tool: "list_apps", args: {} })).json()
    expect(observation.successful).toBe(true)
    expect(observation.text.length).toBeGreaterThan(0)
    expect((await (await request("/computer/disable")).json()).enabled).toBe(false)
    expect((await request("/computer/call", { tool: "list_apps", args: {} })).status).toBe(409)
  } finally { companion.stop() }
}, 30_000)

test.skipIf(process.env.NOVA_CUA_LIVE !== "1")("direct desktop Cua connection observes windows without repository pairing", async () => {
  const home = await mkdtemp(join(tmpdir(), "nova-direct-cua-"))
  let enabled = true
  let completed = false
  let publicId: string | undefined
  const agent = new DesktopComputerAgent({
    home, readToken: async () => ({ access_token: "test-desktop-credential" }), readIdentity: async () => ({ issuer: "https://auth.example", subject: "live-test" }),
    fetcher: async (_url, init) => {
      const proof = JSON.parse(String(init.body))
      expect(verifyComputerDeviceProof(proof)).toBe(true)
      if (publicId) expect(proof.publicId).toBe(publicId)
      publicId = proof.publicId
      if (proof.operation === "claim") return Response.json({ ok: true })
      if (proof.operation === "complete") {
        expect(proof.payload.result.successful).toBe(true)
        expect(proof.payload.result.text.length).toBeGreaterThan(0)
        completed = true
        return Response.json({ ok: true })
      }
      return Response.json({ deviceId: "live-desktop", enabled, requests: enabled && !completed ? [{ id: "observe", runId: "run", call: { tool: "list_windows", args: {} }, expiresAt: new Date(Date.now() + 30_000).toISOString() }] : [] })
    },
  })
  try {
    await agent.tick()
    expect(completed).toBe(true)
    enabled = false
    await agent.tick()
  } finally { await agent.stop(); await rm(home, { recursive: true, force: true }) }
}, 30_000)
