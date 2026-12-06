import { expect, spyOn, test } from "bun:test"

import { directory, restoreFolderHandle, serializeFolderHandle } from "./folder-handles"

test("desktop handles persist as cloneable grant descriptors and restore working readers", async () => {
  const original = directory("native-grant", "Super CLI")
  expect(() => structuredClone(original)).toThrow()
  const saved = structuredClone(serializeFolderHandle(original))
  expect(saved).toEqual({ id: "native-grant", name: "Super CLI" })

  const calls: unknown[] = []
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const input = JSON.parse(init?.body as string)
    calls.push(input)
    return input.path === "" ? Response.json([{ name: "hello.txt", kind: "file" }]) : new Response("hello")
  }, { preconnect: globalThis.fetch.preconnect }))
  try {
    const restored = await restoreFolderHandle(saved) as {
      values: () => AsyncIterable<{ name: string; getFile: () => Promise<File> }>
    }
    for await (const entry of restored.values()) {
      expect(entry.name).toBe("hello.txt")
      expect(await (await entry.getFile()).text()).toBe("hello")
    }
    expect(calls).toContainEqual({ id: "native-grant", path: "hello.txt" })
  } finally {
    fetchMock.mockRestore()
  }
})

test("unknown or revoked descriptors cannot restore folder access", async () => {
  expect(serializeFolderHandle({ kind: "directory", name: "ungranted" })).toBeUndefined()
  expect(await restoreFolderHandle({ path: "/arbitrary/path" })).toBeNull()
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => Response.json({ error: "Invalid folder path" }, { status: 400 }), { preconnect: globalThis.fetch.preconnect }))
  try {
    await expect(restoreFolderHandle({ id: "revoked", name: "Super CLI" })).rejects.toThrow("Invalid folder path")
  } finally {
    fetchMock.mockRestore()
  }
})
