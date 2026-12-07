import { getDesktopReviewUser } from "@/lib/desktop-auth"
import { listAgents, getAgent, createAgent, updateAgent } from "@/modules/nova/agents/service"
import { automationMembership, listAutomations, getAutomation, saveAutomation, setAutomationStatus, editAutomationText } from "@/modules/nova/automations/service"
import { requestAutomationTest } from "@/modules/nova/automations/runner"
import { listConnectorStatuses } from "@/modules/nova/connectors/service"
import { createDesktopFeatureHandlers } from "@/modules/nova/desktop-features"
import { getBillingInfo } from "@/modules/nova/settings/billing-service"
import { getSettingsActivity, getSettingsUsage } from "@/modules/nova/settings/service"
import { listDesktopReviews } from "@/modules/reviews/desktop-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const { GET, POST, PATCH } = createDesktopFeatureHandlers({
  getUser: getDesktopReviewUser,
  createAgent,
  async loadAgent(userId, id) {
    const agent = await getAgent(userId, id)
    return { id: agent.id, title: agent.name, description: agent.description, instructions: agent.instructions, status: agent.status, detail: agent.model, canManage: true }
  },
  async editAgent(userId, { id, ...input }) { return updateAgent(userId, id, input) },
  editAutomation: editAutomationText,
  async triggerAutomation(userId, input) { return requestAutomationTest(userId, input.id, input.text, input.deliveryId) },
  async loadAutomation(userId, id) {
    const { row, dto } = await getAutomation(userId, id, true)
    return { id: dto.id, title: dto.name, description: "", instructions: dto.instructions, version: row.version, status: dto.status, canManage: true, schedules: dto.triggers.flatMap((trigger, index) => trigger.type === "schedule" ? [{ index, frequency: trigger.frequency, day: trigger.day, hour: trigger.hour, minute: trigger.minute, timezone: trigger.timezone }] : []) }
  },
  async createWeekly(userId, input) {
    const member = await automationMembership(userId)
    const { day, hour, minute, timezone, frequency, ...task } = input
    return saveAutomation(userId, { ...task, provider: "supercode", model: "deepseek-v4-flash", status: "paused", runAsMembershipId: member.id, maxRunsPerDay: 1, cooldownMinutes: 60, triggers: [{ type: "schedule", frequency, day, hour, minute, timezone }] })
  },
  async change(userId, feature, input) {
    if (feature === "agents") return updateAgent(userId, input.id, { status: "archived" })
    if (input.status === "archived") throw new Error("Invalid automation status")
    return setAutomationStatus(userId, input.id, input.status)
  },
  async load(feature, user) {
    switch (feature) {
      case "agents": return (await listAgents(user.id)).map((agent) => ({ id: agent.id, title: agent.name, description: agent.description, status: agent.status, detail: agent.model, canManage: true }))
      case "automations": return (await listAutomations(user.id)).map((automation) => ({ id: automation.id, title: automation.name, description: automation.instructions, status: automation.status, detail: `${automation.triggers.map((trigger) => trigger.type).join(", ")} · ${automation.runAsName}`, canManage: automation.canManage }))
      case "connections": return (await listConnectorStatuses(user.id, "desktop")).map((connection) => ({ id: connection.provider, title: connection.provider, description: connection.statusMessage ?? "", status: connection.ready ? "connected" : "needs-attention" }))
      case "pulls": return (await listDesktopReviews(user.id)).slice(0, 1000).map((review) => ({ id: String(review.id), title: String(review.prTitle), description: String(review.summary ?? ""), status: String(review.status), detail: `#${review.prNumber}` }))
      case "activity": {
        const activity = await getSettingsActivity(user.id)
        return activity.recent.map((session) => ({ id: session.id, title: session.objective, description: `${session.runCount} runs`, status: session.status, detail: session.updatedAt }))
      }
      case "usage": {
        const usage = await getSettingsUsage({ userId: user.id, email: user.email })
        return [{ id: "balance", title: "Credit balance", description: usage.balanceCredits === null ? "Unavailable" : `${usage.balanceCredits} credits`, status: usage.source, detail: usage.periodLabel }, ...usage.categories.map((category) => ({ id: category.kind, title: category.label, description: `${category.spentCredits} spent · ${category.reservedCredits} reserved`, status: `${category.requests} requests` }))]
      }
      case "billing": {
        const billing = await getBillingInfo({ userId: user.id, email: user.email })
        return [{ id: "plan", title: billing.planName ?? "Plan unavailable", description: billing.planDisplayPrice ?? "No pricing available", status: billing.source, detail: billing.renewsAt ? `Renews ${billing.renewsAt}` : "" }]
      }
    }
  },
})
