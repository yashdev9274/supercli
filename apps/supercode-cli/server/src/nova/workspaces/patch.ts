import { createHash } from "node:crypto"
import type { WorkspacePatchFile } from "@super/nova/workspace-patch"

function lines(text: string): string[] {
  if (!text) return []
  const result = text.split("\n")
  if (text.endsWith("\n")) result.pop()
  return result
}

/** Full-file hunks keep the exact reviewed context, including CRLF and final newlines. */
export function workspacePatchDiff(files: WorkspacePatchFile[], algorithm: "sha1" | "sha256" = "sha1"): string {
  return files.map((file) => {
    const before = file.before ?? ""
    const after = file.after ?? ""
    const oldLines = lines(before)
    const newLines = lines(after)
    const oldPath = JSON.stringify(`a/${file.path}`)
    const newPath = JSON.stringify(`b/${file.path}`)
    const result = [`diff --git ${oldPath} ${newPath}`]
    if (file.action === "create") result.push(`new file mode ${file.mode}`)
    if (file.action === "delete") result.push(`deleted file mode ${file.mode}`)
    if (!oldLines.length && !newLines.length) {
      const empty = createHash(algorithm).update("blob 0\0").digest("hex")
      result.push(`index ${file.action === "create" ? "0".repeat(empty.length) : empty}..${file.action === "delete" ? "0".repeat(empty.length) : empty}`)
    } else {
      result.push(`--- ${file.action === "create" ? "/dev/null" : oldPath}`, `+++ ${file.action === "delete" ? "/dev/null" : newPath}`,
        `@@ -${oldLines.length ? 1 : 0},${oldLines.length} +${newLines.length ? 1 : 0},${newLines.length} @@`)
      for (const [text, content, prefix] of [[before, oldLines, "-"], [after, newLines, "+"]] as const) {
        result.push(...content.map((line) => prefix + line))
        if (text && !text.endsWith("\n")) result.push("\\ No newline at end of file")
      }
    }
    return result.join("\n") + "\n"
  }).join("")
}
