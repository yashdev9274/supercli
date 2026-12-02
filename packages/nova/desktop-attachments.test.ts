import { expect, test } from "bun:test"

import { desktopTurnSchema, desktopUserAttachmentsSchema } from "./desktop"

const text = { id: "selected-1", name: "notes.txt", kind: "text", mediaType: "text/plain", size: 2, text: "é" }
const image = { id: "selected-2", name: "photo.png", kind: "image", mediaType: "image/png", size: 4, dataBase64: "iVBORw==" }

test("user-picked text and images do not require a workspace", () => {
  expect(desktopTurnSchema.safeParse({ content: "Explain these", clientMessageId: "m1", model: "deepseek-v4-flash", userAttachments: [text, image] }).success).toBe(true)
  expect(desktopTurnSchema.safeParse({ content: "Explain these", clientMessageId: "m1", model: "deepseek-v4-flash", localAttachments: [text] }).success).toBe(false)
})

test("attachment contracts enforce body size, text limits and image encoding", () => {
  for (const file of [{ ...text, size: 1 }, { ...text, text: "\0é", size: 3 }, { ...text, text: "a".repeat(120_001), size: 120_001 }, { ...image, size: 3 }, { ...image, dataBase64: "invalid" }, { ...image, mediaType: "image/svg+xml" }, { ...image, dataBase64: "data:image/png;base64,iVBORw==" }, { ...text, name: "../notes.txt" }, { ...text, dataBase64: "YQ==" }]) {
    expect(desktopUserAttachmentsSchema.safeParse([file]).success).toBe(false)
  }
})

test("attachment contracts bound counts, combined bytes and IDs", () => {
  expect(desktopUserAttachmentsSchema.safeParse([text, text]).success).toBe(false)
  expect(desktopUserAttachmentsSchema.safeParse(Array.from({ length: 17 }, (_, index) => ({ ...text, id: `file-${index}` }))).success).toBe(false)
  const dataBase64 = "AAAA".repeat(699_050) + "AAA="
  expect(desktopUserAttachmentsSchema.safeParse(Array.from({ length: 3 }, (_, index) => ({ ...image, id: `image-${index}`, size: 2 * 1024 * 1024, dataBase64 }))).success).toBe(false)
  expect(desktopUserAttachmentsSchema.safeParse([{ ...image, size: 2 * 1024 * 1024, dataBase64 }]).success).toBe(true)
})
