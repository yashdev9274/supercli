import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"

import { ConnectorSetup } from "./connections"
import type { ConnectorStatus } from "../types"

const connector: ConnectorStatus = {
  provider: "linear",
  botInstallation: null,
  delegatedConnection: null,
  composio: { configured: false, connected: false, accountName: null, connectedAccountId: null },
  ready: false,
  statusMessage: "Install Nova in Linear to enable conversations.",
  authorizeUrl: null,
  testConversationUrl: null,
}

function render(status: ConnectorStatus = connector, busySlug: string | null = null) {
  return renderToStaticMarkup(<ConnectorSetup connector={status} busySlug={busySlug} onInstall={() => {}} onConnect={() => {}} />)
}

test("setup keeps both actions visible when the server reports missing configuration", () => {
  const html = render()
  expect(html).toContain(">Install bot</button>")
  expect(html).toContain(">Connect</button>")
  expect(html).not.toContain("Unavailable")
  expect(html).not.toContain("Not configured")
  expect(html).not.toContain("/api/integrations/")
})

test("pending setup disables duplicate actions and shows progress", () => {
  const html = render(connector, "bot:linear")
  expect(html).toContain("Opening…")
  expect(html.match(/disabled=""/g)).toHaveLength(2)
})

test("installed and connected states replace actions only after server confirmation", () => {
  const html = render({ ...connector, ready: true, composio: {
    configured: true, connected: true, connectedAccountId: "account", accountName: "Workspace",
  } })
  expect(html).toContain("Installed")
  expect(html).toContain("Connected as Workspace")
  expect(html).not.toContain("<button")
})
