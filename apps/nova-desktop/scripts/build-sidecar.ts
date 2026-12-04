import { mkdir, copyFile, cp, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { resolve, join } from "node:path"

const root = resolve(import.meta.dir, "..")
const rust = Bun.spawnSync(["rustc", "-vV"], { stdout: "pipe" })
const triple = rust.stdout.toString().match(/^host: (.+)$/m)?.[1]
if (!triple || rust.exitCode !== 0) throw new Error("Rust host toolchain is required")
await mkdir(resolve(root, "src-tauri/binaries"), { recursive: true })
const output = resolve(root, `src-tauri/binaries/nova-service-${triple}${process.platform === "win32" ? ".exe" : ""}`)
const result = Bun.spawnSync([process.execPath, "build", "--compile", "--minify", "--target=bun", resolve(root, "service/main.ts"), "--outfile", output], { cwd: root, stdout: "inherit", stderr: "inherit" })
if (result.exitCode !== 0) throw new Error("Sidecar compilation failed")
console.log(`Built ${output}`)

// Freeze the installed, version-checked native driver into the app; never resolve PATH at runtime.
const driver = process.env.NOVA_CUA_DRIVER ?? join(homedir(), ".local/bin/cua-driver")
const version = Bun.spawnSync([driver, "--version"], { stdout: "pipe", stderr: "pipe" })
if (version.exitCode !== 0 || version.stdout.toString().trim() !== "cua-driver 0.62.1") throw new Error("Packaging requires Cua Driver 0.62.1; set NOVA_CUA_DRIVER to the verified executable")
await copyFile(driver, resolve(root, `src-tauri/binaries/cua-driver-${triple}${process.platform === "win32" ? ".exe" : ""}`))

const platformPackage = `codex-${process.platform}-${process.arch}`
// Bun hoists optional platform packages next to the parent; resolve through the package first.
const requireCodex = createRequire(import.meta.resolve("@openai/codex/package.json"))
const resolvedPlatform = requireCodex.resolve(`@openai/${platformPackage}/package.json`)
const vendorRoot = resolve(resolve(resolvedPlatform, ".."), `vendor/${triple}`)
await cp(vendorRoot, resolve(root, "src-tauri/native/codex"), { recursive: true, force: true })

const sha256 = async (path: string) => createHash("sha256").update(await readFile(path)).digest("hex")
await writeFile(resolve(root, "src-tauri/native/runtime-manifest.json"), JSON.stringify({
  protocolVersion: 1, target: triple, bun: Bun.version,
  codex: { version: "0.173.0", sha256: await sha256(resolve(vendorRoot, "bin/codex")) },
  cua: { version: "0.62.1", sha256: await sha256(driver) },
}, null, 2) + "\n")
