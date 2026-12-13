/** Run alone: PHASE4_BROWSER_TESTS=1 bun test <this file>. Uses real React controls and a fixture API. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { chromium, type Browser, type Page } from "playwright-core"

const suite = process.env.PHASE4_BROWSER_TESTS === "1" ? describe : describe.skip
let browser: Browser
let page: Page
let server: ReturnType<typeof Bun.serve>
let facts: Array<{ id: string; content: string; essential: boolean; revision: number; source: string; sourceSessionId: string | null }> = []
let fail = false
const creations: any[] = []
suite("Phase 4 browser acceptance", () => {
  beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [fileURLToPath(new URL("./__fixtures__/phase4-ui.tsx", import.meta.url))], target: "browser", plugins: [{ name: "fixture-server-actions", setup(build) { build.onResolve({ filter: /modules\/dashboard\/actions\/analytics$/ }, () => ({ path: "dashboard", namespace: "fixture-actions" })); build.onLoad({ filter: /.*/, namespace: "fixture-actions" }, () => ({ contents: "export async function getConnectedRepos() { return [] }", loader: "js" })) } }], define: { "process.env.NODE_ENV": '"production"' } })
    if (!build.success) throw new Error(build.logs.join("\n"))
    const bundle = await build.outputs[0]!.text()
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) { return new URL(request.url).pathname === "/bundle.js" ? new Response(bundle, { headers: { "Content-Type": "text/javascript" } }) : new Response('<!doctype html><div id="root"></div><script>globalThis.process={env:{NODE_ENV:"production"},browser:true}</script><script type="module" src="/bundle.js"></script>', { headers: { "Content-Type": "text/html" } }) } })
    browser = await chromium.launch({ headless: true })
  }, 30_000)
  beforeEach(async () => {
    facts = []; fail = false; creations.length = 0
    page = await browser.newPage()
    page.on("pageerror", (error) => console.error("Phase 4 fixture error:", error.message))
    await page.route("**/api/**", async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === "/api/nova/agents") return route.fulfill({ json: { agents: [{ id: "agent", name: "Researcher", provider: "supercode", executionHost: { kind: "cloud" }, capabilities: { workspace: "read", integrations: "read", memory: "write" } }] } })
      if (path === "/api/nova/sessions") {
        creations.push(request.postDataJSON())
        await new Promise((resolve) => setTimeout(resolve, 100))
        return route.fulfill({ status: fail ? 503 : 201, json: fail ? { error: "Connection interrupted" } : { session: { id: "target", agentId: "agent" } } })
      }
      if (path.includes("/facts")) {
        if (request.method() === "GET") return route.fulfill({ json: { facts } })
        if (fail) return route.fulfill({ status: 409, json: { error: "Memory changed. Refresh before editing." } })
        if (request.method() === "POST") facts.push({ id: "fact", ...request.postDataJSON(), revision: 1, source: "user", sourceSessionId: null })
        if (request.method() === "PATCH") { const input = request.postDataJSON(); facts[0] = { ...facts[0]!, ...input, revision: input.revision + 1 } }
        if (request.method() === "DELETE") facts = []
        return route.fulfill({ json: { saved: true } })
      }
      if (path.includes("codex")) return route.fulfill({ json: { connected: false, models: [] } })
      return route.fulfill({ json: {} })
    })
    await page.goto(server.url.toString())
    await page.getByRole("button", { name: "Refresh", exact: true }).waitFor()
  })
  afterAll(async () => { await browser?.close(); server?.stop(true) })
  test("permission controls retain a research preset and independent capability changes", async () => {
    await page.getByRole("button", { name: "Use research permissions" }).click()
    await page.getByRole("combobox", { name: "memory access" }).selectOption("write")
    expect(JSON.parse((await page.getByTestId("permissions").textContent())!)).toMatchObject({ workspace: "read", integrations: "read", computer: "none", memory: "write" })
    await page.close()
  })
  test("facts can be saved, edited, marked essential and forgotten", async () => {
    await page.getByRole("textbox", { name: "New saved fact" }).fill("Short reports")
    await page.getByRole("button", { name: "Save fact", exact: true }).click()
    const saved = page.getByRole("textbox", { name: "Saved fact", exact: true })
    await saved.waitFor(); await saved.fill("Short evidence-based reports")
    await page.getByRole("checkbox", { name: "Essential", exact: true }).nth(1).check()
    await page.getByRole("button", { name: "Save changes", exact: true }).click()
    await page.getByText("revision 2", { exact: false }).waitFor()
    expect(facts[0]).toMatchObject({ content: "Short evidence-based reports", essential: true, revision: 2 })
    await page.getByRole("button", { name: "Forget", exact: true }).click()
    await page.getByText("No saved facts yet.").waitFor()
    expect(facts).toHaveLength(0)
    await page.close()
  })
  test("failed edits stay visible and do not advertise persistence", async () => {
    await page.getByRole("textbox", { name: "New saved fact" }).fill("Preference")
    fail = true
    await page.getByRole("button", { name: "Save fact", exact: true }).click()
    await page.getByRole("alert").filter({ hasText: "Refresh before editing" }).waitFor()
    expect(facts).toHaveLength(0)
    expect(await page.getByRole("textbox", { name: "New saved fact" }).inputValue()).toBe("Preference")
    await page.close()
  })
  test("handoff requires review, suppresses double clicks and retries the same request", async () => {
    await page.getByRole("button", { name: "Continue with bot agent", exact: true }).click()
    await page.getByRole("combobox", { name: "Target bot agent" }).selectOption("agent")
    await page.getByRole("textbox", { name: "Handoff context" }).fill("Only this reviewed context")
    const open = page.getByRole("button", { name: "Open bot conversation", exact: true })
    expect(await open.isDisabled()).toBe(true)
    await page.getByRole("checkbox", { name: "I reviewed", exact: false }).check()
    fail = true
    await open.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
    await page.getByRole("alert").filter({ hasText: "Connection interrupted" }).waitFor()
    expect(creations).toHaveLength(1)
    // An ambiguous failed response must retain the creation key across reload.
    await page.reload()
    await page.getByRole("button", { name: "Continue with bot agent", exact: true }).click()
    await page.getByRole("combobox", { name: "Target bot agent" }).selectOption("agent")
    await page.getByRole("textbox", { name: "Handoff context" }).fill("Only this reviewed context")
    await page.getByRole("checkbox", { name: "I reviewed", exact: false }).check()
    fail = false
    await open.click()
    await page.getByTestId("opened").filter({ hasText: "target" }).waitFor()
    expect(creations).toHaveLength(2)
    expect(creations[0].clientRequestId).toBe(creations[1].clientRequestId)
    expect(creations[0]).toMatchObject({ agentId: "agent", handoff: { sourceSessionId: "source", reviewed: true }, objective: "Only this reviewed context" })
    expect(creations[0].parentSessionId).toBeUndefined()
    await page.close()
  })
  test("bot conversation exposes selectable execution modes and user attachments", async () => {
    const thread = page.getByTestId("bot-thread")
    await thread.getByRole("button", { name: "Conversation mode: Agent", exact: true }).waitFor()
    expect(await thread.getByText("notes.txt", { exact: false }).count()).toBeGreaterThan(0)
    await thread.getByRole("button", { name: "Conversation mode: Agent", exact: true }).click()
    await page.getByRole("menuitemradio", { name: "Plan", exact: false }).click()
    await thread.getByRole("button", { name: "Conversation mode: Plan", exact: true }).waitFor()
    await page.close()
  })

})
