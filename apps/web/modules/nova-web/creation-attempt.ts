/** Keep the same key after an ambiguous network failure, including a reload.
 * A changed payload receives a new key. Successful creation clears the attempt.
 * Keys contain an encoded account/scope; storage failure falls back to memory.
 */
const attempts = new Map<string, { payload: string; id: string }>()
export function creationAttempt(userId: string, scope: string, payload: unknown): string {
  const key = `nova:creation:v1:${encodeURIComponent(userId)}:${encodeURIComponent(scope)}`
  const serialized = JSON.stringify(payload)
  let attempt = attempts.get(key)
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "null")
    if (stored && typeof stored.id === "string" && /^[0-9a-f-]{36}$/i.test(stored.id) && stored.payload === serialized) attempt = stored
  } catch { /* Current-page retries still retain their key. */ }
  if (!attempt || attempt.payload !== serialized) attempt = { payload: serialized, id: crypto.randomUUID() }
  attempts.set(key, attempt)
  try { sessionStorage.setItem(key, JSON.stringify(attempt)) } catch { /* Memory fallback. */ }
  return attempt.id
}
export function clearCreationAttempt(userId: string, scope: string) {
  const key = `nova:creation:v1:${encodeURIComponent(userId)}:${encodeURIComponent(scope)}`
  attempts.delete(key)
  try { sessionStorage.removeItem(key) } catch { /* Memory fallback. */ }
}
