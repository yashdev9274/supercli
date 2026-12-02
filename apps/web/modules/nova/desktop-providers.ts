import { desktopProviderCatalogSchema, desktopProviderIdSchema, desktopProviderSelectionSchema, type DesktopProviderModel } from "@super/nova/desktop-providers"
import type { StoredProviderConfig } from "@super/provider-runtime/config"

import type { ChatTransport } from "./harness/agent"

export class DesktopProviderError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message) }
}

type Dependencies = {
  providers: (userId: string) => Promise<Array<{ id: string; label: string }>>
  cloudModels: DesktopProviderModel[]
  defaultModel: string
  readSaved: (userId: string, provider: string) => Promise<StoredProviderConfig | null>
  savedCatalog: (provider: string, config: StoredProviderConfig, signal: AbortSignal) => Promise<Array<{ id: string; label: string }>>
  savedTransport: (provider: string, config: StoredProviderConfig) => ChatTransport
  codex: (userId: string) => Promise<{
    catalog: (signal: AbortSignal) => Promise<DesktopProviderModel[]>
    prepare: (model: string, effort: string | undefined, signal: AbortSignal) => Promise<ChatTransport>
  }>
}

export function createDesktopProviderService(dependencies: Dependencies) {
  async function load(userId: string, provider: string, signal: AbortSignal) {
    desktopProviderIdSchema.parse(provider)
    const providers = await dependencies.providers(userId)
    if (!providers.some((entry) => entry.id === provider)) throw new DesktopProviderError("Connect and enable this provider in Nova Web Settings → Models first", 409)
    if (provider === "supercode") return { providers, models: dependencies.cloudModels, config: null, runtime: null }
    if (provider === "codex") {
      const runtime = await dependencies.codex(userId)
      return { providers, models: await runtime.catalog(signal), config: null, runtime }
    }
    const config = await dependencies.readSaved(userId, provider)
    if (!config) throw new DesktopProviderError("Reconnect and enable this provider in Nova Web Settings → Models", 409)
    const catalog = config.models?.length ? config.models : await dependencies.savedCatalog(provider, config, signal)
    return { providers, models: catalog.map(({ id, label }) => ({ id, label, efforts: [], defaultEffort: null })), config, runtime: null }
  }
  return {
    async catalog(userId: string, provider = "supercode", signal: AbortSignal) {
      const result = await load(userId, provider, signal)
      return desktopProviderCatalogSchema.parse({ state: "ready", providers: result.providers.map(({ id, label }) => ({ id, label })), provider, models: result.models.map(({ id, label, efforts, defaultEffort }) => ({ id, label, efforts, defaultEffort })) })
    },
    async prepare(userId: string, value: unknown, signal: AbortSignal): Promise<{ provider: string; model: string; effort?: string; chatTransport?: ChatTransport; childTransport?: (signal?: AbortSignal) => Promise<ChatTransport> }> {
      const input = desktopProviderSelectionSchema.parse(value)
      const { provider } = input
      const result = await load(userId, provider, signal)
      const model = input.model ?? (provider === "supercode" ? dependencies.defaultModel : undefined)
      const entry = result.models.find((item) => item.id === model)
      if (!entry) throw new DesktopProviderError("Select an available model for this provider")
      if (input.effort && !entry.efforts.includes(input.effort)) throw new DesktopProviderError("Select an available reasoning effort for this model")
      const effort = input.effort ?? entry.defaultEffort ?? undefined
      if (provider === "supercode") return { provider, model: entry.id, effort }
      if (result.runtime) {
        const runtime = result.runtime
        return { provider, model: entry.id, effort, chatTransport: await runtime.prepare(entry.id, effort, signal), childTransport: (childSignal) => runtime.prepare(entry.id, effort, childSignal ?? signal) }
      }
      const config = result.config!
      return { provider, model: entry.id, effort, chatTransport: dependencies.savedTransport(provider, config), childTransport: async () => dependencies.savedTransport(provider, config) }
    },
  }
}

export function createDesktopProvidersHandler(dependencies: {
  getUser: (authorization: string | null) => Promise<{ id: string } | null>
  catalog: (userId: string, provider: string, signal: AbortSignal) => Promise<unknown>
}) {
  return async function GET(request: Request) {
    const headers = { "Cache-Control": "no-store" }
    try {
      const authorization = request.headers.get("authorization")
      const user = authorization?.startsWith("Bearer ") ? await dependencies.getUser(authorization) : null
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401, headers })
      const provider = desktopProviderIdSchema.safeParse(new URL(request.url).searchParams.get("provider") ?? "supercode")
      if (!provider.success) return Response.json({ error: "Invalid provider" }, { status: 400, headers })
      const result = await dependencies.catalog(user.id, provider.data, request.signal)
      return Response.json(desktopProviderCatalogSchema.parse(result), { headers })
    } catch (error) {
      return Response.json({ error: error instanceof DesktopProviderError ? error.message : "Provider catalog unavailable. Check Nova Web Settings → Models." }, { status: error instanceof DesktopProviderError ? error.statusCode : 502, headers })
    }
  }
}
