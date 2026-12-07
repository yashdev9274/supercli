import prisma from "@super/db"

import { configuredProviderVault } from "@/modules/nova/provider-credentials/vault"
import { automationError, getAutomation } from "./service"

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const MAX_SECRETS_PER_AUTOMATION = 50
const MAX_SECRET_VALUE = 4096

function secretBinding(automationId: string, name: string): string {
  return `nova-automation-secret:${automationId}:${name}`
}

export async function listAutomationSecrets(userId: string, id: string) {
  const { member } = await getAutomation(userId, id, true)
  const rows = await prisma.novaAutomationSecret.findMany({
    where: { automationId: id, automation: { organizationId: member.organizationId } },
    select: { name: true, createdAt: true, updatedAt: true },
    orderBy: { name: "asc" },
  })
  return { secrets: rows.map((row) => ({ name: row.name, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() })) }
}

export async function putAutomationSecret(userId: string, id: string, rawName: unknown, rawValue: unknown) {
  const name = typeof rawName === "string" ? rawName.trim() : ""
  const value = typeof rawValue === "string" ? rawValue : ""
  if (!SECRET_NAME.test(name)) throw automationError("Secret names must be environment-variable style (letters, digits, underscores)", 400)
  if (!value || value.length > MAX_SECRET_VALUE) throw automationError(`Secret value must be 1-${MAX_SECRET_VALUE} characters`, 400)
  await getAutomation(userId, id, true)
  const existing = await prisma.novaAutomationSecret.count({ where: { automationId: id } })
  const found = await prisma.novaAutomationSecret.findUnique({ where: { automationId_name: { automationId: id, name } }, select: { id: true } })
  if (!found && existing >= MAX_SECRETS_PER_AUTOMATION) throw automationError(`Automations support at most ${MAX_SECRETS_PER_AUTOMATION} secrets`, 400)
  const vault = configuredProviderVault()
  const sealedValue = vault.seal(value, secretBinding(id, name))
  await prisma.novaAutomationSecret.upsert({
    where: { automationId_name: { automationId: id, name } },
    create: { automationId: id, name, sealedValue },
    update: { sealedValue },
  })
  return { name }
}

export async function deleteAutomationSecret(userId: string, id: string, rawName: unknown) {
  const name = typeof rawName === "string" ? rawName.trim() : ""
  if (!SECRET_NAME.test(name)) throw automationError("Invalid secret name", 400)
  const { member } = await getAutomation(userId, id, true)
  await prisma.novaAutomationSecret.deleteMany({ where: { automationId: id, name, automation: { organizationId: member.organizationId } } })
  return { deleted: true }
}
