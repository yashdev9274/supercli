import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { DEFAULT_DESKTOP_PREFERENCES, DESKTOP_MODELS, type DesktopPreferences } from "@super/nova/desktop"
import { invoke } from "@tauri-apps/api/core"

import { graphqlRequest } from "./graphql"

const FIELDS = "version defaultModel chatFontSize sendOnEnter reduceMotion"
const PreferencesContext = createContext({ preferences: DEFAULT_DESKTOP_PREFERENCES, save: async (_value: DesktopPreferences) => {}, refresh: async () => {}, error: "" })
export const useDesktopPreferences = () => useContext(PreferencesContext)

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(DEFAULT_DESKTOP_PREFERENCES)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    void graphqlRequest<{ preferences: DesktopPreferences }>(`{ preferences { ${FIELDS} } }`)
      .then(({ preferences }) => { if (active) setPreferences(preferences) })
      .catch(() => { if (active) setError("Stored preferences could not be loaded. Defaults are in use.") })
    return () => { active = false }
  }, [])
  useEffect(() => {
    document.documentElement.style.setProperty("--chat-font-size", `${preferences.chatFontSize}px`)
    document.documentElement.dataset.reduceMotion = String(preferences.reduceMotion)
  }, [preferences])
  async function save(value: DesktopPreferences) {
    const result = await graphqlRequest<{ savePreferences: DesktopPreferences }>(`mutation($input: PreferencesInput!) { savePreferences(input: $input) { ${FIELDS} } }`, { input: value })
    setPreferences(result.savePreferences)
    setError("")
  }
  async function refresh() {
    const result = await graphqlRequest<{ preferences: DesktopPreferences }>(`{ preferences { ${FIELDS} } }`)
    setPreferences(result.preferences)
  }
  return <PreferencesContext.Provider value={{ preferences, save, refresh, error }}>{children}</PreferencesContext.Provider>
}

export function PreferencesSettings() {
  const { preferences, save, refresh, error } = useDesktopPreferences()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const [preview, setPreview] = useState<{ id: string; before: DesktopPreferences; after: DesktopPreferences } | null>(null)
  async function update(patch: Partial<DesktopPreferences>) {
    setBusy(true)
    try { await save({ ...preferences, ...patch }); setNotice("Preferences saved on this device.") }
    catch { setNotice("Preferences could not be saved. Try again.") }
    finally { setBusy(false) }
  }
  async function migrate(action: "preview" | "apply" | "rollback") {
    setBusy(true)
    setNotice("")
    try {
      if (action === "preview") {
        setPreview(await invoke("preview_legacy_settings"))
      } else {
        if (action === "apply" && preview) await graphqlRequest("mutation($previewId: ID!) { applyPreferenceImport(previewId: $previewId) { version } }", { previewId: preview.id })
        if (action === "rollback") await graphqlRequest("mutation { rollbackPreferenceImport { version } }")
        setPreview(null)
        await refresh()
        setNotice(action === "apply" ? "Model preference imported. Supercode Desktop's original data is preserved." : "Imported preference restored from backup.")
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : "Import could not be completed") }
    finally { setBusy(false) }
  }
  return <div className="feature-form"><fieldset disabled={busy}>
    <legend>Device preferences</legend>
    <label>Default model<select value={preferences.defaultModel} onChange={(event) => void update({ defaultModel: event.target.value as DesktopPreferences["defaultModel"] })}>{DESKTOP_MODELS.map((model) => <option key={model}>{model}</option>)}</select></label>
    <label>Chat text size<select value={preferences.chatFontSize} onChange={(event) => void update({ chatFontSize: Number(event.target.value) })}>{[12, 13, 14, 16, 18].map((size) => <option key={size} value={size}>{size} px</option>)}</select></label>
    <label><input type="checkbox" checked={preferences.sendOnEnter} onChange={(event) => void update({ sendOnEnter: event.target.checked })} />Send with Enter; Shift+Enter inserts a line</label>
    <label><input type="checkbox" checked={preferences.reduceMotion} onChange={(event) => void update({ reduceMotion: event.target.checked })} />Reduce motion</label>
    <p>Preferences stay on this device. Project access must be granted again after a service restart.</p>
    <details><summary>Import from Supercode Desktop (macOS)</summary>
      <p>Imports only a supported default model. Credentials, conversations, folder access, and always-allow permissions stay with the original app.</p>
      <button type="button" className="secondary-action" onClick={() => void migrate("preview")}>Preview model import</button>
      {preview && <div className="local-preview"><p>Default model: {preview.before.defaultModel} → {preview.after.defaultModel}</p><button type="button" className="secondary-action" onClick={() => void migrate("apply")}>Apply import</button><button type="button" className="secondary-action" onClick={() => setPreview(null)}>Cancel</button></div>}
      <button type="button" className="secondary-action" onClick={() => void migrate("rollback")}>Undo last import</button>
    </details>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </fieldset></div>
}
