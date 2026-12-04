import { expect, test } from "bun:test"
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { verifyComputerDeviceProof } from "@super/nova/computer-device"
import { DesktopComputerAgent } from "./desktop-computer"
import { generateKeyPairSync, randomUUID } from "node:crypto"

test("signed-in desktop discovers itself without a project grant or pairing code", async () => {
  const home = await mkdtemp(join(tmpdir(), "nova-computer-"))
  const proofs: Array<{ operation: string; publicId: string; publicKey: string; timestamp: number; nonce: string; payload: unknown; signature: string }> = []
  let enabled = false
  const agent = new DesktopComputerAgent({
    home, readToken: async () => ({ access_token: "desktop-token" }), readIdentity: async () => ({ issuer: "https://auth.example", subject: "owner" }),
    computer: { status: () => ({ connected: enabled, enabled, busy: false }), enable: async () => { enabled = true; return { connected: true, enabled, busy: false } }, disable: async () => { enabled = false; return { connected: false, enabled, busy: false } }, call: async () => ({ successful: true, text: "apps", truncated: false }) },
    fetcher: async (url, init) => {
      expect(String(url)).toBe("https://nova.supercodeai.tech/api/desktop/nova/computer/device")
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer desktop-token")
      const proof = JSON.parse(String(init?.body))
      expect(verifyComputerDeviceProof(proof)).toBe(true)
      proofs.push(proof)
      return Response.json({ deviceId: "device", enabled: false, requests: [] })
    },
  })
  try {
    await agent.tick()
    await agent.tick()
    expect(proofs).toHaveLength(2)
    expect(proofs[0]?.publicId).toBe(proofs[1]?.publicId)
    expect(enabled).toBe(false)
    const directory = join(home, ".nova", "desktop", "computers")
    const files = await readdir(directory)
    expect(files).toHaveLength(1)
    if (process.platform !== "win32") expect((await stat(join(directory, files[0]!))).mode & 0o777).toBe(0o600)
    expect(await readFile(join(directory, files[0]!), "utf8")).not.toContain("desktop-token")
  } finally { await agent.stop(); await rm(home, { recursive: true, force: true }) }
})

test("desktop commands are claimed once and never replayed after a lost completion", async () => {
  const home = await mkdtemp(join(tmpdir(), "nova-computer-"))
  let enabled = false
  let signedIn = true
  let actions = 0
  let claims = 0
  const agent = new DesktopComputerAgent({
    home, readToken: async () => signedIn ? { access_token: "token" } : null, readIdentity: async () => ({ issuer: "https://auth.example", subject: "owner" }),
    computer: { status: () => ({ connected: enabled, enabled, busy: false }), enable: async () => { enabled = true; return { connected: true, enabled, busy: false } }, disable: async () => { enabled = false; return { connected: false, enabled, busy: false } }, call: async (value) => { if ((value as { tool: string }).tool === "run_steps") actions++; return { successful: true, text: "observed", truncated: false } } },
    fetcher: async (_url, init) => {
      const proof = JSON.parse(String(init?.body))
      expect(verifyComputerDeviceProof(proof)).toBe(true)
      if (proof.operation === "claim") { claims++; return Response.json({ ok: true }) }
      if (proof.operation === "complete") throw new Error("Completion response lost")
      return Response.json({ deviceId: "device", enabled: true, requests: [{ id: "request", runId: "run", expiresAt: new Date(Date.now() + 30_000).toISOString(), call: { tool: "run_steps", args: { pid: 1, window_id: 2, steps: [{ tool: "click", args: { element_token: "snapshot:1" } }] } } }] })
    },
  })
  try {
    await expect(agent.tick()).rejects.toThrow("Completion response lost")
    await agent.tick()
    expect(actions).toBe(1)
    expect(claims).toBe(1)
    signedIn = false
    await agent.tick()
    expect(enabled).toBe(false)
  } finally { await agent.stop(); await rm(home, { recursive: true, force: true }) }
})

test("approved web link operates without desktop authentication and stops when revoked", async () => {
  const key = generateKeyPairSync("ed25519")
  const identity = { publicId: randomUUID(), privateKey: key.privateKey.export({ type: "pkcs8", format: "pem" }).toString() }
  let enabled = false
  let revoked = false
  let heartbeats = 0
  const agent = new DesktopComputerAgent({
    readLinkedIdentity: async () => identity,
    readToken: async () => { throw new Error("Desktop login must remain separate") },
    computer: {
      status: () => ({ connected: enabled, enabled, busy: false }),
      enable: async () => { enabled = true; return { connected: true, enabled, busy: false } },
      disable: async () => { enabled = false; return { connected: false, enabled, busy: false } },
      call: async () => ({ successful: true, text: "observed", truncated: false }),
    },
    fetcher: async (url, init) => {
      expect(url).toEndWith("/computer/linked-device")
      expect(new Headers(init.headers).has("authorization")).toBe(false)
      expect(verifyComputerDeviceProof(JSON.parse(String(init.body)))).toBe(true)
      heartbeats++
      return revoked ? Response.json({}, { status: 409 }) : Response.json({ deviceId: "web-device", enabled: true, requests: [] })
    },
  })
  try {
    await agent.tick()
    expect(enabled).toBe(true)
    revoked = true
    await expect(agent.tick()).rejects.toThrow("unavailable")
    expect(enabled).toBe(false)
    expect(heartbeats).toBe(2)
  } finally { await agent.stop() }
})

test("desktop setup exposes this computer's registration and permission state without enabling actions", async () => {
  const home = await mkdtemp(join(tmpdir(), "nova-setup-"))
  const agent = new DesktopComputerAgent({
    home, displayName: "My Mac", readToken: async () => ({ access_token: "token" }), readIdentity: async () => ({ issuer: "https://auth.example", subject: "owner" }),
    computer: {
      status: () => ({ connected: false, enabled: false, busy: false, permissions: { accessibility: false, screenRecording: true } }),
      enable: async () => { throw new Error("Setup must not enable actions") },
      disable: async () => ({ connected: false, enabled: false, busy: false }),
      call: async () => { throw new Error("Setup must not issue actions") },
    },
    fetcher: async () => Response.json({ deviceId: "this-mac", enabled: false, requests: [] }),
  })
  try {
    await agent.tick()
    expect(await agent.setupStatus()).toEqual({ deviceId: "this-mac", displayName: "My Mac", state: "disabled", permissions: { accessibility: false, screenRecording: true }, error: null })
    await agent.disconnect()
    expect(await agent.setupStatus()).toMatchObject({ deviceId: null, state: "signed-out" })
  } finally { await agent.stop(); await rm(home, { recursive: true, force: true }) }
})
