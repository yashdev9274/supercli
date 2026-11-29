import { randomBytes } from "node:crypto"
import { join, resolve } from "node:path"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"

const path = process.argv[2]
if (!path) throw new Error("Pass the compiled Nova sidecar path")
const secret = randomBytes(32).toString("hex")
const scratch = await mkdtemp(join(tmpdir(), "nova-sidecar-smoke-"))
const startedAt = performance.now()
const child = Bun.spawn([resolve(path)], { stdin: "pipe", stdout: "pipe", stderr: "pipe", cwd: scratch, env: { ...process.env, PATH: "" } })
const timeout = setTimeout(() => child.kill(), 20_000)
try {
  child.stdin.write(`${JSON.stringify({ secret, credential: null })}\n`)
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let line = ""
  while (!line.includes("\n")) {
    const { value, done } = await reader.read()
    if (done) throw new Error("Sidecar exited before readiness")
    line += decoder.decode(value, { stream: true })
    if (line.length > 4096) throw new Error("Sidecar readiness exceeds limits")
  }
  const ready = JSON.parse(line.slice(0, line.indexOf("\n")))
  if (ready.type !== "ready" || ready.protocolVersion !== 1 || !Number.isInteger(ready.port)) throw new Error("Invalid sidecar readiness")
  reader.releaseLock()
  const origin = `http://127.0.0.1:${ready.port}`
  const health = await fetch(`${origin}/health`, { headers: { Authorization: `Bearer ${secret}` } })
  if ((await health.json() as { status: string }).status !== "ready") throw new Error("Sidecar did not become healthy")
  const denied = await fetch(`${origin}/health`)
  if (denied.status !== 401) throw new Error("Sidecar accepted an unauthenticated request")
  const response = await fetch(`${origin}/graphql`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify({ query: "{ account { signedIn } projects { id } }" }) })
  const result = await response.json() as { data?: { account: { signedIn: boolean }; projects: unknown[] }; errors?: unknown[] }
  if (result.errors || result.data?.account.signedIn !== false || result.data.projects.length) throw new Error("Unexpected sidecar initial state")
  child.stdin.end()
  if (await child.exited !== 0) throw new Error("Sidecar did not shut down on parent-pipe closure")
  process.stdout.write(`Sidecar startup, authentication, GraphQL, and parent-exit cleanup passed (${Math.round(performance.now() - startedAt)} ms, empty PATH, outside checkout)\n`)
} finally { clearTimeout(timeout); child.kill(); await child.exited; await rm(scratch, { recursive: true, force: true }) }
