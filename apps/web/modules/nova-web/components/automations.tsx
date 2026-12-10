"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ChevronRight, Clock3, Github, Globe, Inbox, Loader2, Pause, Play, Plus, Search, SlidersHorizontal, Trash2, X, Zap } from "@/modules/nova-web/nova-icons"

import { novaProductOrigin } from "@super/nova/client-platform"

import { cn } from "@/lib/utils"
import { Skeleton } from "@/components/ui/skeleton"
import { ALL_MODELS } from "@/modules/nova-web/models"
import {
  automationInputSchema, defaultTrigger, TRIGGER_LABELS,
  type AutomationContext, type AutomationDto, type AutomationInput, type AutomationTrigger, type TriggerType,
} from "@/modules/nova/automations/contracts"
import { AUTOMATION_TEMPLATES, templateDraft } from "@/modules/nova/automations/templates"
import { MACHINE_SIZES } from "@/modules/nova/sandbox/machine-sizes"
import { usePaidFeatureGate } from "@/modules/nova-web/plan-gate"

const button = "inline-flex h-7 items-center justify-center gap-1.5 rounded-md border border-white/[0.08] bg-[#151517] px-2.5 text-xs text-neutral-300 transition-colors hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400"
const field = "w-full rounded-lg border border-white/[0.08] bg-[#151517] px-3.5 py-3 text-[13px] leading-[1.3] text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-neutral-500 disabled:opacity-60"
const chip = "h-6 max-w-full rounded-md border-0 bg-white/[0.08] px-2 text-xs text-neutral-200 outline-none focus-visible:ring-1 focus-visible:ring-neutral-400"

async function request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/nova/automations${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, cache: "no-store" })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? "Could not load automations")
  return data as T
}

type AutomationApp = { slug: string; name: string; logo: string | null; connected: boolean }

function ProviderIcon({ provider, apps }: { provider: string; apps: AutomationApp[] }) {
  const logo = apps.find((app) => app.slug === provider.toLowerCase())?.logo
  const [failedLogo, setFailedLogo] = useState<string | null>(null)
  if (logo && logo !== failedLogo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logo} alt="" width={14} height={14} className="size-3.5 shrink-0 object-contain" onError={() => setFailedLogo(logo)} />
  }
  if (provider === "Schedule") return <Clock3 className="size-3.5" />
  if (provider === "Webhook") return <Globe className="size-3.5" />
  return <span aria-hidden="true" className="text-[10px] font-semibold text-neutral-400">{provider[0]}</span>
}

function providerFor(type: TriggerType): string {
  return type.startsWith("slack") ? "Slack" : type.startsWith("github") ? "GitHub" : type.startsWith("linear") ? "Linear" : type === "schedule" ? "Schedule" : "Webhook"
}

