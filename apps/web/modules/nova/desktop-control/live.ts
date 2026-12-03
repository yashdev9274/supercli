import { randomUUID } from "node:crypto"
import prisma from "@super/db"
import { computerCallSchema } from "@super/nova/computer-use"
import { COMPUTER_ONLINE_MS, requireConnectedComputer } from "./connected-computers"

export const COMPUTER_CAPABILITY = "nova-computer:call"
export async function requestComputerCall(userId: string, deviceId: string, runId: string, name: string, args: Record<string, unknown>, signal?: AbortSignal) {
  const computer = await requireConnectedComputer(userId, deviceId)
  const input = computerCallSchema.parse({ tool: name.replace(/^computer_/, ""), args })
  const row = await prisma.toolInvocation.create({ data: { runId, idempotencyKey: `computer:${randomUUID()}`, toolName: name, capability: COMPUTER_CAPABILITY, riskClass: input.tool === "run_steps" ? "write" : "read", normalizedArgsHash: "live-computer-v1", arguments: JSON.parse(JSON.stringify({ deviceId, call: input })), status: "pending", startedAt: new Date() } })
  try {
    const deadline = Date.now() + 90_000
    let nextConnectionCheck = Date.now() + 2000
    while (Date.now() < deadline) {
      signal?.throwIfAborted()
      const receipt = await prisma.toolInvocation.findUniqueOrThrow({ where: { id: row.id }, select: { status: true, result: true } })
      if (receipt.status === "completed") return receipt.result as Record<string, unknown>
      if (Date.now() >= nextConnectionCheck) {
        const connected = await prisma.desktopDevice.findFirst({ where: { id: deviceId, userId, organizationId: computer.organizationId, status: "cua-enabled", revokedAt: null, lastSeenAt: { gt: new Date(Date.now() - COMPUTER_ONLINE_MS) } }, select: { id: true } })
        if (!connected) return { successful: false, error: "The selected Nova desktop disconnected or computer use was stopped. An in-flight action may be partial; inspect its state before retrying." }
        nextConnectionCheck = Date.now() + 2000
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error("Computer did not respond. The action will not be replayed automatically.")
  } finally { await prisma.toolInvocation.updateMany({ where: { id: row.id, status: { in: ["pending", "executing"] } }, data: { status: "failed", completedAt: new Date() } }) }
}
