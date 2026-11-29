import { desktopAgentEditSchema, desktopAgentInputSchema, desktopAutomationEditSchema, desktopAutomationTriggerSchema, desktopFeatureChangeSchema, desktopFeatureResultSchema, desktopFeatureSchema, desktopWeeklyAutomationSchema, type DesktopFeature, type DesktopFeatureResult } from "@super/nova/desktop-features"

type User = { id: string; email: string }
type Context = { params: Promise<{ feature: string }> }

export function createDesktopFeatureHandlers(dependencies: {
  getUser: (authorization: string | null) => Promise<User | null>
  load: (feature: DesktopFeature, user: User) => Promise<Array<Omit<DesktopFeatureResult["items"][number], "canManage"> & { canManage?: boolean }>>
  loadAgent?: (userId: string, id: string) => Promise<DesktopFeatureResult["items"][number]>
  loadAutomation?: (userId: string, id: string) => Promise<DesktopFeatureResult["items"][number]>
  createAgent: (userId: string, input: unknown) => Promise<unknown>
  createWeekly?: (userId: string, input: ReturnType<typeof desktopWeeklyAutomationSchema.parse>) => Promise<unknown>
  change?: (userId: string, feature: "agents" | "automations", input: ReturnType<typeof desktopFeatureChangeSchema.parse>) => Promise<unknown>
  editAgent?: (userId: string, input: ReturnType<typeof desktopAgentEditSchema.parse>) => Promise<unknown>
  editAutomation?: (userId: string, input: ReturnType<typeof desktopAutomationEditSchema.parse>) => Promise<unknown>
  triggerAutomation?: (userId: string, input: ReturnType<typeof desktopAutomationTriggerSchema.parse>) => Promise<unknown>
}) {
  return {
    async GET(request: Request, context: Context) {
      try {
        const user = await dependencies.getUser(request.headers.get("authorization"))
        if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 })
        const feature = desktopFeatureSchema.safeParse((await context.params).feature)
        if (!feature.success) return Response.json({ error: "Unknown feature" }, { status: 404 })
        const agentId = new URL(request.url).searchParams.get("agentId")
        const automationId = new URL(request.url).searchParams.get("automationId")
        if (agentId !== null && (feature.data !== "agents" || !/^[A-Za-z0-9_-]{1,128}$/.test(agentId) || !dependencies.loadAgent)) return Response.json({ error: "Invalid agent" }, { status: 400 })
        if (automationId !== null && (agentId !== null || feature.data !== "automations" || !/^[A-Za-z0-9_-]{1,128}$/.test(automationId) || !dependencies.loadAutomation)) return Response.json({ error: "Invalid automation" }, { status: 400 })
        const items = agentId !== null && dependencies.loadAgent ? [await dependencies.loadAgent(user.id, agentId)] : automationId !== null && dependencies.loadAutomation ? [await dependencies.loadAutomation(user.id, automationId)] : await dependencies.load(feature.data, user)
        const result = desktopFeatureResultSchema.parse({ state: "ready", items })
        return Response.json(result, { headers: { "Cache-Control": "no-store" } })
      } catch { return Response.json({ error: "Feature unavailable" }, { status: 503 }) }
    },
    async POST(request: Request, context: Context) {
      try {
        const user = await dependencies.getUser(request.headers.get("authorization"))
        if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 })
        const feature = (await context.params).feature
        if (feature !== "agents" && feature !== "automations") return Response.json({ error: "Unsupported operation" }, { status: 404 })
        let value: unknown
        try { value = await request.json() } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }) }
        if (feature === "automations" && new URL(request.url).searchParams.get("action") === "trigger") {
          const input = desktopAutomationTriggerSchema.safeParse(value)
          if (!input.success) return Response.json({ error: "Invalid manual run" }, { status: 400 })
          if (!dependencies.triggerAutomation) return Response.json({ error: "Unsupported operation" }, { status: 404 })
          await dependencies.triggerAutomation(user.id, input.data)
          return Response.json({ accepted: true }, { status: 202, headers: { "Cache-Control": "no-store" } })
        }
        if (feature === "automations" && dependencies.createWeekly) {
          const input = desktopWeeklyAutomationSchema.safeParse(value)
          if (!input.success) return Response.json({ error: "Invalid schedule" }, { status: 400 })
          await dependencies.createWeekly(user.id, input.data)
          return Response.json({ created: true }, { status: 201 })
        }
        if (feature === "automations") return Response.json({ error: "Unsupported operation" }, { status: 404 })
        const input = desktopAgentInputSchema.safeParse(value)
        if (!input.success) return Response.json({ error: "Invalid agent" }, { status: 400 })
        await dependencies.createAgent(user.id, input.data)
        return Response.json({ created: true }, { status: 201 })
      } catch { return Response.json({ error: "Operation could not be confirmed. Refresh before retrying." }, { status: 503 }) }
    },
    async PATCH(request: Request, context: Context) {
      try {
        const user = await dependencies.getUser(request.headers.get("authorization"))
        if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 })
        const feature = (await context.params).feature
        if (feature !== "agents" && feature !== "automations") return Response.json({ error: "Unknown operation" }, { status: 404 })
        let body: unknown
        try { body = await request.json() } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }) }
        const edit = desktopAgentEditSchema.safeParse(body)
        if (feature === "agents" && edit.success && dependencies.editAgent) {
          await dependencies.editAgent(user.id, edit.data)
          return Response.json({ changed: true }, { headers: { "Cache-Control": "no-store" } })
        }
        const automationEdit = desktopAutomationEditSchema.safeParse(body)
        if (feature === "automations" && automationEdit.success && dependencies.editAutomation) {
          await dependencies.editAutomation(user.id, automationEdit.data)
          return Response.json({ changed: true }, { headers: { "Cache-Control": "no-store" } })
        }
        const input = desktopFeatureChangeSchema.safeParse(body)
        if (!input.success || (feature === "agents" ? input.data.status !== "archived" : input.data.status === "archived")) return Response.json({ error: "Invalid status change" }, { status: 400 })
        if (!dependencies.change) return Response.json({ error: "Unknown operation" }, { status: 404 })
        await dependencies.change(user.id, feature, input.data)
        return Response.json({ changed: true }, { headers: { "Cache-Control": "no-store" } })
      } catch { return Response.json({ error: "Change could not be confirmed. Refresh before retrying." }, { status: 409 }) }
    },
  }
}
