import { expect, test } from "bun:test"

import { readSelectedAttachments } from "./attachments"

test("reads explicitly selected UTF-8 text and images in hosted-compatible shapes", async () => {
  const files = await readSelectedAttachments([new File(["é"], "hello.txt"), new File([new Uint8Array([137, 80, 78, 71])], "picture.png", { type: "image/png" })])
  expect(files[0]).toMatchObject({ kind: "text", name: "hello.txt", mediaType: "text/plain", size: 2, text: "é" })
  expect(files[1]).toMatchObject({ kind: "image", name: "picture.png", mediaType: "image/png", size: 4, dataBase64: "iVBORw==" })
  expect(new Set(files.map((file) => file.id)).size).toBe(2)
})

test("file selection is atomic and rejects unsupported or binary text", async () => {
  for (const file of [new File(["a"], "a.pdf"), new File([""], "empty.txt"), new File(["\0"], "binary.txt"), new File([new Uint8Array([255])], "invalid.txt"), new File(["a".repeat(120_001)], "long.txt")]) {
    await expect(readSelectedAttachments([file])).rejects.toThrow()
  }
  const existing = await readSelectedAttachments([new File(["keep"], "keep.txt")])
  await expect(readSelectedAttachments([new File(["bad"], "no.exe")], existing)).rejects.toThrow()
  expect(existing).toHaveLength(1)
})

test("checks count and byte limits before any file read", async () => {
  let reads = 0
  const file = { name: "large.png", type: "image/png", size: 2 * 1024 * 1024 + 1, arrayBuffer: async () => { reads++; return new ArrayBuffer(0) } } as File
  await expect(readSelectedAttachments([file])).rejects.toThrow("2 MiB")
  await expect(readSelectedAttachments(Array(17).fill(file))).rejects.toThrow("16")
  await expect(readSelectedAttachments(Array(3).fill(file))).rejects.toThrow("5 MiB")
  expect(reads).toBe(0)
})

test("keeps UTF-8 byte order marks and strips directory names", async () => {
  const [file] = await readSelectedAttachments([new File(["\ufeffhello"], "../hello.txt")])
  expect(file).toMatchObject({ name: "hello.txt", text: "\ufeffhello", size: 8 })
})
