const folderDescriptors = new WeakMap<object, { id: string; name: string }>()

async function folderRequest(op: string, id: string, path: string, content?: string) {
  const response = await fetch(`/desktop/folder/${op}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, path, content }) })
  if (!response.ok) throw new Error((await response.json()).error ?? "Folder access failed")
  return response
}
export function directory(id: string, name: string, path = ""): unknown {
  const child = (value: string) => {
    if (!value || value.includes("/") || value.includes("\\") || value === "." || value === "..") throw new Error("Invalid filename")
    return path ? `${path}/${value}` : value
  }
  const file = (value: string) => ({
    kind: "file", name: value,
    getFile: async () => new File([await (await folderRequest("read", id, child(value))).blob()], value),
    createWritable: async () => ({ write: async (content: string) => { await folderRequest("write", id, child(value), content) }, close: async () => {} }),
  })
  const handle = {
    kind: "directory", name,
    queryPermission: async () => "granted", requestPermission: async () => "granted",
    values: async function* () {
      const entries: Array<{ name: string; kind: string }> = await (await folderRequest("list", id, path)).json()
      for (const entry of entries) yield entry.kind === "directory" ? directory(id, entry.name, child(entry.name)) : file(entry.name)
    },
    getDirectoryHandle: async (value: string, options?: { create?: boolean }) => { if (options?.create) await folderRequest("mkdir", id, child(value)); return directory(id, value, child(value)) },
    getFileHandle: async (value: string) => file(value),
  }
  if (!path) folderDescriptors.set(handle, { id, name })
  return handle
}
export function serializeFolderHandle(handle: unknown): unknown {
  return typeof handle === "object" && handle !== null ? folderDescriptors.get(handle) : undefined
}

export async function restoreFolderHandle(record: unknown): Promise<unknown> {
  if (!record || typeof record !== "object" || !("id" in record) || typeof record.id !== "string" || !("name" in record) || typeof record.name !== "string") return null
  // Only an existing native grant can be restored; the renderer cannot grant a path.
  await folderRequest("list", record.id, "")
  return directory(record.id, record.name)
}
