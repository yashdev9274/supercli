import { createPublicKey, verify } from "node:crypto"

export function computerDeviceMessage(operation: string, publicId: string, publicKey: string, timestamp: number, nonce: string, payload: unknown): Buffer {
  const normalize = (value: unknown): unknown => Array.isArray(value) ? value.map(normalize) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, normalize(item)])) : value
  return Buffer.from(JSON.stringify(normalize(["nova-computer-device-v1", operation, publicId, publicKey, timestamp, nonce, payload])))
}

export function verifyComputerDeviceProof(input: { operation: string; publicId: string; publicKey: string; timestamp: number; nonce: string; payload: unknown; signature: string }) {
  try {
    if (!Number.isSafeInteger(input.timestamp) || Math.abs(Date.now() - input.timestamp) > 60_000 || !/^[A-Za-z0-9_-]{43}$/.test(input.nonce)) return false
    const key = createPublicKey({ key: Buffer.from(input.publicKey, "base64url"), format: "der", type: "spki" })
    return key.asymmetricKeyType === "ed25519" && verify(null, computerDeviceMessage(input.operation, input.publicId, input.publicKey, input.timestamp, input.nonce, input.payload), key, Buffer.from(input.signature, "base64url"))
  } catch { return false }
}
