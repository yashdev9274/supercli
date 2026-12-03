import { createHash, randomUUID, timingSafeEqual } from "node:crypto"
import { createServer } from "node:http"
import { DESKTOP_PROTOCOL_VERSION } from "@super/nova/desktop"
import { executeDesktopGraphql } from "./desktop-graphql"
import { listDesktopSessions, readDesktopSession } from "./desktop-sessions"
import { desktopWorkspaces } from "./desktop-workspaces"
import { desktopAuth } from "./desktop-auth"
import { desktopTurns } from "./desktop-turns"
import { desktopLocalTasks } from "./desktop-local-tasks"
import { desktopLocalApprovals } from "./desktop-local-approvals"
import { desktopPreferences } from "./desktop-preferences"
import { desktopComputer } from "./cua/desktop-computer"
import { desktopComputerLink } from "./cua/computer-link"

const PROTOCOL_VERSION = DESKTOP_PROTOCOL_VERSION

function matches(actual: string, expected: string): boolean {
  const hash = (value: string) => createHash("sha256").update(value).digest()
  return timingSafeEqual(hash(actual), hash(expected))
}

/** Start the minimal desktop service. The caller owns the secret and process lifecycle. */
export async function startDesktopService(secret: string, options: { listSessions?: typeof listDesktopSessions } = {}) {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(secret)) {
    throw new Error("Invalid desktop service credential")
  }

  let port = 0
  const instanceId = randomUUID()
  const server = createServer({ maxHeaderSize: 8192 }, (request, response) => {
    response.setHeader("Cache-Control", "no-store")
    response.setHeader("X-Content-Type-Options", "nosniff")
    response.setHeader("Content-Type", "application/json")
    const reply = (status: number, value: object) => {
      const body = JSON.stringify(value)
      response.setHeader("Content-Length", Buffer.byteLength(body))
      response.writeHead(status)
      response.end(body)
    }

    // This endpoint is intended for the native host, not direct browser access.
    if (request.headers.host !== `127.0.0.1:${port}` || request.headers.origin !== undefined ||
      !["127.0.0.1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "")) {
      reply(403, { error: "Request denied" })
      return
    }
    if (!matches(request.headers.authorization ?? "", `Bearer ${secret}`)) {
      reply(401, { error: "Unauthorized" })
      return
    }
    if (request.method === "GET" && request.url === "/credentials") {
      reply(200, { credential: desktopAuth.credential() })
      return
    }
    if (request.method === "POST" && ["/graphql", "/projects/grant", "/local-tasks/preview", "/local-tasks/start", "/preferences/import-preview", "/computer/link-preview", "/computer/link-approve"].includes(request.url ?? "")) {
      if (request.headers["content-type"] !== "application/json") {
        reply(415, { errors: [{ message: "Expected application/json" }] })
        return
      }
      void (async () => {
        try {
          let size = 0
          const chunks: Buffer[] = []
          for await (const chunk of request) {
            const bytes = Buffer.from(chunk)
            size += bytes.length
            if (size > (request.url === "/graphql" ? 8 * 1024 * 1024 : 65_536)) { reply(413, { errors: [{ message: "Request too large" }] }); return }
            chunks.push(bytes)
          }
          const input: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"))
          if (request.url === "/computer/link-preview" || request.url === "/computer/link-approve") {
            try { reply(200, request.url.endsWith("preview") ? await desktopComputerLink.preview(input) : await desktopComputerLink.approve(input)) }
            catch { reply(409, { error: "Computer connection request expired or was denied" }) }
            return
          }
          if (request.url === "/preferences/import-preview") {
            try { reply(200, await desktopPreferences.previewImport(input)) }
            catch { reply(409, { error: "This legacy model is unsupported or preferences are unavailable" }) }
            return
          }
          if (request.url === "/local-tasks/preview" || request.url === "/local-tasks/start") {
            try {
              reply(200, request.url === "/local-tasks/preview" ? await desktopLocalApprovals.preview(input) : await desktopLocalApprovals.start(input))
            } catch { reply(409, { error: "Local task requires a current project grant, login, and reviewed preview" }) }
            return
          }
          if (request.url === "/projects/grant") {
            if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("path" in input) || typeof input.path !== "string" || input.path.length > 4096) {
              reply(400, { error: "Invalid project grant" })
              return
            }
            try { reply(200, { project: await desktopWorkspaces.grant(input.path) }) }
            catch { reply(409, { error: "Could not open this project" }) }
            return
          }
          reply(200, await executeDesktopGraphql(input, { listSessions: options.listSessions }))
        } catch {
          if (!response.headersSent) reply(400, { errors: [{ message: "Invalid GraphQL request" }] })
        }
      })()
      return
    }
    if (request.method === "GET" && request.url === "/sessions") {
      void (options.listSessions ?? listDesktopSessions)().then(
        (result) => reply(200, result),
        () => reply(503, { error: "Nova sessions unavailable" }),
      )
      return
    }
    const sessionMatch = request.method === "GET" ? request.url?.match(/^\/sessions\/([A-Za-z0-9_-]{1,128})$/) : null
    if (sessionMatch?.[1]) {
      void readDesktopSession(sessionMatch[1]).then(
        (result) => reply(200, result),
        () => reply(503, { error: "Nova conversation unavailable" }),
      )
      return
    }
    if (request.method !== "GET" || request.url !== "/health") {
      reply(404, { error: "Not found" })
      return
    }
    reply(200, { service: "supercode-nova-desktop", protocolVersion: PROTOCOL_VERSION, status: "ready", instanceId })
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000
  server.maxConnections = 16
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Desktop service could not listen")
  port = address.port
  return {
    port,
    protocolVersion: PROTOCOL_VERSION,
    close: async () => {
      await desktopComputer.stop()
      desktopTurns.disconnect()
      desktopLocalTasks.close()
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    },
  }
}
