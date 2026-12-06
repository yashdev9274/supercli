import { Composio } from "@composio/core"

// Broad read classification so GitHub/Linear list+get tools aren't marked write-only.
const READ_ONLY_TOOL_PATTERN =
  /(^|_)(CHECK|DESCRIBE|DOWNLOAD|FETCH|FIND|GET|LIST|LOOKUP|QUERY|READ|RETRIEVE|SEARCH|VIEW|SHOW|COUNT|STATS|STATUS|COMPARE|DIFF|TREE|BLOB|CONTENTS|COMMITS?|FILES?|BRANCHES|REPOS?|ISSUES?|PULLS?|REVIEWS?|COMMENTS?|WORKFLOWS?|RUNS?|ARTIFACTS?|MEMBERS?|ORGS?|USERS?|ME|META|INFO|ACTIVITY|TIMELINE|MERGED)(_|$)/i
const WRITE_TOOL_PATTERN =
  /(^|_)(CREATE|UPDATE|DELETE|REMOVE|ADD|SET|SEND|POST|PUT|PATCH|PUSH|MERGE|CLOSE|REOPEN|ASSIGN|UPLOAD|WRITE|EDIT|INSERT|DESTROY|REVOKE|CANCEL|TRIGGER|DISPATCH|FORK|STAR|ENABLE|DISABLE|INSTALL|PUBLISH|DEPLOY|RELEASE|TRANSFER|COMMENT|REPLY|REPLACE)(_|$)/i

export class ServerComposioService {
  constructor(private client?: Composio) {}

  // listTools fans out to connectedAccounts + up to 1000 tool schemas per
  // toolkit on every Nova turn. The catalog only changes on connect/disconnect,
  // so cache it briefly per user and invalidate on those mutations.
  private toolsCache = new Map<string, { at: number; tools: Awaited<ReturnType<ServerComposioService["listToolsUncached"]>> }>()
  private static readonly TOOLS_TTL_MS = 60_000

  private get composio(): Composio {
    if (this.client) return this.client
    const apiKey = process.env.COMPOSIO_API_KEY?.trim()
    if (!apiKey) {
      throw Object.assign(new Error("COMPOSIO_API_KEY is not configured on the CLI server"), {
        statusCode: 503,
      })
    }
    this.client = new Composio({ apiKey })
    return this.client
  }

