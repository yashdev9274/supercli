/** Run alone: PHASE3_BROWSER_TESTS=1 bun test <this file>. Requires Playwright Chromium. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { chromium, type Browser, type Page } from "playwright-core"

const browserSuite = process.env.PHASE3_BROWSER_TESTS === "1" ? describe : describe.skip
let browser: Browser
let page: Page
let server: ReturnType<typeof Bun.serve>
let outcome = "stop"
let reviewOk = true
let completed = false
let starts = 0
let reviews = 0
let cancellations = 0
let submitted: Record<string, unknown> = {}
const task = { id: "queued-run", source: "chat", status: "queued", title: "Queued research", reason: "Waiting to start", sessionId: "thread", createdAt: new Date().toISOString() }

browserSuite("Phase 3 real React browser interactions", () => {
  beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [fileURLToPath(new URL("./__fixtures__/phase3-ui.tsx", import.meta.url))], target: "browser", define: { "process.env.NODE_ENV": '"production"' } })
    if (!build.success) throw new Error(build.logs.join("\n"))
    const bundle = await build.outputs[0]!.text()
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
      if (new URL(request.url).pathname === "/bundle.js") return new Response(bundle, { headers: { "Content-Type": "text/javascript" } })
      return new Response('<!doctype html><div id="root"></div><script type="module" src="/bundle.js"></script>', { headers: { "Content-Type": "text/html" } })
    } })
    browser = await chromium.launch({ headless: true })
  }, 30_000)

  beforeEach(async () => {
    starts = reviews = cancellations = 0
    outcome = "stop"
    reviewOk = true
    completed = false
    submitted = {}
    page = await browser.newPage()
    await page.route("**/api/**", async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path.endsWith("/tasks")) return route.fulfill({ json: { tasks: [{ ...task, status: completed ? "completed" : "queued" }] } })
      if (path === "/api/nova/computer-use") return route.fulfill({ json: { devices: [{ id: "mac-1", displayName: "Research Mac", state: "enabled", online: false, enabled: true, lastSeenAt: null }] } })
      if (path.endsWith("/cancel")) { cancellations++; return route.fulfill({ json: { status: "cancelled" } }) }
      if (path.endsWith("/resolve")) { reviews++; return route.fulfill({ status: reviewOk ? 200 : 409, json: reviewOk ? { status: "reviewed" } : { error: "Review unavailable" } }) }
      if (path.endsWith("/turn")) {
        starts++
        submitted = request.postDataJSON()
        await new Promise((resolve) => setTimeout(resolve, 150))
        completed = outcome === "stop"
        const events = outcome === "disconnect" ? [{ type: "status", phase: "working", message: "Working" }] : [{ type: "finish", reason: outcome }]
        return route.fulfill({ contentType: "application/x-ndjson", body: events.map((event) => JSON.stringify(event)).join("\n") + "\n" })
      }
      throw new Error(`Unexpected fixture request ${path}`)
    })
    await page.goto(server.url.toString())
    await page.getByRole("button", { name: "Start queued task" }).waitFor()
  })

  afterAll(async () => { await browser?.close(); server?.stop(true) })

  test("queued action submits the durable ID once and opens the resulting conversation", async () => {
    await page.getByRole("button", { name: "Start queued task" }).evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
    await page.locator('[data-testid="opened"]').filter({ hasText: "thread" }).waitFor()
    expect(starts).toBe(1)
    expect(submitted.deliveryRunId).toBe("queued-run")
    expect(submitted.provider).toBeUndefined()
    expect(submitted.model).toBeUndefined()
    await page.close()
  })

  test("busy capacity retains the queue and shows an actionable error", async () => {
    outcome = "busy"
    await page.getByRole("button", { name: "Start queued task" }).click()
    await page.getByRole("alert").filter({ hasText: "still busy" }).waitFor()
    expect(await page.locator('[data-testid="opened"]').textContent()).toBe("")
    expect(starts).toBe(1)
    expect(await page.getByRole("button", { name: "Start queued task" }).isEnabled()).toBe(true)
    await page.close()
  })

  test("an unconfirmed stream never advertises successful completion or retries automatically", async () => {
    outcome = "disconnect"
    await page.getByRole("button", { name: "Start queued task" }).click()
    await page.getByRole("alert").filter({ hasText: "without a confirmed result" }).waitFor()
    expect(await page.locator('[data-testid="opened"]').textContent()).toBe("")
    expect(starts).toBe(1)
    await page.close()
  })

  test("queued cancellation is explicit and never starts inference", async () => {
    await page.getByRole("button", { name: "Cancel task" }).click()
    await page.getByRole("status").filter({ hasText: "Task cancelled before execution continued" }).waitFor()
    expect(cancellations).toBe(1)
    expect(starts).toBe(0)
    await page.close()
  })

  test("offline host selection remains explicit and can be repaired", async () => {
    const picker = page.getByRole("combobox", { name: "Execution host" })
    await page.getByRole("option", { name: "Research Mac · offline or disabled" }).waitFor({ state: "attached" })
    expect(await picker.inputValue()).toBe("mac-1")
    await picker.selectOption("cloud")
    expect(await page.locator('[data-testid="host"]').textContent()).toBe('{"kind":"cloud"}')
    await page.close()
  })

  test("review releases uncertainty once without starting another task", async () => {
    const review = page.getByRole("button", { name: "I reviewed the outcome · release this conversation" })
    await review.click()
    await page.getByRole("button", { name: "Outcome reviewed. You can submit a new request." }).waitFor()
    expect(reviews).toBe(1)
    expect(starts).toBe(0)
    expect(await page.getByRole("button", { name: "Outcome reviewed. You can submit a new request." }).isDisabled()).toBe(true)
    await page.close()
  })

  test("failed review leaves the hold visible and retryable", async () => {
    reviewOk = false
    const review = page.getByRole("button", { name: "I reviewed the outcome · release this conversation" })
    await review.click()
    await page.getByRole("alert").filter({ hasText: "Could not record the review" }).waitFor()
    expect(await review.isEnabled()).toBe(true)
    expect(starts).toBe(0)
    await page.close()
  })
})
