import { afterEach, expect, test } from "bun:test"
import { getReviews, getConnectedRepos } from "./actions"

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
function respond(response: Response) {
  globalThis.fetch = (async () => response) as unknown as typeof fetch
}

test("missing deployed API gives an actionable error instead of parsing HTML", async () => {
  respond(new Response("<!doctype html><title>Not found</title>", { status: 404, headers: { "Content-Type": "text/html" } }))
  await expect(getReviews()).rejects.toThrow("server needs an update")
})

test("expired session requests sign-in", async () => {
  respond(Response.json({ error: "Unauthorized" }, { status: 401 }))
  await expect(getReviews()).rejects.toThrow("Sign in again")
})

test("successful HTML and malformed JSON never leak WebKit parsing errors", async () => {
  respond(new Response("<html></html>", { headers: { "Content-Type": "text/html" } }))
  await expect(getReviews()).rejects.toThrow("unexpected response")
  respond(new Response("{", { headers: { "Content-Type": "application/json" } }))
  await expect(getReviews()).rejects.toThrow("invalid review data")
})

test("reviews and repository filters use the authenticated action transport", async () => {
  const calls: unknown[] = []
  globalThis.fetch = (async (url, init) => {
    expect(url).toBe("/api/nova/client-actions")
    calls.push(JSON.parse(init!.body as string))
    return Response.json({ result: [] })
  }) as typeof fetch
  expect(await getReviews("repo-id")).toEqual([])
  expect(await getConnectedRepos()).toEqual([])
  expect(calls).toEqual([{ name: "getReviews", args: ["repo-id"] }, { name: "getConnectedRepos", args: [] }])
})