export function AutomationsView({ path, onNavigate }: { path: string; onNavigate: (href: string) => void }) {
  const { ensurePaid, planModal } = usePaidFeatureGate()
  const clean = path.replace("/nova-app-internal", "")
  const segment = clean.split("/")[2]
  const creating = segment === "new"
  const id = segment && !creating ? segment : null
  const templateId = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("template")
  const [context, setContext] = useState<AutomationContext | null>(null)
  const [automations, setAutomations] = useState<AutomationDto[]>([])
  const [selected, setSelected] = useState<AutomationDto | null>(null)
  const [draft, setDraft] = useState<AutomationInput | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tab, setTab] = useState("mine")
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [addingTrigger, setAddingTrigger] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [testOpen, setTestOpen] = useState(false)
  const [testText, setTestText] = useState("")
  const [credential, setCredential] = useState<{ token: string; path: string } | null>(null)
  const [apps, setApps] = useState<AutomationApp[]>([])
  const [appsLoaded, setAppsLoaded] = useState(false)
  const [appsError, setAppsError] = useState(false)
  const [secrets, setSecrets] = useState<Array<{ name: string; createdAt: string; updatedAt: string }>>([])
  const [secretName, setSecretName] = useState("")
  const [secretValue, setSecretValue] = useState("")
  const [deleted, setDeleted] = useState<AutomationDto[]>([])
  const [apiKeys, setApiKeys] = useState<Array<{ id: string; name: string; prefix: string; scopes: string[]; lastUsedAt: string | null; createdAt: string; createdBy: string }>>([])
  const [apiKeyName, setApiKeyName] = useState("")
  const [newApiToken, setNewApiToken] = useState<string | null>(null)
  const [olderRuns, setOlderRuns] = useState<AutomationDto["runs"]>([])
  const [runsCursor, setRunsCursor] = useState<string | null>(null)
  const [runsExhausted, setRunsExhausted] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const loadApps = async () => {
      try {
        const response = await fetch("/api/nova/composio/apps", { signal: controller.signal, cache: "no-store" })
        if (!response.ok) throw new Error("Could not load Composio apps")
        const payload = await response.json() as { apps: AutomationApp[] }
        if (controller.signal.aborted) return
        setApps(payload.apps)
        setAppsLoaded(true)
        setAppsError(false)
      } catch {
        if (!controller.signal.aborted) setAppsError(true)
      }
    }
    void loadApps()
    window.addEventListener("focus", loadApps)
    return () => { controller.abort(); window.removeEventListener("focus", loadApps) }
  }, [])

  const refresh = useCallback(async (signal?: AbortSignal, reset = false) => {
    const data = await request<{ automations: AutomationDto[]; deleted: AutomationDto[]; context: AutomationContext }>("", "GET", undefined, signal)
    const detail = id ? (await request<{ automation: AutomationDto }>(`/${id}`, "GET", undefined, signal)).automation : null
    const secretData = id ? await request<{ secrets: Array<{ name: string; createdAt: string; updatedAt: string }> }>(`/${id}/secrets`, "GET", undefined, signal) : { secrets: [] }
    const keyData = id ? { keys: null as null } : await request<{ keys: typeof apiKeys }>("/keys", "GET", undefined, signal)
    setContext(data.context)
    setAutomations(data.automations)
    setDeleted(data.deleted)
    if (keyData.keys) setApiKeys(keyData.keys)
    setSelected(detail)
    setSecrets(secretData.secrets)
    if (reset) {
      setOlderRuns([])
      setRunsCursor(null)
      setRunsExhausted(false)
      setDraft(detail ?? (creating ? templateDraft(templateId, data.context.membershipId) : null))
    }
  }, [creating, id, templateId])

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal, true).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load automations")
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const timer = window.setInterval(() => { void refresh(controller.signal).catch(() => undefined) }, 8_000)
    return () => { window.clearInterval(timer); controller.abort() }
  }, [id, refresh])

  async function action(work: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try { await work() } catch (failure) { setError(failure instanceof Error ? failure.message : "Request failed") } finally { setBusy(false) }
  }

  function update<K extends keyof AutomationInput>(key: K, value: AutomationInput[K]) {
    setDraft((current) => current ? { ...current, [key]: value } : current)
  }

  async function startCreate(href: string) {
    if (await ensurePaid()) onNavigate(href)
  }

  async function save() {
    if (!draft) return
    if (!id && !(await ensurePaid())) return
    const parsed = automationInputSchema.safeParse(draft)
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Check the form"); return }
    await action(async () => {
      const data = await request<{ automation: AutomationDto }>(id ? `/${id}` : "", id ? "PUT" : "POST", parsed.data)
      if (!id) onNavigate(`/automations/${data.automation.id}`)
      else { setSelected(data.automation); setDraft(data.automation); setNotice("Automation saved") }
    })
  }

  const allRuns = [...(selected?.runs ?? []), ...olderRuns].filter((run, index, list) => list.findIndex((item) => item.id === run.id) === index)

  async function loadMoreRuns() {
    if (!id || busy) return
    setBusy(true)
    setError(null)
    try {
      const last = allRuns[allRuns.length - 1]
      const cursor = runsCursor ?? (last ? `${last.createdAt}|${last.id}` : "")
      const data = await request<{ runs: AutomationDto["runs"]; nextCursor: string | null }>(`/${id}/runs?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)
      setOlderRuns((current) => [...current, ...data.runs])
      setRunsCursor(data.nextCursor)
      if (!data.nextCursor) setRunsExhausted(true)
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not load runs") } finally { setBusy(false) }
  }

  const requiredProviders = draft
    ? [...new Set([...draft.triggers.map((trigger) => providerFor(trigger.type)), ...(draft.repositoryIds.length ? ["GitHub"] : [])])].filter((provider) => ["Slack", "GitHub", "Linear"].includes(provider))
    : segment ? [] : ["Slack", "GitHub", "Linear"]
  const missingApps = appsLoaded && !appsError
    ? requiredProviders.filter((provider) => !apps.some((app) => app.slug === provider.toLowerCase() && app.connected))
    : []
  const editable = creating || Boolean(selected?.canManage)
  const filtered = automations.filter((item) => (tab !== "mine" || item.creatorMembershipId === context?.membershipId) && (tab !== "scheduled" || item.triggers.some((trigger) => trigger.type === "schedule")) && (statusFilter === "all" || item.status === statusFilter) && `${item.name} ${item.instructions}`.toLowerCase().includes(query.toLowerCase()))

  return (
    <div data-slot="automations" className="flex h-full min-h-0 flex-col bg-[#0e0e10] text-[13px] text-neutral-200">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-4 sm:px-6">
        <button type="button" onClick={() => onNavigate("/automations")} className={cn("text-xs hover:text-white", segment ? "text-neutral-500" : "text-neutral-200")}>Automations</button>
        {segment ? <><ChevronRight className="size-3 text-neutral-500" /><span className="text-xs">{creating ? "New automation" : selected?.name ?? "Automation"}</span></> : null}
        <div className="ml-auto flex items-center gap-3">
          {segment ? <><button type="button" className="text-xs text-neutral-400 hover:text-white" onClick={() => onNavigate("/automations")}>Cancel</button><button type="button" className={button} disabled={busy || !draft || !editable} onClick={save}>{busy ? <Loader2 className="size-3 animate-spin" /> : null}{creating ? "Create automation" : "Save changes"}</button></> : <button type="button" aria-label="Create automation" className="rounded p-1 text-neutral-500 hover:text-white focus-visible:outline-2" onClick={() => void startCreate("/automations/new")}><Plus className="size-3.5" /></button>}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {appsError || missingApps.length > 0 ? (
          <div role="alert" className="m-3 flex flex-wrap items-center gap-3 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 text-xs text-amber-200">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{appsError ? "Could not verify your Composio connections" : "Connect your apps first"}</p>
              <p className="mt-1 text-amber-200/70">{appsError ? "Open Connections to check your apps before running this automation." : `Connect ${missingApps.join(", ")} through Composio in Connections ${draft ? "before running this automation" : "to use their automation templates"}.`}</p>
            </div>
            <button type="button" className={cn(button, "border-amber-400/20 text-amber-200")} onClick={() => onNavigate("/connections")}>Connect apps <ChevronRight className="size-3" /></button>
          </div>
        ) : null}
        {error ? <div role="alert" className="m-3 flex items-center gap-3 rounded-md border border-red-400/20 bg-red-400/5 px-3 py-2 text-xs text-red-300">{error}<button type="button" className="ml-auto" aria-label="Dismiss error" onClick={() => setError(null)}><X className="size-3" /></button></div> : null}
        {notice ? <p role="status" className="m-3 rounded-md border border-emerald-400/15 bg-emerald-400/5 px-3 py-2 text-xs text-emerald-300">{notice}</p> : null}
        {loading ? (segment ? <AutomationDetailSkeleton /> : <AutomationListSkeleton />) : segment && draft && context ? (
          <div className="mx-auto max-w-[840px] px-5 pb-16 pt-10 sm:px-10 sm:pt-14">
            <input aria-label="Automation name" disabled={!editable} value={draft.name} onChange={(event) => update("name", event.target.value)} className="w-full bg-transparent text-[22px] font-medium tracking-[-0.025em] outline-none focus-visible:ring-1 focus-visible:ring-neutral-500" maxLength={160} />
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-neutral-400">
              <span className="flex items-center gap-1.5"><Inbox className="size-3" />{context.organizationName}</span><span className="h-3 border-l border-white/[0.08]" />
              <select aria-label="Run-as account" disabled={!editable} className="max-w-full bg-transparent outline-none" value={draft.runAsMembershipId} onChange={(event) => update("runAsMembershipId", event.target.value)}>
                {context.members.map((member) => <option className="bg-neutral-900" key={member.id} value={member.id}>{member.name}</option>)}
                {!context.members.some((member) => member.id === draft.runAsMembershipId) ? <option value={draft.runAsMembershipId}>{selected?.runAsName}</option> : null}
              </select>
            </div>
            <div className="mb-14 mt-7 flex items-center justify-between gap-4">
              <div><p>Post as run-as person</p><p className="mt-1 text-xs text-neutral-500">Delegated Slack posting is not supported yet. Results stay in Nova.</p></div>
              <button type="button" role="switch" aria-checked={false} aria-label="Post as run-as person is not yet available" disabled className="h-4 w-7 shrink-0 rounded-full border border-white/15 bg-white/10"><span className="ml-0.5 block size-3 rounded-full bg-neutral-100" /></button>
            </div>
            <Section title="Triggers" description="Runs when any of these conditions are met" action={editable ? <button type="button" className="flex items-center gap-1 text-xs text-neutral-400 hover:text-white" onClick={() => setAddingTrigger((value) => !value)}><Plus className="size-3" />Add trigger</button> : undefined}>
              {addingTrigger ? <div className="mb-2 flex flex-wrap gap-2 rounded-lg border border-white/[0.08] p-3">{(Object.keys(TRIGGER_LABELS) as TriggerType[]).map((type) => <button key={type} type="button" className={button} disabled={draft.triggers.length >= 20} onClick={() => { update("triggers", [...draft.triggers, defaultTrigger(type)]); setAddingTrigger(false) }}>{type === "schedule" ? "Schedule · hourly, daily or weekly" : `${providerFor(type)} · ${TRIGGER_LABELS[type]}`}</button>)}</div> : null}
              <div className="space-y-2">{draft.triggers.map((trigger, index) => <TriggerEditor key={index} trigger={trigger} context={context} apps={apps} disabled={!editable} onChange={(next) => update("triggers", draft.triggers.map((item, position) => position === index ? next : item))} onRemove={() => update("triggers", draft.triggers.filter((_, position) => position !== index))} />)}</div>
            </Section>
            <Section title="Instructions" description="What Nova does when the automation triggers, trigger context is added automatically">
              <div className="rounded-lg border border-white/[0.08] bg-[#151517]">
                <textarea aria-label="Instructions" disabled={!editable} className="min-h-28 w-full resize-y bg-transparent px-4 pt-3 text-[13px] leading-[1.25] outline-none focus-visible:ring-1 focus-visible:ring-neutral-500" value={draft.instructions} onChange={(event) => update("instructions", event.target.value)} maxLength={20_000} />
                <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-neutral-400">
                  <Zap className="size-3" />{context?.agents.length ? <select aria-label="Agent" disabled={!editable} className="max-w-[180px] bg-transparent outline-none" value={draft.agentId} onChange={(event) => update("agentId", event.target.value)}><option className="bg-neutral-900" value="">Default Nova</option>{context.agents.map((agent) => <option className="bg-neutral-900" key={agent.id} value={agent.id}>{agent.name}</option>)}</select> : null}<select aria-label="Model" disabled={!editable} className="max-w-[260px] bg-transparent outline-none" value={`${draft.provider}:${draft.model}`} onChange={(event) => { const selection = ALL_MODELS.find((model) => `${model.provider}:${model.id}` === event.target.value); if (selection) setDraft({ ...draft, model: selection.id, provider: selection.provider }) }}>{ALL_MODELS.map((model) => <option className="bg-neutral-900" key={`${model.provider}:${model.id}`} value={`${model.provider}:${model.id}`}>{model.label} · {model.provider}</option>)}</select>
                  <select aria-label="Effort" disabled={!editable} className="bg-transparent capitalize outline-none" value={draft.effort} onChange={(event) => update("effort", event.target.value as AutomationInput["effort"])}>{["low", "medium", "high", "xhigh"].map((effort) => <option className="bg-neutral-900" key={effort} value={effort}>{effort === "xhigh" ? "Extra high" : effort[0].toUpperCase() + effort.slice(1)}</option>)}</select>
                  <select aria-label="Execution mode" disabled={!editable} className="bg-transparent outline-none" value={draft.executionMode} onChange={(event) => update("executionMode", event.target.value as AutomationInput["executionMode"])}><option className="bg-neutral-900" value="plan">Draft only</option><option className="bg-neutral-900" value="agent">Agent run</option></select>
                  <select aria-label="Thread mode" disabled={!editable} className="bg-transparent outline-none" value={draft.threadMode} onChange={(event) => update("threadMode", event.target.value as AutomationInput["threadMode"])}><option className="bg-neutral-900" value="fresh">New thread per run</option><option className="bg-neutral-900" value="standing">Standing thread</option></select>
                </div>
              </div>
            </Section>
            <Section title="Only run when" description="A fast model checks each event against this and skips runs that don't match">
              <textarea aria-label="Only run when" disabled={!editable} className={cn(field, "min-h-20 resize-y")} value={draft.onlyRunWhen} onChange={(event) => update("onlyRunWhen", event.target.value)} maxLength={4_000} placeholder="Describe which events should start a run…" />
            </Section>
            <Section title="Repositories" description="Attach connected repositories for investigation and proposed changes">
              <div className="rounded-lg border border-white/[0.08] p-3">
                {context.repositories.length ? context.repositories.map((repo) => <label key={repo.id} className="flex items-center gap-2 py-1.5 text-xs text-neutral-300"><input type="checkbox" disabled={!editable || (!draft.repositoryIds.includes(repo.id) && draft.repositoryIds.length >= 10)} checked={draft.repositoryIds.includes(repo.id)} onChange={(event) => update("repositoryIds", event.target.checked ? [...draft.repositoryIds, repo.id] : draft.repositoryIds.filter((value) => value !== repo.id))} className="accent-neutral-300" /><Github className="size-3" />{repo.fullName}</label>) : <button type="button" className="text-xs text-neutral-400 underline underline-offset-4" onClick={() => onNavigate("/connections")}>Connect repositories in Connections</button>}
              </div>
            </Section>
            <Section title="Limits" description="Keep runs predictable. Daily limits reset at midnight UTC; filtered checks count toward the limit.">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><label className="text-xs text-neutral-400">Runs per day<input type="number" aria-label="Runs per day" disabled={!editable} min={1} max={100} className={cn(field, "mt-2")} value={draft.maxRunsPerDay} onChange={(event) => update("maxRunsPerDay", Number(event.target.value))} /></label><label className="text-xs text-neutral-400">Cooldown (minutes)<input type="number" aria-label="Cooldown minutes" disabled={!editable} min={0} max={1440} className={cn(field, "mt-2")} value={draft.cooldownMinutes} onChange={(event) => update("cooldownMinutes", Number(event.target.value))} /></label><label className="text-xs text-neutral-400">Timeout (minutes)<input type="number" aria-label="Run timeout minutes" disabled={!editable} min={1} max={60} className={cn(field, "mt-2")} value={Math.round(draft.runTimeoutSeconds / 60)} onChange={(event) => update("runTimeoutSeconds", Math.min(3600, Math.max(60, Math.round(Number(event.target.value) || 5) * 60)))} /></label>{draft.executionMode === "agent" ? <label className="text-xs text-neutral-400">Machine<select aria-label="Machine size" disabled={!editable} className={cn(field, "mt-2")} value={draft.machineSize} onChange={(event) => update("machineSize", event.target.value as AutomationInput["machineSize"])}>{MACHINE_SIZES.map((size) => <option className="bg-neutral-900" key={size.id} value={size.id}>{size.label}</option>)}</select></label> : null}</div>
              {draft.triggers.some((trigger) => trigger.type === "slack.message") ? <label className="mt-3 flex items-center gap-2 text-xs text-neutral-400"><input type="checkbox" disabled={!editable} checked={draft.replyInSlackThread} onChange={(event) => update("replyInSlackThread", event.target.checked)} className="accent-neutral-300" />Post results back into the Slack thread</label> : null}
            </Section>
            {id && selected ? <Section title="Secrets" description="Write-only environment secrets, encrypted at rest. Reserved for agent runs.">
              <div className="space-y-2">
                {secrets.length ? secrets.map((secret) => <div key={secret.name} className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#151517] px-3 py-2"><span className="font-mono text-xs text-neutral-200">{secret.name}</span><span className="ml-auto text-[11px] text-neutral-500">write-only</span>{editable ? <button type="button" aria-label={`Remove secret ${secret.name}`} className="p-1 text-neutral-500 hover:text-red-300 disabled:opacity-30" disabled={busy} onClick={() => void action(async () => { await request(`/${id}/secrets?name=${encodeURIComponent(secret.name)}`, "DELETE"); await refresh() })}><Trash2 className="size-3" /></button> : null}</div>) : <p className="py-2 text-xs text-neutral-500">No secrets configured</p>}
                {editable ? <div className="flex flex-wrap items-center gap-2"><input aria-label="Secret name" className={cn(chip, "w-44 font-mono")} placeholder="API_TOKEN" value={secretName} onChange={(event) => setSecretName(event.target.value)} /><input aria-label="Secret value" type="password" className={cn(chip, "min-w-40 flex-1")} placeholder="Value" value={secretValue} onChange={(event) => setSecretValue(event.target.value)} /><button type="button" className={button} disabled={busy || !secretName.trim() || !secretValue} onClick={() => void action(async () => { await request(`/${id}/secrets`, "PUT", { name: secretName.trim(), value: secretValue }); setSecretName(""); setSecretValue(""); setNotice("Secret saved"); await refresh() })}>Add secret</button></div> : null}
              </div>
            </Section> : null}
            <p className="text-xs leading-5 text-neutral-500">{draft.executionMode === "agent" ? "Agent runs can use connected tools within the run-as account's permissions. Local shell and filesystem access are unavailable." : "Nova drafts answers and PR-ready changes. It does not run shell commands, execute checks, open pull requests, or post externally."}</p>
            {id && selected ? <>
              <div className="mt-6 flex flex-wrap items-center gap-2">
                <button type="button" className={button} disabled={!editable || busy} onClick={() => void action(async () => { const data = await request<{ automation: AutomationDto }>(`/${id}`, "PUT", { ...selected, status: selected.status === "active" ? "paused" : "active" }); setSelected(data.automation); update("status", data.automation.status) })}>{selected.status === "active" ? <Pause className="size-3" /> : <Play className="size-3" />}{selected.status === "active" ? "Pause automation" : "Resume automation"}</button>
                <button type="button" className={button} disabled={!editable || busy} onClick={() => void action(async () => { await request(`/${id}/run`, "POST", {}); setNotice("Run queued. Run history will update automatically."); await refresh() })}><Play className="size-3" />Run now</button>
                <button type="button" className={button} disabled={!editable || busy || selected.status !== "active"} onClick={() => setTestOpen(true)}><Play className="size-3" />Test run</button>
                {selected.triggers.some((trigger) => trigger.type === "webhook") ? <button type="button" className={button} disabled={!editable || busy} onClick={() => void action(async () => { setCredential(await request(`/${id}/credential`, "POST")) })}>Generate / rotate webhook token</button> : null}
                <button type="button" aria-label="Delete automation" className={cn(button, "ml-auto text-red-300")} disabled={!editable || busy} onClick={() => setDeleteOpen(true)}><Trash2 className="size-3" /></button>
              </div>
              <Section title="Run history" description="Recent matches, skipped events, and results">
                {allRuns.length ? <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08]">{allRuns.map((run) => <div key={run.id} className="flex items-start gap-3 px-3 py-3"><span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", run.status === "completed" ? "bg-emerald-400" : run.status === "failed" ? "bg-red-400" : "bg-neutral-500")} /><div className="min-w-0 flex-1"><p className="text-xs capitalize">{run.status === "filtered" ? "Skipped by criteria" : run.status}{run.type ? <span className="ml-2 text-neutral-500">· {run.type}</span> : null}</p>{run.reason ? <p className="mt-1 text-xs text-neutral-500">{run.reason}</p> : null}<p className="mt-1 text-[11px] text-neutral-500">{new Date(run.createdAt).toLocaleString()}</p></div>{run.agentSessionId ? <button type="button" className="shrink-0 text-xs text-neutral-400 hover:text-white" onClick={() => onNavigate(`/s/${run.agentSessionId}`)}>Open thread →</button> : null}</div>)}</div> : <p className="py-4 text-xs text-neutral-500">No runs yet</p>}
                {!runsExhausted && (selected.runs.length >= 30 || olderRuns.length > 0) ? <button type="button" className={cn(button, "mt-2")} disabled={busy} onClick={() => void loadMoreRuns()}>{busy ? <Loader2 className="size-3 animate-spin" /> : null}Load older runs</button> : null}
              </Section>
            </> : null}
          </div>
        ) : !segment ? (
          <div className="mx-auto max-w-[920px] px-5 pb-12 pt-8 sm:px-10 sm:pt-12">
            <div className="flex flex-wrap items-center gap-1.5 py-2">
              {[{ id: "mine", label: "My automations" }, { id: "all", label: "All automations" }, { id: "scheduled", label: "Scheduled" }].map((item) => <button type="button" key={item.id} className={cn(button, tab === item.id ? "bg-white/[0.08] text-white" : "text-neutral-500")} aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
              <div className="ml-auto flex items-center gap-2"><label className="flex items-center gap-1.5 text-neutral-500"><Search className="size-3" /><input aria-label="Search automations" value={query} onChange={(event) => setQuery(event.target.value)} className="w-24 bg-transparent text-xs outline-none focus-visible:ring-1 focus-visible:ring-neutral-500 sm:w-40" placeholder="Search" /></label><button type="button" aria-label="Filter automations" aria-expanded={filtersOpen} className={cn(button, "px-2")} onClick={() => setFiltersOpen((value) => !value)}><SlidersHorizontal className="size-3" /></button></div>
            </div>
            <div className="flex items-center gap-2">
              {tab === "mine" ? <button type="button" className="flex items-center gap-2 rounded border border-white/[0.08] px-2 py-0.5 text-[11px] text-neutral-400" onClick={() => setTab("all")}>Creator <span className="text-neutral-500">is</span> <span className="text-neutral-200">Me</span><X className="size-2.5" /></button> : null}
              {filtersOpen ? <select aria-label="Automation status filter" className={chip} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option className="bg-neutral-900" value="all">All statuses</option><option className="bg-neutral-900" value="active">Active</option><option className="bg-neutral-900" value="paused">Paused</option></select> : null}
            </div>
            {filtered.length ? <div className="my-6 space-y-2">{filtered.map((item) => <button type="button" key={item.id} className="flex w-full items-center gap-3 rounded-lg border border-white/[0.08] bg-[#151517] px-4 py-4 text-left transition-colors hover:bg-white/[0.04]" onClick={() => onNavigate(`/automations/${item.id}`)}><ProviderIcon provider={providerFor(item.triggers[0].type)} apps={apps} /><div className="min-w-0 flex-1"><p className="truncate">{item.name}</p><p className="mt-1 text-xs text-neutral-500">{item.creatorName} · {item.triggers.map((trigger) => TRIGGER_LABELS[trigger.type]).join(", ")}</p></div><span className={cn("rounded-full border px-2 py-0.5 text-[11px]", item.status === "active" ? "border-emerald-400/15 text-emerald-300" : "border-white/[0.08] text-neutral-500")}>{item.status}</span><ChevronRight className="size-3 text-neutral-500" /></button>)}</div> : <div className="flex min-h-36 items-center justify-center text-neutral-500">{query || statusFilter !== "all" ? "No matching automations" : "No automations yet"}</div>}
            <div className="mb-3 mt-8 flex h-9 items-center gap-2 text-[12px] text-neutral-400">Templates <span className="text-neutral-500">{AUTOMATION_TEMPLATES.length}</span></div>
            <div className="grid gap-2 md:grid-cols-2">{AUTOMATION_TEMPLATES.map((template) => <button type="button" key={template.id} disabled={template.comingSoon} onClick={() => void startCreate(`/automations/new?template=${template.id}`)} className="min-h-[104px] rounded-lg border border-white/[0.08] bg-[#151517] px-4 py-3.5 text-left transition-colors hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-neutral-400"><span className="flex items-center gap-2"><ProviderIcon provider={template.provider} apps={apps} />{template.name}</span><span className="mt-1 block text-neutral-500">{template.description}</span><span className="mt-3 flex items-center gap-2"><span className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] px-1.5 py-0.5 text-[11px]"><ProviderIcon provider={template.provider} apps={apps} />{template.provider}</span>{template.comingSoon ? <span className="rounded-full border border-white/[0.08] px-2 py-0.5 text-[11px] text-neutral-400">Coming soon</span> : null}</span></button>)}</div>
            {deleted.length ? <div className="mt-10"><div className="mb-3 flex items-center gap-2 text-[12px] text-neutral-400">Recently deleted <span className="text-neutral-500">{deleted.length}</span></div><div className="space-y-2">{deleted.map((item) => <div key={item.id} className="flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#151517] px-4 py-3"><div className="min-w-0 flex-1"><p className="truncate text-neutral-400">{item.name}</p><p className="mt-0.5 text-xs text-neutral-500">Deleted {item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : ""} · run history kept</p></div><button type="button" className={button} disabled={busy} onClick={() => void action(async () => { await request(`/${item.id}/restore`, "POST", {}); setNotice(`Restored "${item.name}"`); await refresh() })}>Restore</button></div>)}</div></div> : null}
            <div className="mt-10"><div className="mb-3 flex items-center gap-2 text-[12px] text-neutral-400">API access <span className="text-neutral-500">manage automations programmatically</span></div>
              <div className="rounded-lg border border-white/[0.08] bg-[#151517] px-4 py-3">
                <p className="text-xs leading-5 text-neutral-500">Use <code className="text-neutral-300">Authorization: Bearer nva_…</code> against <code className="text-neutral-300">{novaProductOrigin()}/api/public/nova/automations</code> to list, create, update, pause, run, and delete automations.</p>
                <div className="mt-3 flex flex-wrap items-center gap-2"><input aria-label="API key name" className={cn(chip, "w-48")} placeholder="Key name (e.g. ci-bot)" value={apiKeyName} onChange={(event) => setApiKeyName(event.target.value)} /><button type="button" className={button} disabled={busy || !apiKeyName.trim()} onClick={() => void action(async () => { const data = await request<{ key: { id: string }; token: string }>("/keys", "POST", { name: apiKeyName.trim() }); setApiKeyName(""); setNewApiToken(data.token); await refresh() })}>Create API key</button></div>
                {apiKeys.length ? <div className="mt-3 divide-y divide-white/[0.06]">{apiKeys.map((key) => <div key={key.id} className="flex items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><p className="truncate text-xs text-neutral-200">{key.name} <span className="font-mono text-neutral-500">{key.prefix}…</span></p><p className="mt-0.5 text-[11px] text-neutral-500">{key.scopes.join(", ")} · by {key.createdBy}{key.lastUsedAt ? ` · last used ${new Date(key.lastUsedAt).toLocaleDateString()}` : " · never used"}</p></div><button type="button" aria-label={`Revoke key ${key.name}`} className="p-1 text-neutral-500 hover:text-red-300 disabled:opacity-30" disabled={busy} onClick={() => void action(async () => { await request(`/keys/${key.id}`, "DELETE"); await refresh() })}><Trash2 className="size-3" /></button></div>)}</div> : <p className="mt-3 text-xs text-neutral-500">No API keys yet</p>}
              </div>
            </div>
          </div>
        ) : null}
      </div>
      {deleteOpen && id ? <Modal title="Delete automation?" onClose={() => setDeleteOpen(false)}><p className="text-xs leading-5 text-neutral-400">This pauses the automation and moves it to Recently deleted. Run history is kept and you can restore it later. Existing Nova threads will remain.</p><div className="mt-5 flex justify-end gap-2"><button type="button" className={button} onClick={() => setDeleteOpen(false)}>Cancel</button><button type="button" className={cn(button, "text-red-300")} disabled={busy} onClick={() => void action(async () => { await request(`/${id}`, "DELETE"); onNavigate("/automations") })}>Delete automation</button></div></Modal> : null}
      {testOpen && id ? <Modal title="Test automation" onClose={() => setTestOpen(false)}><p className="mb-3 text-xs leading-5 text-neutral-400">Provide sample event context. The saved instructions, criteria, limits, and model will be used.</p><textarea aria-label="Test event context" className={cn(field, "min-h-32")} value={testText} maxLength={24_000} onChange={(event) => setTestText(event.target.value)} placeholder="Paste a sample Slack message, GitHub event, or issue…" /><div className="mt-4 flex justify-end"><button type="button" className={button} disabled={busy || !testText.trim()} onClick={() => void action(async () => { await request(`/${id}/test`, "POST", { text: testText, deliveryId: crypto.randomUUID() }); setTestOpen(false); setNotice("Test queued. Run history will update automatically."); await refresh() })}>Queue test run</button></div></Modal> : null}
      {newApiToken ? <Modal title="API key created" onClose={() => setNewApiToken(null)}><p className="text-xs leading-5 text-neutral-400">Shown only once. Store it securely — it grants API access to this organization&apos;s automations.</p><input aria-label="API token" type="password" readOnly value={newApiToken} className={cn(field, "mt-3 font-mono")} /><button type="button" className={cn(button, "mt-3")} onClick={() => { void navigator.clipboard.writeText(newApiToken).then(() => { setNewApiToken(null); setNotice("API key copied. Store it securely.") }).catch(() => setError("Could not copy the key")) }}>Copy key and close</button></Modal> : null}
      {credential ? <Modal title="Webhook credential" onClose={() => setCredential(null)}><p className="text-xs leading-5 text-neutral-400">Shown only once. Store it securely. Rotating invalidates the previous token. Send it in the Authorization: Bearer header, with a unique X-Delivery-Id for each event. Never include secrets in the event body.</p><p className="my-3 break-all text-xs text-neutral-300">{novaProductOrigin()}{credential.path}</p><input aria-label="Webhook token" type="password" readOnly value={credential.token} className={field} /><button type="button" className={cn(button, "mt-3")} onClick={() => { void navigator.clipboard.writeText(credential.token).then(() => { setCredential(null); setNotice("Token copied. Store it securely.") }).catch(() => setError("Could not copy the token")) }}>Copy token and close</button></Modal> : null}
      {planModal}
    </div>
  )
}

function AutomationListSkeleton() {
  return (
    <div className="mx-auto max-w-[920px] px-5 pb-12 pt-8 sm:px-10 sm:pt-12" aria-busy="true" aria-label="Loading automations">
      <div className="flex flex-wrap items-center gap-1.5 py-2">
        {[0, 1, 2].map((item) => <Skeleton key={item} className="h-7 w-28 rounded-md" />)}
        <div className="ml-auto flex items-center gap-2"><Skeleton className="h-7 w-36 rounded-md" /><Skeleton className="h-7 w-7 rounded-md" /></div>
      </div>
      <div className="my-6 space-y-2">
        {[0, 1, 2, 3, 4].map((item) => (
          <div key={item} className="flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#151517] px-4 py-4">
            <Skeleton className="size-8 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-3 w-1/3" /><Skeleton className="h-2.5 w-1/2" /></div>
            <Skeleton className="h-5 w-14 rounded-full" /><Skeleton className="size-3" />
          </div>
        ))}
      </div>
      <Skeleton className="mb-3 mt-8 h-4 w-24" />
      <div className="grid gap-2 md:grid-cols-2">
        {[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-[104px] rounded-lg" />)}
      </div>
    </div>
  )
}

function AutomationDetailSkeleton() {
  return (
    <div className="mx-auto max-w-[840px] px-5 pb-16 pt-10 sm:px-10 sm:pt-14" aria-busy="true" aria-label="Loading automation">
      <Skeleton className="h-7 w-2/3 max-w-md" />
      <div className="mt-3 flex items-center gap-3"><Skeleton className="h-3 w-36" /><Skeleton className="h-3 w-28" /></div>
      <div className="mb-14 mt-7 flex items-center justify-between gap-4"><Skeleton className="h-4 w-40" /><Skeleton className="h-4 w-7 rounded-full" /></div>
      {[0, 1, 2, 3].map((item) => (
        <section key={item} className="mt-10">
          <div className="mb-3 space-y-2"><Skeleton className="h-4 w-28" /><Skeleton className="h-3 w-64 max-w-full" /></div>
          <Skeleton className="h-24 w-full rounded-lg" />
        </section>
      ))}
    </div>
  )
}

function Section({ title, description, action, children }: { title: string; description: string; action?: ReactNode; children: ReactNode }) {
  return <section className="mt-10"><div className="mb-3 flex items-end justify-between gap-3"><div><h2>{title}</h2><p className="mt-2 text-xs leading-5 text-neutral-500">{description}</p></div>{action}</div>{children}</section>
}

function TriggerEditor({ trigger, context, apps, disabled, onChange, onRemove }: { trigger: AutomationTrigger; context: AutomationContext; apps: AutomationApp[]; disabled: boolean; onChange: (trigger: AutomationTrigger) => void; onRemove: () => void }) {
  const provider = providerFor(trigger.type)
  return <div className="rounded-lg border border-white/[0.08] bg-[#151517] px-4 py-3">
    <div className="flex flex-wrap items-center gap-1.5"><ProviderIcon provider={provider} apps={apps} /><span className="mr-1 text-xs">{TRIGGER_LABELS[trigger.type]}</span>
      {trigger.type === "slack.message" ? <><input aria-label="Slack user ID filter" disabled={disabled} className={cn(chip, "w-28")} placeholder="from anyone" value={trigger.actor} onChange={(event) => onChange({ ...trigger, actor: event.target.value })} /><input aria-label="Slack channel ID filter" disabled={disabled} className={cn(chip, "w-32")} placeholder="in any channel" value={trigger.channel} onChange={(event) => onChange({ ...trigger, channel: event.target.value })} /><input aria-label="Slack text filter" disabled={disabled} className={cn(chip, "w-36")} placeholder="contains text" value={trigger.textIncludes} onChange={(event) => onChange({ ...trigger, textIncludes: event.target.value })} /><label className="flex items-center gap-1 rounded-md bg-white/[0.08] px-2 py-1 text-xs"><input type="checkbox" disabled={disabled} checked={trigger.humansOnly} onChange={(event) => onChange({ ...trigger, humansOnly: event.target.checked })} />humans only</label></> : null}
      {trigger.type === "github.check" || trigger.type === "github.review" || trigger.type === "github.pull_request" || trigger.type === "github.comment" ? <select aria-label="Trigger repository" disabled={disabled} className={chip} value={trigger.repository} onChange={(event) => onChange({ ...trigger, repository: event.target.value })}><option className="bg-neutral-900" value="">in any repository</option>{context.repositories.map((repo) => <option className="bg-neutral-900" key={repo.id} value={repo.fullName}>{repo.fullName}</option>)}</select> : null}
      {trigger.type === "github.review" || trigger.type === "github.pull_request" || trigger.type === "github.comment" ? <input aria-label="Actor filter" disabled={disabled} className={cn(chip, "w-28")} placeholder="by anyone" value={trigger.actor} onChange={(event) => onChange({ ...trigger, actor: event.target.value })} /> : null}
      {trigger.type === "github.pull_request" ? <input aria-label="Branch filter" disabled={disabled} className={cn(chip, "w-32")} placeholder="any branch" value={trigger.branch} onChange={(event) => onChange({ ...trigger, branch: event.target.value })} /> : null}
      {trigger.type === "linear.issue" || trigger.type === "linear.comment" ? <input aria-label="Linear team ID" disabled={disabled} className={cn(chip, "w-32")} placeholder="in any team" value={trigger.team} onChange={(event) => onChange({ ...trigger, team: event.target.value })} /> : null}
      {trigger.type === "schedule" ? <>
        <select aria-label="Schedule frequency" disabled={disabled} className={chip} value={trigger.frequency} onChange={(event) => onChange({ ...trigger, frequency: event.target.value as typeof trigger.frequency })}><option className="bg-neutral-900" value="hourly">Hourly</option><option className="bg-neutral-900" value="daily">Daily</option><option className="bg-neutral-900" value="weekly">Weekly</option></select>
        {trigger.frequency === "weekly" ? <select aria-label="Schedule day" disabled={disabled} className={chip} value={trigger.day} onChange={(event) => onChange({ ...trigger, day: Number(event.target.value) })}>{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, index) => <option className="bg-neutral-900" key={day} value={index}>{day}</option>)}</select> : null}
        {trigger.frequency === "hourly" ? <label className="flex items-center gap-1 text-xs text-neutral-500">at minute <input aria-label="Schedule minute" type="number" disabled={disabled} min={0} max={59} className={cn(chip, "w-16")} value={trigger.minute} onChange={(event) => onChange({ ...trigger, minute: Math.min(59, Math.max(0, Number(event.target.value) || 0)) })} /></label> : <input aria-label="Schedule time" type="time" disabled={disabled} className={chip} value={`${String(trigger.hour).padStart(2, "0")}:${String(trigger.minute).padStart(2, "0")}`} onChange={(event) => { const [hour, minute] = event.target.value.split(":").map(Number); onChange({ ...trigger, hour, minute }) }} />}
        <input aria-label="Schedule timezone" disabled={disabled} className={cn(chip, "w-40")} value={trigger.timezone} placeholder="America/New_York" onChange={(event) => onChange({ ...trigger, timezone: event.target.value })} />
      </> : null}
      <button type="button" aria-label="Remove trigger" disabled={disabled} className="ml-auto p-1 text-neutral-500 hover:text-white disabled:opacity-30" onClick={onRemove}><X className="size-3" /></button>
    </div>
    {trigger.type === "github.check" ? <div className="mt-3 flex flex-wrap items-center gap-2 pl-5 text-xs text-neutral-500">and with conclusion {(["failure", "timed_out", "action_required", "success", "cancelled", "neutral", "skipped", "stale"] as const).map((value) => <label key={value} className="flex items-center gap-1"><input type="checkbox" disabled={disabled} checked={trigger.conclusions.includes(value)} onChange={(event) => onChange({ ...trigger, conclusions: event.target.checked ? [...trigger.conclusions, value] : trigger.conclusions.filter((item) => item !== value) })} />{value.replaceAll("_", " ")}</label>)}</div> : null}
    {trigger.type === "github.pull_request" ? <div className="mt-3 flex flex-wrap items-center gap-2 pl-5 text-xs text-neutral-500">and on action {(["opened", "reopened", "synchronize", "closed"] as const).map((value) => <label key={value} className="flex items-center gap-1"><input type="checkbox" disabled={disabled} checked={trigger.actions.includes(value)} onChange={(event) => onChange({ ...trigger, actions: event.target.checked ? [...trigger.actions, value] : trigger.actions.filter((item) => item !== value) })} />{value}</label>)}</div> : null}
    {trigger.type === "linear.issue" ? <div className="mt-3 flex flex-wrap items-center gap-2 pl-5 text-xs text-neutral-500">and for {(["create", "update"] as const).map((value) => <label key={value} className="flex items-center gap-1"><input type="checkbox" disabled={disabled} checked={trigger.actions.includes(value)} onChange={(event) => onChange({ ...trigger, actions: event.target.checked ? [...trigger.actions, value] : trigger.actions.filter((item) => item !== value) })} />{value === "create" ? "created" : "updated"}</label>)}</div> : null}
    {trigger.type === "github.review" ? <div className="mt-3 flex flex-wrap items-center gap-2 pl-5 text-xs text-neutral-500">and with review state {(["changes_requested", "commented", "approved"] as const).map((value) => <label key={value} className="flex items-center gap-1"><input type="checkbox" disabled={disabled} checked={trigger.states.includes(value)} onChange={(event) => onChange({ ...trigger, states: event.target.checked ? [...trigger.states, value] : trigger.states.filter((item) => item !== value) })} />{value.replaceAll("_", " ")}</label>)}</div> : null}
    {trigger.type === "webhook" ? <p className="mt-2 text-xs text-neutral-500">Save the automation, then generate a secure webhook token.</p> : null}
  </div>
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={onClose}><div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-md rounded-xl border border-white/[0.08] bg-[#151517] p-5 shadow-xl" onClick={(event) => event.stopPropagation()}><div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-medium">{title}</h2><button type="button" aria-label="Close dialog" className="text-neutral-500 hover:text-white" onClick={onClose}><X className="size-4" /></button></div>{children}</div></div>
}
