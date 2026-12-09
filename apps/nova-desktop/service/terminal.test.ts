import { describe, expect, test } from "bun:test"
import { terminalRequestSchema } from "./terminal"

describe("terminal request schema", () => {
  test("requires exactly one target", () => {
    expect(terminalRequestSchema.safeParse({}).success).toBe(false)
    expect(terminalRequestSchema.safeParse({ workspaceId: "ws-1", folderId: crypto.randomUUID() }).success).toBe(false)
    expect(terminalRequestSchema.safeParse({ workspaceId: "ws-1" }).success).toBe(true)
    expect(terminalRequestSchema.safeParse({ folderId: crypto.randomUUID() }).success).toBe(true)
    expect(terminalRequestSchema.safeParse({ workspaceId: "ws-1", path: "/etc" }).success).toBe(false)
  })
})
