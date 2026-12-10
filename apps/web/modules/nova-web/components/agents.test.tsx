import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"

import { AgentCard } from "./agents"
import type { NovaAgent } from "../types"

const agent: NovaAgent = {
  id: "agent", ownerUserId: "user", name: "Reviewer", description: "Reviews evidence", instructions: "Cite sources", provider: "supercode", model: "deepseek-v4-flash", effort: "high", avatarType: "clover", avatarColor: "#3b93ed", status: "active", createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z", archivedAt: null,
}

test("active agent cards display verified status rather than assuming readiness", () => {
  const html = renderToStaticMarkup(<AgentCard agent={agent} readiness={{ label: "Connect model", detail: "Reconnect in Models settings", available: false }} onOpen={() => {}} />)
  expect(html).toContain("Connect model")
  expect(html).toContain("Reconnect in Models settings")
  expect(html).not.toContain(">Ready<")
})
