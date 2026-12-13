/** Run alone: PHASE6_BROWSER_TESTS=1 bun test <this file>. Requires Chromium. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { chromium, type Browser, type Page } from "playwright-core"

const suite = process.env.PHASE6_BROWSER_TESTS === "1" ? describe : describe.skip
let browser: Browser, page: Page, server: ReturnType<typeof Bun.serve>
type Fact = { id: string; content: string; essential: boolean; revision: number; source: string; sourceSessionId: string | null }
type Skill = { id: string; name: string; enabled: boolean; revision: number; activeVersion: number; versions: Array<{ id: string; version: number; hash: string; content: string; source: string; requirements: Array<{ domain: string; access: string; toolkit?: string }> }> }
let facts: Fact[] = [], skills: Skill[] = [], suggestions: Array<{ id: string; content: string; sourceSessionId: string }> = []
let status = "failed", failActivation = false
const mutations: Record<string, unknown>[] = []
suite("Phase 6 real React review, retries and runtime limits", () => {
  beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [fileURLToPath(new URL("./__fixtures__/phase6-ui.tsx", import.meta.url))], target: "browser", define: { "process.env.NODE_ENV": '"production"' } })
    if (!build.success) throw new Error(build.logs.join("\n"))
    const bundle = await build.outputs[0]!.text()
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) { return new URL(request.url).pathname === "/bundle.js" ? new Response(bundle, { headers: { "Content-Type": "text/javascript" } }) : new Response('<!doctype html><div id="root"></div><script type="module" src="/bundle.js"></script>', { headers: { "Content-Type": "text/html" } }) } })
    browser = await chromium.launch({ headless: true })
  }, 30_000)
  beforeEach(async () => {
    facts = []; mutations.length = 0; status = "failed"; failActivation = false
    suggestions = [{ id: "suggestion", content: "Prefer brief reports", sourceSessionId: "source-chat" }]
    skills = [{ id: "skill", name: "research", enabled: true, revision: 1, activeVersion: 1, versions: [
      { id: "version-2", version: 2, hash: "2".repeat(64), content: "Draft findings and request approval before sending", source: "Reviewed update", requirements: [{ domain: "integrations", access: "write", toolkit: "slack" }] },
      { id: "version-1", version: 1, hash: "1".repeat(64), content: "Cite reliable sources", source: "Owner original", requirements: [{ domain: "history", access: "read" }] },
    ] }]
    page = await browser.newPage()
    await page.route("**/api/**", async (route) => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path.endsWith("/facts")) return route.fulfill({ json: { facts } })
      if (path.endsWith("/memory/jobs")) {
        if (request.method() === "POST") { mutations.push(request.postDataJSON()); status = "queued"; return route.fulfill({ json: { status } }) }
        return route.fulfill({ json: { jobs: [{ id: "job", status, attempt: 6, lastError: status === "failed" ? "Hosted indexing failed; saved facts unaffected" : null, content: "Original task result", sessionId: "source-chat", deletedAt: null }] } })
      }
      if (path.endsWith("/memory/suggestions")) {
        if (request.method() === "POST") {
          const input = request.postDataJSON(); mutations.push(input)
          if (input.decision === "accept") facts.push({ id: "fact", content: suggestions[0]!.content, essential: false, revision: 1, source: "agent", sourceSessionId: "source-chat" })
          suggestions = []
          return route.fulfill({ json: { status: input.decision === "accept" ? "accepted" : "dismissed" } })
        }
        return route.fulfill({ json: { suggestions } })
      }
      if (path.endsWith("/capabilities")) return route.fulfill({ json: { capabilities: [{ capability: "Device-local memory", support: "unavailable", detail: "No SQLite replica or offline writes" }, { capability: "Background", support: "supported", detail: "Hosted tasks only" }] } })
      if (path.endsWith("/skills")) {
        if (request.method() === "GET") return route.fulfill({ json: { enabled: true, skills } })
        const input = request.postDataJSON(); mutations.push(input)
        const skill = skills.find((item) => item.id === input.skillId)
        if (input.action === "install") {
          skills.push({ id: "installed", name: input.name, enabled: true, activeVersion: 1, revision: 1, versions: [{ id: "new-version", version: 1, hash: "a".repeat(64), content: input.content, source: input.source, requirements: input.requirements }] })
        } else if (skill) {
          if (input.revision !== skill.revision || (failActivation && input.action === "activate")) return route.fulfill({ status: 409, json: { error: "Skill changed. Refresh before reviewing." } })
          if (input.action === "stage") skill.versions.unshift({ id: "version-3", version: 3, hash: "3".repeat(64), content: input.content, source: input.source, requirements: input.requirements })
          if (input.action === "activate") { skill.activeVersion = skill.versions.find((item) => item.id === input.versionId)!.version; skill.enabled = true }
          if (input.action === "disable") skill.enabled = false
          skill.revision++
        }
        return route.fulfill({ json: { skill } })
      }
      throw new Error(`Unexpected fixture request ${path}`)
    })
    await page.goto(server.url.toString())
    await page.getByRole("button", { name: "Refresh skills" }).waitFor()
    await page.getByText("research · active v1", { exact: true }).waitFor()
  })
  afterAll(async () => { await browser?.close(); server?.stop(true) })
  test("index retry retains its saved payload and does not create a fact", async () => {
    await page.getByRole("button", { name: "Retry indexing job" }).click()
    await page.getByText("queued · 6 attempts", { exact: true }).waitFor()
    expect(mutations).toEqual([{ jobId: "job" }])
    expect(facts).toHaveLength(0)
    expect(await page.getByText(/curated facts can still be saved/).isVisible()).toBe(true)
    await page.close()
  })
  test("accepting a suggestion explicitly refreshes curated facts without making it essential", async () => {
    expect(await page.getByRole("textbox", { name: "Saved fact", exact: true }).count()).toBe(0)
    await page.getByRole("button", { name: "Accept as saved fact" }).click()
    const saved = page.getByRole("textbox", { name: "Saved fact", exact: true })
    await saved.waitFor()
    expect(await saved.inputValue()).toBe("Prefer brief reports")
    expect(facts[0]?.essential).toBe(false)
    expect(await page.getByRole("link", { name: "Source chat" }).getAttribute("href")).toContain("source-chat")
    await page.close()
  })
  test("install requires review of the supplied instructions and requirements", async () => {
    await page.getByText("Install a reviewed skill", { exact: true }).click()
    await page.getByRole("textbox", { name: "Skill name", exact: true }).fill("writer")
    await page.getByRole("textbox", { name: "Skill instructions", exact: true }).fill("Draft a clear report")
    expect(await page.getByRole("button", { name: "Install skill", exact: true }).isDisabled()).toBe(true)
    await page.getByRole("checkbox", { name: "I reviewed these instructions, their source and required capabilities." }).check()
    await page.getByRole("button", { name: "Install skill", exact: true }).click()
    await page.getByText("writer · active v1", { exact: true }).waitFor()
    expect(mutations[0]).toMatchObject({ action: "install", name: "writer", reviewed: true, content: "Draft a clear report" })
    await page.close()
  })
  test("staging changed permissions does not activate them and activation needs another review", async () => {
    await page.getByText("research · active v1", { exact: true }).click()
    await page.getByRole("button", { name: "Edit skill draft" }).click()
    await page.getByText("Stage an update for research", { exact: true }).click()
    await page.getByRole("textbox", { name: "Skill instructions", exact: true }).fill("New reviewed instructions")
    await page.getByRole("button", { name: "Stage skill update" }).click()
    await page.getByText("research · active v1", { exact: true }).click()
    expect(skills[0]?.activeVersion).toBe(1)
    const activate = page.getByRole("button", { name: "Activate reviewed version" })
    expect(await activate.isDisabled()).toBe(true)
    await page.getByRole("checkbox", { name: "I reviewed this version, its source and required capabilities." }).check()
    await activate.click()
    await page.getByText("research · active v3", { exact: true }).waitFor()
    expect(mutations.map((item) => item.action)).toEqual(["stage", "activate"])
    await page.close()
  })
  test("rollback selects and reviews an exact previous version", async () => {
    skills[0]!.activeVersion = 2
    await page.reload()
    await page.getByText("research · active v2", { exact: true }).click()
    await page.getByRole("combobox", { name: "Review research version" }).selectOption("version-1")
    await page.getByRole("checkbox", { name: "I reviewed this version, its source and required capabilities." }).check()
    await page.getByRole("button", { name: "Roll back to reviewed version" }).click()
    await page.getByText("research · active v1", { exact: true }).waitFor()
    expect(mutations[0]).toMatchObject({ action: "activate", versionId: "version-1", hash: "1".repeat(64), reviewed: true })
    await page.close()
  })
  test("failed version activation stays visible and never advertises success", async () => {
    failActivation = true
    await page.getByText("research · active v1", { exact: true }).click()
    await page.getByRole("checkbox", { name: "I reviewed this version, its source and required capabilities." }).check()
    await page.getByRole("button", { name: "Activate reviewed version" }).click()
    await page.getByRole("alert").filter({ hasText: "Skill changed" }).waitFor()
    expect(skills[0]?.activeVersion).toBe(1)
    await page.close()
  })
  test("runtime matrix labels device-local storage unavailable", async () => {
    await page.getByText("Runtime capability matrix", { exact: true }).click()
    expect(await page.getByRole("row").filter({ hasText: "Device-local memory" }).textContent()).toContain("unavailable")
    expect(await page.getByRole("row").filter({ hasText: "Background" }).textContent()).toContain("Hosted tasks only")
    await page.close()
  })
})
