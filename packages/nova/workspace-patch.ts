import { z } from "zod"

export const workspacePatchPathSchema = z.string().min(1).max(256).refine((path) =>
  !path.startsWith("/") && !/[\\:\x00-\x1f\x7f]/.test(path) &&
  path.split("/").every((part) => Boolean(part) && part !== "." && part !== ".." && part.toLowerCase() !== ".git" &&
    !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)),
  "Use a portable relative file path outside Git metadata",
)
const textSchema = z.string().max(32_000).refine((text) => !text.includes("\0") && new TextEncoder().encode(text).length <= 32_000, "Use text files up to 32,000 UTF-8 bytes")
export const workspacePatchChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), path: workspacePatchPathSchema, content: textSchema }).strict(),
  z.object({ action: z.literal("update"), path: workspacePatchPathSchema, content: textSchema }).strict(),
  z.object({ action: z.literal("delete"), path: workspacePatchPathSchema }).strict(),
])
export const workspacePatchChangesSchema = z.array(workspacePatchChangeSchema).min(1).max(8).superRefine((changes, context) => {
  const paths = changes.map((change) => change.path.normalize("NFC").toLowerCase())
  if (new Set(paths).size !== paths.length || paths.some((path) => paths.some((other) => other.startsWith(`${path}/`)))) {
    context.addIssue({ code: "custom", message: "Patch paths must be unique and cannot contain another selected path" })
  }
  if (changes.reduce((size, change) => size + ("content" in change ? new TextEncoder().encode(change.content).length : 0), 0) > 24_000) {
    context.addIssue({ code: "custom", message: "A patch can contain at most 24,000 UTF-8 bytes of replacement text" })
  }
})
export type WorkspacePatchChange = z.infer<typeof workspacePatchChangeSchema>
export type WorkspacePatchFile = { action: WorkspacePatchChange["action"]; path: string; before: string | null; after: string | null; mode: "100644" | "100755" }
export type WorkspacePatchPreview = { id: string; workspaceId: string; expiresAt: string; diff: string; files: WorkspacePatchFile[]; hash: string }
export type WorkspacePatchRecovery = { id: string; state: "applying" | "uncertain"; paths: string[] }

/** An agent proposal is untrusted until a workspace preview verifies it. */
export const workspacePatchProposalSchema = z.object({
  changes: workspacePatchChangesSchema,
}).strict()

export function parseWorkspacePatchProposal(text: string): WorkspacePatchChange[] {
  if (new TextEncoder().encode(text).length > 64_000) throw new Error("Proposal exceeds 64,000 UTF-8 bytes")
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new Error("Proposal must be a JSON object") }
  return workspacePatchProposalSchema.parse(value).changes
}

/** Accept only a complete JSON reply or one unambiguous fenced JSON block. */
export function findWorkspacePatchProposal(text: string): string | null {
  if (new TextEncoder().encode(text).length > 2_100_000) return null
  const trimmed = text.trim()
  const blocks = [...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```/gi)]
  const candidates = blocks.length ? blocks.map((match) => match[1]!) : [trimmed]
  if (candidates.length !== 1) return null
  try { parseWorkspacePatchProposal(candidates[0]!); return candidates[0]! } catch { return null }
}
