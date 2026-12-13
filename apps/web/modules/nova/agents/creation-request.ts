import { createHash } from "node:crypto"
import type { Prisma } from "@super/db"
import { creationRequestId } from "./creation-request-contract"
export function creationFingerprint(value: unknown): string {
  const canonical = (item: unknown): unknown => Array.isArray(item) ? item.map(canonical) : item && typeof item === "object" ? Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, canonical(value)])) : item
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex")
}
function conflict(message: string, statusCode: number): Error { return Object.assign(new Error(message), { statusCode }) }
export async function creationRequest(tx: Prisma.TransactionClient, input: { userId: string; operation: "agent" | "session"; requestId?: string; payload: unknown }) {
  if (!input.requestId) return { resourceId: null, complete: async (_resourceId: string) => {} }
  const requestId = creationRequestId.parse(input.requestId)
  const key = { ownerUserId: input.userId, operation: input.operation, requestId }
  const fingerprint = creationFingerprint(input.payload)
  // Serialize identical requests before checking/creating either resource. A
  // receipt commits in the same transaction as its resource and initial rows.
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${JSON.stringify(key)}, 0))`
  const receipt = await tx.novaCreationRequest.findUnique({ where: { ownerUserId_operation_requestId: key } })
  if (receipt && receipt.fingerprint !== fingerprint) throw conflict("This creation request was already used with different input. Start a new request.", 409)
  return {
    resourceId: receipt?.resourceId ?? null,
    complete: async (resourceId: string) => { await tx.novaCreationRequest.create({ data: { ...key, fingerprint, resourceId } }) },
  }
}
export function deletedCreation(): Error { return conflict("The resource from this creation request was deleted. Start a new request.", 410) }
