import { beforeEach, expect, mock, test } from "bun:test"
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto"
import { computerDeviceMessage } from "@super/nova/computer-device"

const key = generateKeyPairSync("ed25519")
const publicKey = key.publicKey.export({ type: "spki", format: "der" }).toString("base64url")
const publicId = randomUUID()
let device: { id: string; userId: string; organizationId: string; publicKey: string; revokedAt: Date | null; status: string } | null = null
let invocationStatus = "pending"
let runAllowed = true
let linkApproved = false
let memberActive = true
const nonces = new Set<string>()

mock.module("./connected-computers", () => ({ COMPUTER_ONLINE_MS: 30_000, computerOrganization: async () => "org", requireConnectedComputer: async () => device }))
mock.module("../harness/durable-store", () => ({ authorizeHarnessRun: async () => { if (!runAllowed) throw new Error("Run cancelled") } }))
mock.module("@super/db", () => ({ default: {
  desktopControlDevice: { findFirst: async () => linkApproved ? { membershipId: "member" } : null },
  organizationMembership: { findFirst: async () => memberActive ? { id: "member" } : null },
  desktopDevice: {
    findUnique: async () => device,
    create: async ({ data }: { data: object }) => { device = { id: "device", userId: "owner", organizationId: "org", publicKey, revokedAt: null, status: "cua-disabled", ...data }; return device },
    updateMany: async ({ where, data }: { where: { status: string }; data: object }) => { if (device?.status !== where.status) return { count: 0 }; Object.assign(device, data); return { count: 1 } },
    findUniqueOrThrow: async () => device,
  },
  desktopControlNonce: { create: async ({ data }: { data: { nonceHash: string } }) => { if (nonces.has(data.nonceHash)) throw new Error("Replay"); nonces.add(data.nonceHash) }, deleteMany: async () => ({ count: 0 }) },
  toolInvocation: {
    findMany: async () => [],
    findFirst: async () => ({ id: "request", runId: "run", run: { agentSessionId: "thread" } }),
    updateMany: async ({ where, data }: { where: { status: string }; data: { status: string } }) => { if (invocationStatus !== where.status) return { count: 0 }; invocationStatus = data.status; return { count: 1 } },
  },
} }))
const { handleComputerDevice } = await import("./computer-device-route")
const { POST: linkedDevice } = await import("../../../app/api/desktop/nova/computer/linked-device/route")
function request(operation: string, payload: unknown) {
  const timestamp = Date.now()
  const nonce = randomBytes(32).toString("base64url")
  const signature = sign(null, computerDeviceMessage(operation, publicId, publicKey, timestamp, nonce, payload), key.privateKey).toString("base64url")
  return new Request("https://nova.example/api/desktop/nova/computer/device", { method: "POST", body: JSON.stringify({ operation, publicId, publicKey, timestamp, nonce, payload, signature }) })
}
beforeEach(() => { device = null; invocationStatus = "pending"; runAllowed = true; linkApproved = false; memberActive = true; nonces.clear() })

test("desktop registration is automatic but starts with control disabled", async () => {
  const response = await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner")
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ enabled: false, requests: [] })
  expect(device?.status).toBe("cua-disabled")
})
test("another account or revoked device cannot reuse a registered computer", async () => {
  await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner")
  expect((await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "enabled" }), "other-account")).status).toBe(409)
  device!.revokedAt = new Date()
  expect((await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "enabled" }), "owner")).status).toBe(409)
})
test("only enabled devices on active runs can claim once", async () => {
  await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner")
  const payload = { id: "request", runId: "run" }
  expect((await handleComputerDevice(request("claim", payload), "owner")).status).toBe(409)
  device!.status = "cua-enabled"
  runAllowed = false
  expect((await handleComputerDevice(request("claim", payload), "owner")).status).toBe(409)
  runAllowed = true
  expect((await handleComputerDevice(request("claim", payload), "owner")).status).toBe(200)
  expect((await handleComputerDevice(request("claim", payload), "owner")).status).toBe(409)
  expect(invocationStatus).toBe("executing")
})
test("signed heartbeat replay is rejected", async () => {
  const message = request("heartbeat", { displayName: "Desktop", state: "disabled" })
  const replay = message.clone()
  expect((await handleComputerDevice(message, "owner")).status).toBe(200)
  expect((await handleComputerDevice(replay, "owner")).status).toBe(409)
})

test("key-only access cannot register a device or reuse an unlinked desktop", async () => {
  expect((await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner", true)).status).toBe(409)
  expect(device).toBeNull()
  await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner")
  expect((await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner", true)).status).toBe(409)
  linkApproved = true
  expect((await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner", true)).status).toBe(200)
  memberActive = false
  expect((await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner", true)).status).toBe(409)
  memberActive = true
  linkApproved = false
  expect((await handleComputerDevice(request("heartbeat", { displayName: "Desktop", state: "disabled" }), "owner", true)).status).toBe(409)
})

test("linked HTTP endpoint authenticates the device proof and resolves its web owner", async () => {
  await handleComputerDevice(request("heartbeat", { displayName: "Mac", state: "disabled" }), "web-owner")
  expect((await linkedDevice(request("heartbeat", { displayName: "Mac", state: "disabled" }))).status).toBe(409)
  linkApproved = true
  expect((await linkedDevice(request("heartbeat", { displayName: "Mac", state: "disabled" }))).status).toBe(200)
  const tampered = await request("heartbeat", { displayName: "Mac", state: "disabled" }).json()
  tampered.payload.displayName = "Forged"
  expect((await linkedDevice(new Request("https://nova.example/api/desktop/nova/computer/linked-device", { method: "POST", body: JSON.stringify(tampered) }))).status).toBe(409)
})
