import { expect, test } from "bun:test"
import { chmod, mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"

import { discoverLocalAgents, findLocalAgentExecutable } from "./local-agents"

test("discovers installed executables without running them or searching relative PATH entries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nova-agents-"))
  try {
    const codex = join(directory, "codex")
    await writeFile(codex, "not an executable program")
    await chmod(codex, 0o755)
    await mkdir(join(directory, "claude"))
    await writeFile(join(directory, "gemini"), "not executable", { mode: 0o644 })
    expect(await discoverLocalAgents([".", directory, directory].join(delimiter))).toEqual([{ id: "codex", label: "Codex" }])
    expect(await discoverLocalAgents("")).toEqual([])
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("discovers Cursor's agent executable, ignores the editor launcher, and follows installed symlinks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nova-cursor-discovery-"))
  try {
    await writeFile(join(directory, "cursor"), "editor launcher", { mode: 0o755 })
    expect(await discoverLocalAgents(directory)).toEqual([])
    const target = join(directory, "installed-cursor")
    const installed = join(directory, "cursor-agent")
    await writeFile(target, "not executed during discovery", { mode: 0o755 })
    await symlink(target, installed)
    expect(await findLocalAgentExecutable("cursor-agent", directory)).toBe(installed)
    expect(await discoverLocalAgents(directory)).toEqual([{ id: "cursor-agent", label: "Cursor Agent" }])
  } finally { await rm(directory, { recursive: true, force: true }) }
})
