import { afterEach, expect, test } from "bun:test"
import { getReview, getReviews, getConnectedRepos, getPrGithubDetails, commentOnPullRequest } from "./actions"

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


test("PR details and comments use authenticated transport with the correct arguments", async () => {
  const calls: unknown[] = []
  globalThis.fetch = (async (_url, init) => {
    calls.push(JSON.parse(init!.body as string))
    return Response.json({ result: { success: true } })
  }) as typeof fetch
  await getPrGithubDetails("owner__repo__42")
  await commentOnPullRequest("owner__repo__42", "Looks good")
  expect(calls).toEqual([
    { name: "getPrGithubDetails", args: ["owner__repo__42"] },
    { name: "commentOnPullRequest", args: ["owner__repo__42", "Looks good"] },
  ])
})


test("older hosted servers explain why GitHub PR details are unavailable", async () => {
  respond(Response.json({ error: "Invalid action" }, { status: 400 }))
  await expect(getPrGithubDetails("owner__repo__42")).rejects.toThrow("Update the hosted Nova server")
})


test("dashboard review transport preserves GitHub PR details", async () => {
  const details = { checks: [{ name: "CI", status: "success" }], activity: [], reviewers: ["reviewer"], labels: ["bug"], linkedIssues: [] }
  globalThis.fetch = (async (_url, init) => {
    expect(JSON.parse(init!.body as string)).toEqual({ name: "getReview", args: ["owner__repo__42"] })
    return Response.json({ result: { githubDetails: details } })
  }) as typeof fetch
  expect((await getReview("owner__repo__42"))?.githubDetails).toEqual(details)
})
