import { createHash } from "node:crypto"
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// Pinned upstream release assets; never download or install software at runtime.
// https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.62.1
const VERSION = "0.62.1"
export function computerArtifact(target: string): { name: string; sha256: string; binary: string } {
  if (["aarch64-apple-darwin", "x86_64-apple-darwin"].includes(target)) return {
    name: `cua-driver-rs-${VERSION}-darwin-universal-binary.tar.gz`,
    sha256: "05ed121a1c57c83c8af22914e93ea02b1795e5d971b6761deaf6d6edb951f5f8",
    binary: "cua-driver",
  }
  if (target === "x86_64-pc-windows-msvc") return {
    name: `cua-driver-rs-${VERSION}-windows-x86_64-binary.zip`,
    sha256: "6fce4254c42dfbf1cbd2d03340da259c5e3cd0d31254907322629c2d89675d9d",
    binary: "cua-driver.exe",
  }
  throw new Error(`Unsupported computer runtime target: ${target}`)
}

export function verifyComputerArchive(bytes: Uint8Array, expected: string): void {
  if (createHash("sha256").update(bytes).digest("hex") !== expected) throw new Error("Computer runtime checksum mismatch")
}

async function run(command: string, args: string[]): Promise<void> {
  const child = Bun.spawn([command, ...args], { stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`Computer runtime ${command} failed`)
}

async function provision(): Promise<void> {
  const host = Bun.spawnSync(["rustc", "--print", "host-tuple"])
  if (host.exitCode !== 0) throw new Error("Rust is required to select the desktop target")
  const target = process.argv[2] ?? host.stdout.toString().trim()
  const artifact = computerArtifact(target)
  const base = resolve(dirname(fileURLToPath(import.meta.url)), "../src-tauri/resources")
  await mkdir(base, { recursive: true })
  const temporary = await mkdtemp(join(tmpdir(), "nova-computer-"))
  try {
    let bytes: Uint8Array
    if (process.env.NOVA_CUA_ARCHIVE) {
      bytes = await readFile(process.env.NOVA_CUA_ARCHIVE)
    } else {
      const response = await fetch(`https://github.com/trycua/cua/releases/download/cua-driver-rs-v${VERSION}/${artifact.name}`)
      if (!response.ok) throw new Error(`Could not download computer runtime: ${response.status}`)
      bytes = new Uint8Array(await response.arrayBuffer())
    }
    verifyComputerArchive(bytes, artifact.sha256)
    const archive = join(temporary, artifact.name)
    await writeFile(archive, bytes)
    const extracted = join(temporary, "runtime")
    await mkdir(extracted)
    await run("tar", ["-xf", archive, "-C", extracted])
    const binary = join(extracted, artifact.binary)
    await chmod(binary, 0o755)
    if (target.endsWith("apple-darwin")) {
      if (process.platform !== "darwin") throw new Error("Provision the macOS runtime on a Mac so it can be signed")
      await run("codesign", ["--force", "--identifier", "ai.supercode.nova.desktop.computer", "--sign", process.env.APPLE_SIGNING_IDENTITY ?? "-", binary])
    }
    // Replace only the generated runtime directory after download verification.
    const destination = join(base, "cua-driver")
    await rm(destination, { recursive: true, force: true })
    await cp(extracted, destination, { recursive: true })
    process.stdout.write(`Bundled computer runtime ${VERSION} for ${target}\n`)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

if (import.meta.main) await provision()
