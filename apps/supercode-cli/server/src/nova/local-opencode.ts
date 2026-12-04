import { execFile } from "node:child_process"
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { localOpenCodeCatalogSchema, type LocalOpenCodeCatalog } from "@super/nova/local-opencode"
import { localAgentPath } from "./local-agents"

const exec = promisify(execFile)
export function parseOpenCodeModels(output: string): LocalOpenCodeCatalog["models"] {
  const models: LocalOpenCodeCatalog["models"] = []
  for (const block of output.split(/(?=^[^\s{}]+\/[^\s{}]+\r?\n\{)/m)) {
    const start = block.indexOf("\n{")
    if (start < 0) continue
    try {
      const model = JSON.parse(block.slice(start + 1))
      if (typeof model.id !== "string" || typeof model.providerID !== "string" || model.status === "deprecated") continue
      if (!/^[a-zA-Z0-9._:/-]+$/.test(`${model.providerID}/${model.id}`)) continue
      models.push({ id: `${model.providerID}/${model.id}`, label: typeof model.name === "string" ? model.name : model.id, provider: model.providerID, free: model.cost?.input === 0 && model.cost?.output === 0 })
    } catch { /* Ignore malformed records, never return raw CLI metadata. */ }
  }
  return localOpenCodeCatalogSchema.shape.models.parse(models)
}

let cached: { at: number; value: LocalOpenCodeCatalog } | undefined
let pending: Promise<LocalOpenCodeCatalog> | undefined
export async function readLocalOpenCodeCatalog(): Promise<LocalOpenCodeCatalog> {
  if (cached && Date.now() - cached.at < 60000) return cached.value
  if (pending) return pending
  pending = (async () => {
    const { stdout } = await exec("opencode", ["models", "--verbose"], { cwd: homedir(), env: { ...process.env, PATH: localAgentPath() }, timeout: 25000, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
    const models = parseOpenCodeModels(stdout)
    let subscription: LocalOpenCodeCatalog["subscription"] = "unavailable"
    let message = "Catalog loaded from local OpenCode. Model access depends on your provider sign-in. Subscription tier is not reported."
    // Only the OpenCode key is used against the fixed, documented OpenCode usage endpoint.
    // Credentials and raw responses never cross the local bridge.
    let key = process.env.OPENCODE_API_KEY
    try {
      const path = join(process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "opencode/auth.json")
      if ((await stat(path)).size <= 262144) {
        const auth = JSON.parse(await readFile(path, "utf8"))
        const credential = auth["opencode-go"] ?? auth.opencode
        if (credential?.type === "api" && typeof credential.key === "string") key = credential.key
      }
    } catch { /* Free models do not require saved credentials. */ }
    if (key && !/[\r\n]/.test(key)) {
      try {
        const response = await fetch("https://opencode.ai/inference/go/v1/usage", { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(8000) })
        if (response.ok) {
          const body = await response.text()
          if (body.length <= 100000 && JSON.parse(body)?.usage) {
            subscription = "active"
            message = "OpenCode Go subscription coverage verified. Exact tier is not reported by the usage API."
          }
        } else if (response.status === 403) { subscription = "not-covered"; message = "This OpenCode key has no Go coverage. Free and separately billed models may still be available." }
        else if (response.status === 401) { message = "OpenCode rejected the saved key. Check its expiry and replace it in OpenCode Console before using account models."; await response.body?.cancel() }
        else await response.body?.cancel()
      } catch { /* A failed account check must not hide the free catalog. */ }
    }
    const value = localOpenCodeCatalogSchema.parse({ models, subscription, plan: null, message })
    cached = { at: Date.now(), value }
    return value
  })().finally(() => { pending = undefined })
  return pending
}

export function parseOpenCodeEvent(line: string): { text?: string; error?: string } {
  const event = JSON.parse(line)
  if (event.type === "error") {
    const expired = typeof event.error?.data?.message === "string" && /key.*expired/i.test(event.error.data.message)
    return { error: expired ? "OpenCode API key expired. Create a replacement key in OpenCode Console and update your local OpenCode connection." : "OpenCode rejected this request. Check your CLI sign-in, model access, and usage limits." }
  }
  return event.type === "text" && typeof event.part?.text === "string" ? { text: event.part.text } : {}
}
