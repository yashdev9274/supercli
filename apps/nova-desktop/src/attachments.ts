import { DESKTOP_ATTACHMENT_LIMITS, desktopUserAttachmentsSchema, type DesktopUserAttachment } from "@super/nova/desktop"

const textExtensions = new Set("ts tsx js jsx mjs cjs json md mdx txt csv tsv yml yaml toml py go rs swift sh bash zsh css scss html htm sql prisma xml rb java kt vue svelte c h cpp hpp env gitignore dockerignore editorconfig svg graphql gql proto tf hcl log rtf".split(" "))
const imageTypes: Record<string, DesktopUserAttachment["mediaType"]> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", tif: "image/tiff", tiff: "image/tiff", heic: "image/heic", heif: "image/heif" }

export async function readSelectedAttachments(files: readonly File[], existing: readonly DesktopUserAttachment[] = []): Promise<DesktopUserAttachment[]> {
  if (files.length + existing.length > DESKTOP_ATTACHMENT_LIMITS.count) throw new Error("Choose at most 16 attachments")
  if (files.reduce((total, file) => total + file.size, existing.reduce((total, file) => total + file.size, 0)) > DESKTOP_ATTACHMENT_LIMITS.totalBytes) throw new Error("Attachments exceed 5 MiB total")
  const additions: DesktopUserAttachment[] = []
  for (const file of files) {
    if (!file.size || file.size > DESKTOP_ATTACHMENT_LIMITS.fileBytes) throw new Error(`${file.name}: choose a nonempty file up to 2 MiB`)
    const name = (file.name.replace(/\\/g, "/").split("/").pop()?.trim() || "file").replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 200)
    const extension = name.toLowerCase().split(".").pop() || ""
    const imageType = imageTypes[extension] || Object.values(imageTypes).find((type) => type === file.type.toLowerCase())
    const text = textExtensions.has(extension) || /^(dockerfile|makefile|license|readme)$/i.test(name) || file.type.startsWith("text/") || ["application/json", "application/xml", "application/javascript", "application/typescript"].includes(file.type)
    if (!imageType && !text) throw new Error(`${name}: only text and image files are supported`)
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.length !== file.size) throw new Error(`${name}: the file changed while reading`)
    const metadata = { id: crypto.randomUUID(), name, size: bytes.length }
    if (imageType && imageType !== "text/plain") {
      let binary = ""
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
      additions.push({ ...metadata, kind: "image", mediaType: imageType, dataBase64: btoa(binary) })
    } else {
      let contents: string
      try { contents = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) }
      catch { throw new Error(`${name}: choose a UTF-8 text file`) }
      if (!contents.trim() || contents.includes("\0") || contents.length > DESKTOP_ATTACHMENT_LIMITS.textCharacters) throw new Error(`${name}: choose nonempty text up to 120,000 characters without binary data`)
      additions.push({ ...metadata, kind: "text", mediaType: "text/plain", text: contents })
    }
  }
  return desktopUserAttachmentsSchema.parse([...existing, ...additions])
}
