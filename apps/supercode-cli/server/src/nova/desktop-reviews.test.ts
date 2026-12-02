import { expect, test } from "bun:test"

import { createDesktopReviews } from "./desktop-reviews"

test("review detail uses the authenticated fixed endpoint and validates identity", async () => {
  const calls: string[] = []
  const detail = { id: "owner__repo__12", prNumber: 12, prTitle: "Fix", status: "completed", review: "Looks good", body: null, prState: "open", baseRef: "main", headRef: "fix", additions: 2, deletions: 1, changedFiles: 1 }
  const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
    calls.push(url)
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token")
    expect(init.redirect).toBe("error")
    return Response.json(detail)
  } })
  expect(await reviews.read(detail.id)).toMatchObject(detail)
  expect(calls).toEqual(["https://nova.supercodeai.tech/api/desktop/reviews/owner__repo__12"])
  await expect(reviews.read("../bad")).rejects.toThrow()
  await expect(reviews.read("different")).rejects.toThrow("identity mismatch")
})

const file = { filename: "src/new.ts", previousFilename: "src/old.ts", status: "renamed", additions: 2, deletions: 1, changes: 3, patch: "@@ -1 +1 @@\n-old\n+new" }

test("changed files use the authenticated read-only fixed endpoint and strip remote links", async () => {
  const calls: string[] = []
  const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
    calls.push(url)
    expect(init.method ?? "GET").toBe("GET")
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token")
    expect(init.redirect).toBe("error")
    expect(init.signal).toBeInstanceOf(AbortSignal)
    return Response.json([{ ...file, rawUrl: "https://untrusted.invalid", blobUrl: "https://untrusted.invalid" }])
  } })
  expect(await reviews.files("owner__repo__12")).toEqual({ files: [file], limit: 500, limitReached: false })
  expect(calls).toEqual(["https://nova.supercodeai.tech/api/desktop/reviews/owner__repo__12/files"])
  for (const id of ["../bad", "a/b", "", "a".repeat(257)]) await expect(reviews.files(id)).rejects.toThrow()
  expect(calls).toHaveLength(1)
})

test("changed files reject missing or malformed credentials before fetching", async () => {
  for (const token of [null, { access_token: "" }, { access_token: "bad token" }]) {
    let called = false
    const reviews = createDesktopReviews({ readToken: async () => token, fetcher: async () => { called = true; return Response.json([]) } })
    await expect(reviews.files("pr")).rejects.toThrow("Sign in")
    expect(called).toBe(false)
  }
})

test("changed files distinguish empty, missing patches, and hosted list limits", async () => {
  for (const patch of [undefined, null, ""]) {
    const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async () => Response.json([{ ...file, patch, previousFilename: undefined }]) })
    expect((await reviews.files("pr")).files[0]).toMatchObject({ patch: patch ?? null, previousFilename: null })
  }
  const reviews = (files: unknown[]) => createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async () => Response.json(files) })
  expect(await reviews([]).files("pr")).toEqual({ files: [], limit: 500, limitReached: false })
  expect((await reviews(Array.from({ length: 500 }, () => file)).files("pr")).limitReached).toBe(true)
  await expect(reviews(Array.from({ length: 501 }, () => file)).files("pr")).rejects.toThrow("display limit")
})

test("changed files validate metadata and bounded patches", async () => {
  for (const payload of [{ files: [file] }, [{ ...file, additions: -1 }], [{ ...file, changes: 2 ** 32 }], [{ ...file, filename: "" }], [{ ...file, patch: 42 }], [{ ...file, patch: "x".repeat(200_001) }]]) {
    const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async () => Response.json(payload) })
    await expect(reviews.files("pr")).rejects.toThrow("invalid or exceed")
  }
})

test("changed files report safe errors without forwarding upstream bodies", async () => {
  for (const [status, message] of [[401, "Sign in again"], [403, "do not have access"], [404, "not found"], [500, "Could not load"]] as const) {
    const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async () => new Response("secret upstream content", { status }) })
    await expect(reviews.files("pr")).rejects.toThrow(message)
  }
  const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async () => new Response("invalid json") })
  await expect(reviews.files("pr")).rejects.toThrow()
})

test("changed files cancel oversized streaming responses before consuming the remainder", async () => {
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(1_000_001)) },
    cancel() { cancelled = true },
  })
  const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async () => new Response(stream) })
  await expect(reviews.files("pr")).rejects.toThrow("display limit")
  expect(cancelled).toBe(true)
})
