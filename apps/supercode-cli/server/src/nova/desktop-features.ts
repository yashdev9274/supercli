import { desktopAgentEditSchema, desktopAgentInputSchema, desktopAutomationEditSchema, desktopAutomationTriggerSchema, desktopFeatureChangeSchema, desktopFeatureResultSchema, desktopFeatureSchema, desktopWeeklyAutomationSchema, type DesktopFeatureResult } from "@super/nova/desktop-features"

import { desktopApi, type DesktopApiOptions } from "./desktop-api"
import { z } from "zod"

export function createDesktopFeatures(options: DesktopApiOptions = {}) {
  return {
    async triggerAutomation(value: unknown) {
      const input = desktopAutomationTriggerSchema.parse(value)
      try {
        const response = await desktopApi("/features/automations?action=trigger", options, input)
        await response.body?.cancel()
        if (response.status !== 202) throw new Error("Manual run not accepted")
        return true
      } catch { throw new Error("Manual run could not be confirmed. Refresh before retrying; do not submit a second run.") }
    },
    async readAutomation(value: unknown) {
      const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).parse(value)
      const response = await desktopApi(`/features/automations?automationId=${encodeURIComponent(id)}`, options)
      if (!response.ok) throw new Error("Could not load automation for editing")
      const text = await response.text()
      if (Buffer.byteLength(text) > 150_000) throw new Error("Automation response exceeds limits")
      const result = desktopFeatureResultSchema.parse(JSON.parse(text))
      const item = result.items[0]
      if (result.state !== "ready" || result.items.length !== 1 || !item || item.id !== id || item.instructions === undefined || item.version === undefined || !item.canManage) throw new Error("Automation unavailable")
      return item
    },
    async editAutomation(value: unknown) {
      const input = desktopAutomationEditSchema.parse(value)
      const response = await desktopApi("/features/automations", options, input, "PATCH")
      await response.body?.cancel()
      if (!response.ok) throw new Error("Automation update could not be confirmed. Refresh before retrying.")
      return true
    },
    async readAgent(value: unknown) {
      const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).parse(value)
      const response = await desktopApi(`/features/agents?agentId=${encodeURIComponent(id)}`, options)
      if (!response.ok) throw new Error("Could not load agent for editing")
      const text = await response.text()
      if (Buffer.byteLength(text) > 150_000) throw new Error("Agent response exceeds limits")
      const result = desktopFeatureResultSchema.parse(JSON.parse(text))
      const agent = result.items[0]
      if (result.state !== "ready" || result.items.length !== 1 || !agent || agent.id !== id || agent.instructions === undefined || !agent.canManage) throw new Error("Agent unavailable")
      return agent
    },
    async editAgent(value: unknown) {
      const input = desktopAgentEditSchema.parse(value)
      const response = await desktopApi("/features/agents", options, input, "PATCH")
      await response.body?.cancel()
      if (!response.ok) throw new Error("Agent update could not be confirmed. Refresh before retrying.")
      return true
    },
    async createWeekly(value: unknown) {
      const input = desktopWeeklyAutomationSchema.parse(value)
      const response = await desktopApi("/features/automations", options, input)
      await response.body?.cancel()
      if (response.status !== 201) throw new Error("Automation creation could not be confirmed. Refresh before retrying.")
      return true
    },
    async change(name: string, value: unknown) {
      const feature = desktopFeatureSchema.parse(name)
      if (feature !== "agents" && feature !== "automations") throw new Error("Unsupported operation")
      const input = desktopFeatureChangeSchema.parse(value)
      const response = await desktopApi(`/features/${feature}`, options, input, "PATCH")
      await response.body?.cancel()
      if (!response.ok) throw new Error("Change could not be confirmed. Refresh before retrying.")
      return true
    },
    async read(value: unknown): Promise<DesktopFeatureResult> {
      const feature = desktopFeatureSchema.parse(value)
      try {
        const response = await desktopApi(`/features/${feature}`, options)
        if (response.status === 401) return { state: "sign-in-required", items: [] }
        if (!response.ok) throw new Error("Feature unavailable")
        const text = await response.text()
        if (Buffer.byteLength(text) > 1_000_000) throw new Error("Feature response exceeds limits")
        return desktopFeatureResultSchema.parse(JSON.parse(text))
      } catch { return { state: "unavailable", items: [], message: "This feature could not be loaded. Check that the hosted desktop routes are deployed." } }
    },
    async createAgent(value: unknown) {
      const input = desktopAgentInputSchema.parse(value)
      const response = await desktopApi("/features/agents", options, input)
      await response.body?.cancel()
      if (response.status !== 201) throw new Error("Agent creation could not be confirmed. Refresh before retrying.")
      return true
    },
  }
}

export const desktopFeatures = createDesktopFeatures()
