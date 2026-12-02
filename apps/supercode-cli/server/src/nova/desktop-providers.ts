import { desktopProviderCatalogSchema, desktopProviderIdSchema, type DesktopProviderCatalog } from "@super/nova/desktop-providers"

import { desktopApi, type DesktopApiOptions } from "./desktop-api"

export function createDesktopProviders(options: DesktopApiOptions = {}) {
  return {
    async read(value: unknown = "supercode"): Promise<DesktopProviderCatalog> {
      const provider = desktopProviderIdSchema.parse(value ?? "supercode")
      try {
        const response = await desktopApi(`/providers?provider=${encodeURIComponent(provider)}`, options)
        if (response.status === 401) {
          await response.body?.cancel()
          return { state: "sign-in-required", providers: [], provider: null, models: [] }
        }
        if (!response.ok) {
          await response.body?.cancel()
          throw new Error("Catalog unavailable")
        }
        const text = await response.text()
        if (Buffer.byteLength(text) > 500_000) throw new Error("Catalog exceeds limits")
        const result = desktopProviderCatalogSchema.parse(JSON.parse(text))
        if (result.state === "ready" && (result.provider !== provider || !result.providers.some((entry) => entry.id === provider))) throw new Error("Invalid selected provider")
        return result
      } catch {
        return { state: "unavailable", providers: [], provider: null, models: [], message: "Provider catalog unavailable. Check your connection and Nova Web Settings → Models." }
      }
    },
  }
}

export const desktopProviders = createDesktopProviders()
