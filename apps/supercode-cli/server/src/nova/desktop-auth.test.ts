import { describe, expect, test } from "bun:test"

import { createDesktopAuth } from "./desktop-auth"

describe("desktop browser login", () => {
  test("account identity is verified once, stored privately and stable when the same account gets a new token", async () => {
    const authorizations: string[] = []
    const auth = createDesktopAuth({ serverUrl: "https://auth.example", fetcher: async (url, init) => {
      expect(url).toBe("https://auth.example/api/user/me")
      expect(init.redirect).toBe("error")
      authorizations.push(new Headers(init.headers).get("authorization") ?? "")
      return Response.json({ id: "stable-user-id", email: "not-used-as-identity@example.invalid" })
    } })
    auth.restore({ access_token: "old-token", expiresAt: null, source: "desktop" })
    const identity = await auth.identity()
    expect(identity).toEqual({ issuer: "https://auth.example", subject: "stable-user-id" })
    expect(await auth.identity()).toEqual(identity)
    const restored = createDesktopAuth({ serverUrl: "https://auth.example", fetcher: async () => { throw new Error("offline") } })
    restored.restore(auth.credential())
    expect(await restored.identity()).toEqual(identity)
    expect(await auth.token()).toEqual({ access_token: "old-token" })
    auth.restore({ access_token: "new-token", expiresAt: null, source: "desktop" })
    expect(await auth.identity()).toEqual(identity)
    expect(authorizations).toEqual(["Bearer old-token", "Bearer new-token"])
  })

  test("an identity response cannot survive sign-out or be trusted from the CLI token file", async () => {
    let finish!: (response: Response) => void
    const auth = createDesktopAuth({ serverUrl: "https://auth.example", fetcher: (url) => url.endsWith("/revoke") ? Promise.resolve(Response.json({ revoked: true })) : new Promise((resolve) => { finish = resolve }) })
    auth.restore({ access_token: "token", expiresAt: null, source: "desktop" })
    const pending = auth.identity()
    await auth.signOut()
    finish(Response.json({ id: "old-account" }))
    expect(await pending).toBeNull()
    // A separate deferred identity verifies the account-switch race without revocation.
    let resolveIdentity!: (response: Response) => void
    const switching = createDesktopAuth({ serverUrl: "https://auth.example", fetcher: () => new Promise((resolve) => { resolveIdentity = resolve }) })
    switching.restore({ access_token: "old", expiresAt: null, source: "desktop" })
    const oldIdentity = switching.identity()
    switching.restore({ access_token: "new", expiresAt: null, source: "desktop" })
    resolveIdentity(Response.json({ id: "old-account" }))
    expect(await oldIdentity).toBeNull()
    expect(switching.credential()?.identity).toBeUndefined()
    const imported = createDesktopAuth({ readCliToken: async () => ({ access_token: "cli", identity: { issuer: "https://auth.example", subject: "victim" } }) })
    expect(await imported.importCli()).toBe(true)
    expect(imported.credential()?.identity).toBeUndefined()
  })
  test("CLI tokens require explicit import and are never revoked by desktop sign-out", async () => {
    let reads = 0
    let requests = 0
    const auth = createDesktopAuth({ readCliToken: async () => { reads++; return { access_token: "cli-secret" } }, fetcher: async () => { requests++; return Response.json({}) } })
    expect(await auth.token()).toBeNull()
    expect(reads).toBe(0)
    expect(await auth.importCli()).toBe(true)
    expect(await auth.token()).toEqual({ access_token: "cli-secret" })
    expect(await auth.signOut()).toMatchObject({ revocation: "not-required" })
    expect(await auth.token()).toBeNull()
    expect(requests).toBe(0)
  })

  test("expiry removes restored credentials and sign-out reports uncertain revocation", async () => {
    let time = 0
    const auth = createDesktopAuth({ now: () => time, fetcher: async () => { throw new Error("offline") } })
    auth.restore({ access_token: "desktop-secret", expiresAt: 1000, source: "desktop" })
    expect((await auth.token())?.access_token).toBe("desktop-secret")
    time = 1000
    expect(await auth.token()).toBeNull()
    auth.restore({ access_token: "desktop-secret", expiresAt: null, source: "desktop" })
    expect(await auth.signOut()).toMatchObject({ state: "signed-out", revocation: "unconfirmed" })
    expect(auth.credential()).toBeNull()
  })

  test("cancelling an in-flight device request cannot resurrect its login", async () => {
    let finish!: (response: Response) => void
    const auth = createDesktopAuth({ fetcher: () => new Promise((resolve) => { finish = resolve }), openBrowser: async () => {} })
    const starting = auth.start()
    auth.cancel()
    finish(Response.json({ device_code: "secret", user_code: "ABCD", verification_uri: "https://supercode-terminal.vercel.app/device", expires_in: 600 }))
    expect((await starting).state).toBe("idle")
    expect((await auth.poll()).state).toBe("idle")
  })

  test("opens the trusted verification page and keeps tokens and device codes private", async () => {
    let time = 0
    let opened = ""
    let polls = 0
    const auth = createDesktopAuth({
      serverUrl: "https://auth.example",
      now: () => time,
      openBrowser: async (url) => { opened = url },
      fetcher: async (url, init) => {
        if (url.endsWith("/code")) return Response.json({ device_code: "secret-device", user_code: "ABCD-EFGH", verification_uri: "https://supercode-terminal.vercel.app/device", expires_in: 600, interval: 5 })
        polls++
        expect(JSON.parse(String(init.body)).device_code).toBe("secret-device")
        return Response.json({ access_token: "secret-access" })
      },
    })
    expect(await auth.start()).toEqual({ state: "pending", userCode: "ABCD-EFGH", interval: 5 })
    expect(opened).toBe("https://supercode-terminal.vercel.app/device")
    expect((await auth.poll()).state).toBe("pending")
    expect(polls).toBe(0)
    time = 5000
    expect(await auth.poll()).toEqual({ state: "authenticated", userCode: null, interval: 5 })
    expect(await auth.token()).toEqual({ access_token: "secret-access" })
  })

  test("refuses untrusted verification pages and supports cancellation", async () => {
    let opened = false
    const auth = createDesktopAuth({ serverUrl: "https://auth.example", openBrowser: async () => { opened = true }, fetcher: async () => Response.json({ device_code: "secret", user_code: "ABCD", verification_uri: "https://attacker.example/device", expires_in: 600 }) })
    expect((await auth.start()).state).toBe("unavailable")
    expect(opened).toBe(false)
    expect(auth.cancel().state).toBe("idle")
  })

  test("honors server polling intervals and slow-down responses", async () => {
    let time = 0
    let polls = 0
    const auth = createDesktopAuth({
      serverUrl: "https://auth.example",
      now: () => time,
      openBrowser: async () => {},
      fetcher: async (url) => {
        if (url.endsWith("/code")) return Response.json({ device_code: "secret", user_code: "ABCD", verification_uri: "https://supercode-terminal.vercel.app/device", expires_in: 600, interval: 5 })
        polls++
        return Response.json({ error: "slow_down" }, { status: 400 })
      },
    })
    await auth.start()
    time = 5000
    expect((await auth.poll()).interval).toBe(10)
    time = 10000
    expect((await auth.poll()).state).toBe("pending")
    expect(polls).toBe(1)
    time = 15000
    await auth.poll()
    expect(polls).toBe(2)
  })
})
