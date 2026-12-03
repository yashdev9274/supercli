import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto"
import { hostname } from "node:os"
import { z } from "zod"
import { computerDeviceMessage } from "@super/nova/computer-device"
import { localComputerLink, type LinkedComputerIdentity } from "./computer-link-store"
import { desktopComputer } from "./desktop-computer"

const codeSchema = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict()
const approvalSchema = z.object({ approvalId: z.string().uuid() }).strict()

export function createComputerLink(options: {
  origin?: string
  fetcher?: (url: string, init: RequestInit) => Promise<Response>
  save?: (value: LinkedComputerIdentity) => Promise<void>
  disconnect?: () => Promise<void>
  now?: () => number
} = {}) {
  const origin = new URL(options.origin ?? process.env.NOVA_WEB_URL ?? "https://nova.supercodeai.tech")
  if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname))) throw new Error("Invalid Nova origin")
  const now = options.now ?? Date.now
  let pending: { code: string; approvalId: string; expiresAt: number } | null = null
  const post = async (body: unknown) => {
    const response = await (options.fetcher ?? fetch)(`${origin.origin}/api/desktop/nova/computer/link`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error("Computer connection request expired or was denied")
    const text = await response.text()
    if (text.length > 8192) throw new Error("Invalid connection response")
    return JSON.parse(text)
  }
  return {
    async preview(value: unknown) {
      const { code } = codeSchema.parse(value)
      const response = z.object({ account: z.string().min(1).max(320), expiresAt: z.string().datetime() }).parse(await post({ code }))
      const expiresAt = Math.min(Date.parse(response.expiresAt), now() + 5 * 60_000)
      if (expiresAt <= now()) throw new Error("Computer connection request expired")
      const approvalId = randomUUID()
      pending = { code, approvalId, expiresAt }
      return { approvalId, account: response.account, origin: origin.origin }
    },
    async approve(value: unknown) {
      const { approvalId } = approvalSchema.parse(value)
      const request = pending
      pending = null
      if (!request || request.approvalId !== approvalId || request.expiresAt <= now()) throw new Error("Computer connection approval expired")
      const key = generateKeyPairSync("ed25519")
      const identity = { publicId: randomUUID(), privateKey: key.privateKey.export({ type: "pkcs8", format: "pem" }).toString() }
      const privateKey = createPrivateKey(identity.privateKey)
      const publicKey = createPublicKey(privateKey).export({ type: "spki", format: "der" }).toString("base64url")
      const timestamp = now()
      const nonce = randomBytes(32).toString("base64url")
      const payload = { code: request.code, displayName: hostname().slice(0, 100) }
      const signature = sign(null, computerDeviceMessage("link", identity.publicId, publicKey, timestamp, nonce, payload), privateKey).toString("base64url")
      const result = z.object({ deviceId: z.string().min(1) }).parse(await post({ operation: "link", publicId: identity.publicId, publicKey, timestamp, nonce, payload, signature }))
      await (options.disconnect ?? (() => desktopComputer.disconnect()))()
      await (options.save ?? ((value) => localComputerLink.save(value)))(identity)
      return result
    },
  }
}

export const desktopComputerLink = createComputerLink()
