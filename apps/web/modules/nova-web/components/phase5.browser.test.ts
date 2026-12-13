/** Run alone: PHASE5_BROWSER_TESTS=1 bun test <this file>. Requires Chromium. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { chromium, type Browser, type Page } from "playwright-core"

const suite = process.env.PHASE5_BROWSER_TESTS === "1" ? describe : describe.skip
let browser: Browser
let page: Page
let server: ReturnType<typeof Bun.serve>
let read = false
let readFails = false
let turnRequests = 0
let readRequests = 0
suite("Phase 5 results and waiting reasons in real React", () => {
  beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [fileURLToPath(new URL("./__fixtures__/phase3-ui.tsx", import.meta.url))], target: "browser", define: { "process.env.NODE_ENV": '"production"' } })
    if (!build.success) throw new Error(build.logs.join("\n"))
    const bundle = await build.outputs[0]!.text()
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
      return new URL(request.url).pathname === "/bundle.js" ? new Response(bundle, { headers: { "Content-Type": "text/javascript" } }) : new Response('<!doctype html><div id="root"></div><script type="module" src="/bundle.js"></script>', { headers: { "Content-Type": "text/html" } })
    } })
    browser = await chromium.launch({ headless: true })
  }, 30_000)
  beforeEach(async () => {
    read = readFails = false
    turnRequests = readRequests = 0
    page = await browser.newPage()
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith("/tasks")) return route.fulfill({ json: {
        backgroundEnabled: true,
        results: [{ id: "output", sessionId: "thread", title: "Morning brief ready", readAt: read ? new Date().toISOString() : null }],
        tasks: [{ id: "task", source: "chat", status: "queued", title: "Research", reason: "Provider is disconnected", nextAction: "Reconnect in Models settings", progress: "Sources collected", sessionId: "thread", createdAt: new Date().toISOString() }],
      } })
      if (path.endsWith("/results")) {
        readRequests++
        expect(route.request().postDataJSON()).toEqual({ outputId: "output" })
        if (!readFails) read = true
        return route.fulfill({ status: readFails ? 409 : 200, json: readFails ? { error: "Unavailable" } : { read: true } })
      }
      if (path.endsWith("/turn")) { turnRequests++; return route.fulfill({ contentType: "application/x-ndjson", body: '{"type":"finish","reason":"queued"}\n' }) }
      if (path === "/api/nova/computer-use") return route.fulfill({ json: { devices: [] } })
      throw new Error(`Unexpected request ${path}`)
    })
    await page.goto(server.url.toString())
    await page.getByRole("button", { name: "Unread · Morning brief ready" }).waitFor()
  })
  afterAll(async () => { await browser?.close(); server?.stop(true) })
  test("unread results survive reload, open their conversation and never start another turn", async () => {
    await page.reload()
    await page.getByRole("button", { name: "Unread · Morning brief ready" }).click()
    await page.locator('[data-testid="opened"]').filter({ hasText: "thread" }).waitFor()
    await page.reload()
    await page.getByRole("button", { name: "Morning brief ready", exact: true }).waitFor()
    expect(turnRequests).toBe(0)
    expect(readRequests).toBe(1)
    await page.close()
  })
  test("a failed read receipt stays unread and exposes retry", async () => {
    readFails = true
    await page.getByRole("button", { name: "Unread · Morning brief ready" }).click()
    await page.getByRole("alert").filter({ hasText: "Could not mark" }).waitFor()
    expect(await page.locator('[data-testid="opened"]').textContent()).toBe("")
    expect(turnRequests).toBe(0)
    await page.close()
  })
  test("progress and repair actions remain visible while automatic work waits", async () => {
    expect(await page.getByText("Reconnect in Models settings", { exact: true }).isVisible()).toBe(true)
    expect(await page.getByText("Sources collected", { exact: true }).isVisible()).toBe(true)
    expect(await page.getByText("Provider is disconnected", { exact: true }).isVisible()).toBe(true)
    await page.getByRole("button", { name: "Start queued task" }).click()
    await page.locator('[data-testid="opened"]').filter({ hasText: "thread" }).waitFor()
    expect(turnRequests).toBe(1)
    expect(await page.getByRole("alert").count()).toBe(0)
    await page.close()
  })
})
