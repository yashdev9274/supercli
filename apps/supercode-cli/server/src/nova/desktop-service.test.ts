import { describe, expect, test } from "bun:test"
import { request } from "node:http"

import { startDesktopService } from "./desktop-service"

const secret = "a".repeat(43)

function get(port: number, headers: Record<string, string> = {}, path = "/health") {
  return new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path, headers }, (res) => {
      let body = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => { body += chunk })
      res.on("end", () => resolve({ status: res.statusCode, body }))
    })
    req.on("error", reject)
    req.end()
  })
}

function postGraphql(port: number, headers: Record<string, string>, body: string, path = "/graphql") {
  return new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path, method: "POST", headers }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => { text += chunk })
      res.on("end", () => resolve({ status: res.statusCode, body: text }))
    })
    req.on("error", reject)
    req.end(body)
  })
}

describe("desktop service", () => {
  test("allows bounded attachment payloads only on GraphQL", async () => {
    const service = await startDesktopService(secret)
    const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" }
    try {
      const body = JSON.stringify({ query: "{ __typename }", variables: { attachment: "a".repeat(3 * 1024 * 1024) } })
      const allowed = await postGraphql(service.port, headers, body)
      expect(allowed.status).toBe(200)
      expect(JSON.parse(allowed.body)).toEqual({ data: { __typename: "Query" } })
      expect((await postGraphql(service.port, headers, body, "/projects/grant")).status).toBe(413)
      expect((await postGraphql(service.port, headers, " ".repeat(8 * 1024 * 1024 + 1))).status).toBe(413)
    } finally { await service.close() }
  })
  test("requires a strong bootstrap credential", async () => {
    await expect(startDesktopService("short")).rejects.toThrow("Invalid desktop service credential")
  })

  test("only serves authenticated native requests on its exact loopback host", async () => {
    const service = await startDesktopService(secret)
    try {
      const authorization = `Bearer ${secret}`
      const response = await get(service.port, { authorization })
      expect(response.status).toBe(200)
      expect(JSON.parse(response.body)).toMatchObject({ service: "supercode-nova-desktop", protocolVersion: 1, status: "ready", instanceId: expect.any(String) })
      expect((await get(service.port)).status).toBe(401)
      expect((await get(service.port, { authorization: "Bearer wrong" })).status).toBe(401)
      expect((await get(service.port, { authorization, origin: "https://example.com" })).status).toBe(403)
      expect((await get(service.port, { authorization, host: `localhost:${service.port}` })).status).toBe(403)
      expect((await get(service.port, { authorization }, "/other")).status).toBe(404)
    } finally {
      await service.close()
    }
  })

  test("only exposes session data after local authentication", async () => {
    let calls = 0
    const service = await startDesktopService(secret, { listSessions: async () => {
      calls++
      return { state: "ready", sessions: [] }
    } })
    try {
      expect((await get(service.port, {}, "/sessions")).status).toBe(401)
      expect(calls).toBe(0)
      const response = await get(service.port, { authorization: `Bearer ${secret}` }, "/sessions")
      expect(JSON.parse(response.body)).toEqual({ state: "ready", sessions: [] })
      expect(calls).toBe(1)
    } finally {
      await service.close()
    }
  })

  test("GraphQL requests require native authentication and an exact content type", async () => {
    const service = await startDesktopService(secret, { listSessions: async () => ({ state: "ready", sessions: [] }) })
    const body = JSON.stringify({ query: "{ sessions { state } }" })
    try {
      expect((await postGraphql(service.port, { "content-type": "application/json" }, body)).status).toBe(401)
      expect((await postGraphql(service.port, { authorization: `Bearer ${secret}`, origin: "https://evil.example", "content-type": "application/json" }, body)).status).toBe(403)
      expect((await postGraphql(service.port, { authorization: `Bearer ${secret}` }, body)).status).toBe(415)
      const response = await postGraphql(service.port, { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body)
      expect(response.status).toBe(200)
      expect(JSON.parse(response.body)).toEqual({ data: { sessions: { state: "ready" } } })
    } finally { await service.close() }
  })
})
