import { useEffect, useRef, useState } from "react"
import { desktopProviderCatalogSchema, type DesktopProviderCatalog, type DesktopProviderSelection } from "@super/nova/desktop-providers"

import { graphqlRequest } from "./graphql"
import "./provider-settings.css"

export const PROVIDERS_QUERY = `query DesktopProviders($provider: String) {
  providers(provider: $provider) { state provider message providers { id label } models { id label efforts defaultEffort } }
}`

export function ProviderSettings({ value, onChange, disabled = false }: {
  value?: DesktopProviderSelection
  onChange?: (selection: DesktopProviderSelection) => void
  disabled?: boolean
}) {
  const [provider, setProvider] = useState(value?.provider ?? "supercode")
  const [catalog, setCatalog] = useState<DesktopProviderCatalog | null>(null)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState("")
  const [revision, setRevision] = useState(0)
  const requestId = useRef(0)
  useEffect(() => { if (value?.provider) setProvider(value.provider) }, [value?.provider])
  useEffect(() => {
    const refresh = () => setRevision((revision) => revision + 1)
    window.addEventListener("nova-account-changed", refresh)
    return () => window.removeEventListener("nova-account-changed", refresh)
  }, [])
  useEffect(() => {
    const id = ++requestId.current
    setLoading(true)
    setCatalog(null)
    setNotice("")
    void graphqlRequest<{ providers: DesktopProviderCatalog }>(PROVIDERS_QUERY, { provider })
      .then((result) => {
        if (requestId.current !== id) return
        const next = desktopProviderCatalogSchema.parse(result.providers)
        if (next.state === "ready" && next.provider !== provider) throw new Error("Provider catalog did not match the selection")
        setCatalog(next)
      })
      .catch(() => { if (requestId.current === id) setNotice("Provider catalog unavailable. Refresh after checking your connection.") })
      .finally(() => { if (requestId.current === id) setLoading(false) })
    return () => { requestId.current++ }
  }, [provider, revision])

  const selected = catalog?.models.find((model) => model.id === value?.model)
  const ready = !disabled && !loading && catalog?.state === "ready"
  function chooseProvider(id: string) {
    setProvider(id)
    onChange?.({ provider: id })
  }
  return <section className="provider-settings" aria-label="Hosted providers">
    <div className="provider-settings-heading"><div><h3>Models & providers</h3><p>Use your enabled Nova Web connections. Credentials stay on the server and are never sent to this app.</p></div><button type="button" className="secondary-action" disabled={loading || disabled} onClick={() => setRevision((revision) => revision + 1)}>Refresh</button></div>
    {loading && <p role="status">Loading provider catalog…</p>}
    {catalog?.state === "sign-in-required" && <p role="status">Sign in to Nova to view your saved providers.</p>}
    {(notice || catalog?.message) && <p role="status">{notice || catalog?.message}</p>}
    {catalog?.state === "ready" && <div className="provider-settings-fields">
      <label>Provider<select value={provider} disabled={!ready} onChange={(event) => chooseProvider(event.target.value)}>{catalog.providers.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      {onChange ? <>
        <label>Model<select value={selected?.id ?? ""} disabled={!ready || !catalog.models.length} onChange={(event) => { const model = catalog.models.find((item) => item.id === event.target.value); if (model) onChange({ provider, model: model.id, ...(model.defaultEffort ? { effort: model.defaultEffort } : {}) }) }}><option value="" disabled>Select a model</option>{catalog.models.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        {!!selected?.efforts.length && <label>Reasoning effort<select value={value?.effort ?? selected.defaultEffort ?? ""} disabled={!ready} onChange={(event) => onChange({ provider, model: selected.id, effort: event.target.value })}>{selected.efforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}</select></label>}
      </> : <div className="provider-settings-models"><span>Available models</span><ul>{catalog.models.map((model) => <li key={model.id}>{model.label}{model.efforts.length > 0 && <small> · {model.efforts.join(" / ")}</small>}</li>)}</ul></div>}
      {!catalog.models.length && <p>No models are available. Update this connection in Nova Web Settings → Models, then refresh.</p>}
    </div>}
    <p className="provider-settings-help">Connect, disconnect, or change API keys in Nova Web Settings → Models. Only connected, enabled providers appear here. Provider choices apply to hosted turns; local Codex runs use the local Codex installation.</p>
  </section>
}
