import prisma from "@super/db"

import { createCodexRuntime } from "./codex/runtime"
import { codexContextForUser } from "./codex/server"
import { managedTransportPair } from "./harness/managed"
import { createDesktopProviderService, DesktopProviderError } from "./desktop-providers"
import { fetchProviderCatalog } from "./provider-credentials/catalog"
import { createProviderTransport } from "./provider-credentials/runtime"
import { isProviderCredentialProvider, readProviderConfigForUser } from "./provider-credentials/server"
import { CLOUD_MODELS, DEFAULT_NOVA_MODEL } from "../nova-web/models"
import { PROVIDER_INTEGRATION_BY_ID } from "../nova-web/provider-integrations"

export const desktopProviderService = createDesktopProviderService({
  cloudModels: CLOUD_MODELS.map(({ id, label }) => ({ id, label, efforts: ["low", "medium", "high"], defaultEffort: "low" })),
  defaultModel: DEFAULT_NOVA_MODEL,
  async providers(userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { organizationId: true } })
    if (!user?.organizationId) throw new DesktopProviderError("Set up your Nova organization first", 403)
    const membership = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId: user.organizationId, userId } }, select: { id: true, status: true } })
    if (membership?.status !== "active") throw new DesktopProviderError("Active organization membership required", 403)
    const [credentials, codex] = await Promise.all([
      prisma.novaProviderCredential.findMany({ where: { membershipId: membership.id, status: "connected", enabled: true }, select: { provider: true } }),
      prisma.novaCodexConnection.findUnique({ where: { membershipId: membership.id }, select: { state: true } }),
    ])
    return [
      { id: "supercode", label: "Supercode Cloud" },
      ...(codex?.state === "connected" ? [{ id: "codex", label: "Codex" }] : []),
      ...credentials.filter(({ provider }) => isProviderCredentialProvider(provider)).map(({ provider }) => ({ id: provider, label: PROVIDER_INTEGRATION_BY_ID[provider]?.label ?? provider })),
    ]
  },
  async readSaved(userId, provider) { return (await readProviderConfigForUser(userId, provider)).config },
  savedCatalog(provider, config, signal) {
    if (!isProviderCredentialProvider(provider)) throw new DesktopProviderError("Unsupported provider")
    return fetchProviderCatalog(provider, config, signal)
  },
  savedTransport(provider, config) {
    if (!isProviderCredentialProvider(provider)) throw new DesktopProviderError("Unsupported provider")
    return createProviderTransport(provider, config)
  },
  async codex(userId) {
    return createCodexRuntime(await codexContextForUser(userId, `desktop:${userId}`))
  },
})

export const prepareDesktopProvider = async (userId: string, value: unknown, signal: AbortSignal) => {
  const prepared = await desktopProviderService.prepare(userId, value, signal)
  if (prepared.provider === "supercode" && !prepared.chatTransport) {
    return { ...prepared, ...managedTransportPair(userId) }
  }
  return prepared
}
