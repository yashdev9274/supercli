import { randomBytes } from "node:crypto"
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises"
import { resolve } from "node:path"

// Run with either the built executable or one copied out of a production app bundle.
const executable = process.argv[2]
if (!executable) throw new Error("Pass the packaged nova-service executable")
const assets = process.argv[3] ?? resolve(import.meta.dir, "../dist")
const port = Number(process.env.NOVA_SMOKE_PORT ?? 47839)
const origin = `http://127.0.0.1:${port}`
const secret = randomBytes(32).toString("base64url")
const testHome = await mkdtemp("/private/tmp/nova-packaged-smoke-")
const workspace = resolve(testHome, "workspace")
await mkdir(workspace)
const localBin = resolve(testHome, ".local/bin")
await mkdir(localBin, { recursive: true })
await writeFile(resolve(localBin, "cursor-agent"), `#!/bin/sh
printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"NOVA_CURSOR_SMOKE_OK"}]}}' '{"type":"result","subtype":"success","result":"NOVA_CURSOR_SMOKE_OK"}'
`, { mode: 0o755 })
await writeFile(resolve(workspace, "hello.txt"), "original\n")
for (const args of [["init", "--quiet", workspace], ["-C", workspace, "add", "hello.txt"], ["-C", workspace, "-c", "user.name=Nova Smoke", "-c", "user.email=nova-smoke@example.invalid", "-c", "commit.gpgSign=false", "commit", "--quiet", "-m", "fixture"]]) {
  const result = Bun.spawnSync(["/usr/bin/git", ...args], { env: { PATH: "/usr/bin:/bin", HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error("Could not prepare isolated Git fixture")
}
const codex = resolve(process.argv[4] ?? resolve(import.meta.dir, "../src-tauri/native/codex/bin/codex"))
const child = Bun.spawn([resolve(executable)], { cwd: "/private/tmp", stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin", HOME: testHome, NOVA_CODEX_EXECUTABLE: codex } })
try {
  child.stdin.write(JSON.stringify({ secret, assets: resolve(assets), port }) + "\n")
  const reader = child.stdout.getReader()
  const first = await Promise.race([reader.read(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Readiness timed out")), 15000).unref())])
  if (first.done) throw new Error(`Service exited before readiness: ${await new Response(child.stderr).text()}`)
  const ready = JSON.parse(new TextDecoder().decode(first.value))
  if (ready.type !== "ready" || ready.protocolVersion !== 1 || ready.port !== port) throw new Error("Invalid service readiness")
  reader.releaseLock()
  const denied = await fetch(`${origin}/desktop/health`)
  if (denied.status !== 401) throw new Error("Unauthenticated service access was allowed")
  const response = await fetch(`${origin}/bootstrap?key=${secret}`, { redirect: "manual" })
  const cookie = response.headers.get("set-cookie")?.split(";")[0]
  if (response.status !== 303 || !cookie) throw new Error("Bootstrap failed")
  const health = await fetch(`${origin}/desktop/health`, { headers: { Cookie: cookie } })
  if (!(await health.json()).status) throw new Error("Health check failed")
  const agents = await fetch(`${origin}/desktop/local-agents`, { headers: { Cookie: cookie } })
  if (!agents.headers.get("content-type")?.includes("application/json") || !(await agents.json()).agents?.some((agent: { id: string }) => agent.id === "cursor-agent")) throw new Error("Packaged Cursor discovery unavailable")
  const cursor = await fetch(`${origin}/desktop/agent-turn`, { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ provider: "cursor-agent", content: "Smoke test" }) })
  const cursorEvents = (await cursor.text()).trim().split("\n").map(line => JSON.parse(line))
  if (!cursor.ok || cursorEvents.filter(event => event.type === "text").map(event => event.content).join("") !== "NOVA_CURSOR_SMOKE_OK" || cursorEvents.at(-1)?.reason !== "completed") throw new Error("Packaged Cursor turn without folder selection or Codex pairing failed")
  const index = await fetch(`${origin}/app`, { headers: { Cookie: cookie } })
  const html = await index.text()
  if (!html.includes('<div id="root">') || !html.includes("/assets/")) throw new Error("Bundled UI not served")
  const asset = html.match(/src="([^\"]+\.js)"/)?.[1]
  if (!asset || !(await fetch(origin + asset, { headers: { Cookie: cookie } })).ok) throw new Error("Bundled JS unavailable")
  const workspaceResponse = await fetch(`${origin}/desktop/workspace/projects`, { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body: "{}" })
  if (!workspaceResponse.ok || !Array.isArray((await workspaceResponse.json()).projects)) throw new Error("Packaged CLI workspace engine unavailable")
  const nativeGrant = await fetch(`${origin}/native/grant`, { method: "POST", headers: { "x-nova-native": secret, "Content-Type": "application/json" }, body: JSON.stringify({ path: workspace }) })
  if (!nativeGrant.ok) throw new Error("Native project grant failed")
  const git = async (path: string, input: unknown) => {
    const result = await fetch(`${origin}/desktop/workspace${path}`, { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(input) })
    if (!result.ok) throw new Error(`Packaged workspace operation failed: ${path}`)
    return result.json()
  }
  const projects = await git("/projects", {})
  const project = projects.projects[0]
  if (!project?.isGit) throw new Error("Native grant did not reach the Git engine")
  const branches = await git("/branches", { projectId: project.id })
  const created = await git("/create", { projectId: project.id, threadId: "nova-packaged-smoke", sourceRef: branches.branches.find((branch: { current: boolean }) => branch.current).ref, mode: "worktree", newBranch: "nova-smoke" })
  const workspaceId = created.workspace.id
  await git("/write", { workspaceId, path: "hello.txt", content: "changed in worktree\n" })
  const read = await git("/read", { workspaceId, path: "hello.txt" })
  if (read.content !== "changed in worktree\n" || await readFile(resolve(workspace, "hello.txt"), "utf8") !== "original\n") throw new Error("Packaged worktree isolation failed")
  const localCodex = await fetch(`${origin}/native/codex`, { method: "POST", headers: { "x-nova-native": secret, "Content-Type": "application/json" }, body: JSON.stringify({ path: workspace }) })
  if (!localCodex.ok) throw new Error("Packaged local Codex runtime did not start")
  const local = await localCodex.json()
  if (!Number.isInteger(local.port) || typeof local.code !== "string") throw new Error("Packaged Codex companion did not become ready")
  const paired = await fetch(`http://127.0.0.1:${local.port}/pair`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ code: local.code, confirm: true }) })
  if (!paired.ok) throw new Error("Packaged Codex pairing failed")
  const auth = await paired.json()
  const status = await fetch(`http://127.0.0.1:${local.port}/status`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", Authorization: `Bearer ${auth.token}` }, body: "{}" })
  const account = await status.json()
  if (!status.ok || account.profile !== "isolated" || account.account !== null) throw new Error("Codex account isolation check failed")
  child.stdin.end()
  const code = await Promise.race([child.exited, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Parent EOF shutdown timed out")), 5000).unref())])
  if (code !== 0) throw new Error("Service shutdown failed")
  console.log("PASS: packaged service readiness, capability auth, bundled UI/assets, real CLI Git worktree/read/write isolation, packaged Codex RPC/account isolation, parent EOF shutdown; no checkout/Bun required")
} finally { child.kill(); await rm(testHome, { recursive: true, force: true }) }