  private async activeAccounts(userId: string) {
    const accounts = [] as Awaited<ReturnType<Composio["connectedAccounts"]["list"]>>["items"]
    let cursor: string | undefined
    do {
      const page = await this.composio.connectedAccounts.list({
        userIds: [userId],
        statuses: ["ACTIVE"],
        accountType: "PRIVATE",
        cursor,
        limit: 100,
      })
      accounts.push(...page.items.filter((account) => account.status === "ACTIVE" && !account.isDisabled))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return accounts
  }

  private async authConfigs(toolkit?: string) {
    const configs = [] as Awaited<ReturnType<Composio["authConfigs"]["list"]>>["items"]
    let cursor: string | undefined
    do {
      const page = await this.composio.authConfigs.list({ toolkit, showDisabled: false, cursor, limit: 100 })
      configs.push(...page.items.filter((config) => config.status === "ENABLED"))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return configs
  }

  async listApps(userId: string) {
    const [toolkits, configs, accounts] = await Promise.all([
      this.composio.toolkits.get(),
      this.authConfigs(),
      this.activeAccounts(userId),
    ])
    const configured = new Set(configs.map((config) => config.toolkit.slug))
    const connected = new Map(accounts.map((account) => [account.toolkit.slug, account.id]))
    return toolkits
      .filter((toolkit) => configured.has(toolkit.slug) || connected.has(toolkit.slug))
      .map((toolkit) => ({
        slug: toolkit.slug,
        name: toolkit.name,
        description: toolkit.meta?.description ?? "",
        logo: toolkit.meta?.logo ?? null,
        categories: toolkit.meta?.categories ?? [],
        connected: connected.has(toolkit.slug),
        connectedAccountId: connected.get(toolkit.slug) ?? null,
      }))
      .sort((a, b) => a.connected === b.connected
        ? a.name.localeCompare(b.name)
        : a.connected ? -1 : 1)
  }

  async connect(userId: string, slug: string, callbackUrl: string) {
    const accounts = await this.activeAccounts(userId)
    const existing = accounts.find((account) => account.toolkit.slug === slug)
    if (existing) return { connectedAccountId: existing.id, redirectUrl: null }

    const configs = await this.authConfigs(slug)
    const envId = process.env[`COMPOSIO_${slug.toUpperCase()}_AUTH_CONFIG_ID`]?.trim()
    const config = configs.find((candidate) => candidate.id === envId)
      ?? configs.find((candidate) => candidate.toolkit.slug === slug)
    const configId = config?.id ?? (await this.composio.authConfigs.create(slug, {
      type: "use_composio_managed_auth",
      name: `Supercode ${slug}`,
    })).id
    const connection = await this.composio.connectedAccounts.link(userId, configId, { callbackUrl })
    if (!connection.redirectUrl) throw new Error("Composio did not return an authorization URL")
    this.invalidateTools(userId)
    return { connectedAccountId: connection.id, redirectUrl: connection.redirectUrl }
  }

  async verifyConnection(userId: string, slug: string, connectedAccountId: string) {
    const accounts = await this.activeAccounts(userId)
    const valid = accounts.some((account) => account.id === connectedAccountId && account.toolkit.slug === slug)
    if (valid) this.invalidateTools(userId)
    return valid
  }

  async disconnect(userId: string, connectedAccountId: string) {
    const accounts = await this.activeAccounts(userId)
    if (!accounts.some((account) => account.id === connectedAccountId)) {
      throw Object.assign(new Error("Connected account not found"), { statusCode: 404 })
    }
    await this.composio.connectedAccounts.delete(connectedAccountId)
    this.invalidateTools(userId)
  }

  async listTools(userId: string) {
    const hit = this.toolsCache.get(userId)
    if (hit && Date.now() - hit.at < ServerComposioService.TOOLS_TTL_MS) return hit.tools
    const tools = await this.listToolsUncached(userId)
    if (this.toolsCache.size > 10_000) this.toolsCache.clear()
    this.toolsCache.set(userId, { at: Date.now(), tools })
    return tools
  }

  private invalidateTools(userId: string) {
    this.toolsCache.delete(userId)
  }

  private async listToolsUncached(userId: string) {
    const accounts = await this.activeAccounts(userId)
    const toolkits = [...new Set(accounts.map((account) => account.toolkit.slug))]
    if (toolkits.length === 0) return []
    // Toolkit-only queries default to important tools and can omit entire apps.
    const catalogs = await Promise.all(toolkits.map((toolkit) =>
      this.composio.tools.getRawComposioTools({ toolkits: [toolkit], important: false, limit: 1000 }),
    ))
    const raw = [...new Map(catalogs.flat().map((tool) => [tool.slug, tool])).values()]
    return raw.filter((tool) => !tool.isDeprecated && tool.toolkit && toolkits.includes(tool.toolkit.slug)).map((tool) => ({
      name: tool.slug,
      displayName: tool.name,
      description: tool.description || tool.name,
      parameters: tool.inputParameters ?? { type: "object", properties: {} },
      toolkit: tool.toolkit?.slug,
      toolkitName: tool.toolkit?.name,
      // Write tokens win; otherwise treat matching read tokens as no-approval.
      requiresApproval: WRITE_TOOL_PATTERN.test(tool.slug)
        ? true
        : !READ_ONLY_TOOL_PATTERN.test(tool.slug),
    }))
  }

  async executeTool(userId: string, name: string, args: Record<string, unknown>) {
    const tools = await this.composio.tools.getRawComposioTools({ tools: [name] })
    const tool = tools.find((candidate) => candidate.slug === name && !candidate.isDeprecated)
    if (!tool?.toolkit) throw Object.assign(new Error("Composio tool not found"), { statusCode: 404 })
    const toolkit = tool.toolkit.slug
    const accounts = await this.activeAccounts(userId)
    const account = accounts.find((candidate) => candidate.toolkit.slug === toolkit)
    if (!account) {
      throw Object.assign(new Error(`Connect ${toolkit} before using this tool`), { statusCode: 403 })
    }
    const configuredVersion = process.env[`COMPOSIO_TOOLKIT_VERSION_${toolkit.toUpperCase()}`]?.trim()
      || process.env.COMPOSIO_TOOLKIT_VERSION?.trim()
    // The SDK rejects "latest" for manual execution, even with a valid account.
    const version = configuredVersion && configuredVersion !== "latest"
      ? configuredVersion
      : tool.version?.trim() || (await this.composio.tools.getRawComposioToolBySlug(name)).version?.trim()
    if (!version || version === "latest") {
      throw Object.assign(new Error(`No concrete tool version available for ${toolkit}; configure COMPOSIO_TOOLKIT_VERSION_${toolkit.toUpperCase()}`), { statusCode: 503 })
    }
    return this.composio.tools.execute(name, {
      userId,
      connectedAccountId: account.id,
      arguments: args,
      version,
    })
  }
}
