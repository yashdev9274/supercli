import { mkdir } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..")
if (Bun.semver.order(Bun.version, "1.4.5") < 0) throw new Error("Standalone Nova sidecar builds require Bun 1.4.5 or newer")
const requested = process.argv[2]
const host = Bun.spawnSync(["rustc", "--print", "host-tuple"])
if (host.exitCode !== 0) throw new Error("Rust is required to select the sidecar architecture")
const triple = requested ?? host.stdout.toString().trim()
const targets: Record<string, string> = {
  "aarch64-apple-darwin": "bun-darwin-arm64",
  "x86_64-apple-darwin": "bun-darwin-x64",
  "x86_64-pc-windows-msvc": "bun-windows-x64",
}
const target = targets[triple]
if (!target) throw new Error(`Unsupported Nova sidecar target: ${triple}`)
const output = resolve(root, `apps/nova-desktop/src-tauri/binaries/nova-service-${triple}${triple.includes("windows") ? ".exe" : ""}`)
await mkdir(dirname(output), { recursive: true })
const child = Bun.spawn([
  process.execPath, "build", "--compile", `--target=${target}`,
  "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
  "--no-compile-autoload-tsconfig", "--no-compile-autoload-package-json",
  "--env=disable", "--outfile", output,
  "apps/supercode-cli/server/src/nova/desktop-main.ts",
], { cwd: root, stdout: "inherit", stderr: "inherit" })
if (await child.exited !== 0) throw new Error("Nova sidecar compilation failed")
process.stdout.write(`Built ${triple} sidecar\n`)
