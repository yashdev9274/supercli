import { expect, test } from "bun:test"

import { desktopSourceSchema, desktopTurnSchema, desktopWorktreeContextSchema } from "./desktop"

test("desktop sources enforce UTF-8 size, bounds and nonempty contents", () => {
  const file = { id: "f1", kind: "text", name: "README.md", mediaType: "text/plain", size: 2, text: "é" }
  expect(desktopSourceSchema.safeParse(file).success).toBe(true)
  expect(desktopSourceSchema.safeParse({ ...file, size: 1 }).success).toBe(false)
  expect(desktopSourceSchema.safeParse({ ...file, size: 1, text: " " }).success).toBe(false)
  expect(desktopSourceSchema.safeParse({ ...file, size: 32_001, text: "a".repeat(32_001) }).success).toBe(false)
})

test("desktop turn contracts reject traversal paths and unbound sources", () => {
  const context = { sourceRef: "", baseSha: "", paths: ["src/main.ts"] }
  expect(desktopWorktreeContextSchema.safeParse(context).success).toBe(true)
  for (const path of ["../secret", "/etc/passwd", "src/.GIT/config", "C:\\secret", "src//main.ts"]) {
    expect(desktopWorktreeContextSchema.safeParse({ ...context, paths: [path] }).success).toBe(false)
  }
  expect(desktopTurnSchema.safeParse({ content: "Hi", clientMessageId: "m1", model: "deepseek-v4-flash", localAttachments: [{ id: "f1", kind: "text", name: "a.txt", mediaType: "text/plain", text: "a", size: 1 }] }).success).toBe(false)
})
