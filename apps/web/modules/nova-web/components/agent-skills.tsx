"use client"

import { useEffect, useState } from "react"
import type { RuntimeCapability } from "../../nova/agents/capability-matrix"
import { requestJson } from "../api"

type Requirement = { domain: string; access: string; toolkit?: string }
type Version = { id: string; version: number; hash: string; content: string; source: string; requirements: Requirement[] }
type Skill = { id: string; name: string; enabled: boolean; revision: number; activeVersion: number; versions: Version[] }
const field = "w-full rounded-lg border border-white/10 bg-[#151517] p-2 text-xs text-neutral-200"
const button = "rounded border border-white/10 px-3 py-1.5 text-xs text-neutral-300 disabled:opacity-40"

export function AgentSkills({ agentId }: { agentId: string }) {
  const base = `/api/nova/agents/${encodeURIComponent(agentId)}`
  const [skills, setSkills] = useState<Skill[]>([])
  const [capabilities, setCapabilities] = useState<RuntimeCapability[]>([])
  const [enabled, setEnabled] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [editing, setEditing] = useState<Skill | null>(null)
  const [name, setName] = useState("")
  const [content, setContent] = useState("")
  const [source, setSource] = useState("User-provided instructions")
  const [requirements, setRequirements] = useState<Requirement[]>([])
  const [reviewed, setReviewed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      requestJson<{ skills: Skill[]; enabled: boolean }>(`${base}/skills`, { cache: "no-store", signal: controller.signal }),
      requestJson<{ capabilities: RuntimeCapability[] }>(`${base}/capabilities`, { cache: "no-store", signal: controller.signal }),
    ]).then(([data, matrix]) => { if (!controller.signal.aborted) { setSkills(data.skills); setEnabled(data.enabled); setCapabilities(matrix.capabilities); setError("") } }).catch(() => { if (!controller.signal.aborted) setError("Could not load agent skills and runtime capabilities") })
    return () => controller.abort()
  }, [base, revision])
  function reset() { setEditing(null); setName(""); setContent(""); setRequirements([]); setSource("User-provided instructions"); setReviewed(false) }
  async function mutate(body: unknown) {
    if (busy) return
    setBusy(true); setError("")
    try { await requestJson(`${base}/skills`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); setRevision((value) => value + 1); reset() }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Skill could not be saved") }
    finally { setBusy(false) }
  }
  return <section className="mt-8 space-y-3" aria-label="Agent skills and capabilities">
    <div className="flex flex-wrap items-center gap-3"><h2 className="text-sm text-neutral-300">Skills and capabilities</h2><button type="button" className={button} disabled={busy} onClick={() => setRevision((value) => value + 1)}>Refresh skills</button></div>
    <p className="text-xs leading-5 text-neutral-500">Skills are instructions you review for this agent. Requirements never expand its permissions. Runs pin their versions; updates and rollback affect future runs. Up to ten skills with ten versions each.</p>
    <p className="text-xs leading-5 text-neutral-500">Execution requires a compatible hosted runtime. Native provider sessions and local CLI execution do not load these installed skills.</p>
    {!enabled ? <p className="text-xs text-amber-200">Skill execution is disabled for this deployment. You can review and configure versions for a future rollout.</p> : null}
    {error ? <p role="alert" className="text-xs text-amber-200">{error}</p> : null}
    {skills.map((skill) => <SkillReview key={`${skill.id}:${skill.revision}`} skill={skill} busy={busy} onMutate={mutate} onEdit={() => { const active = skill.versions.find((version) => version.version === skill.activeVersion)!; setEditing(skill); setName(skill.name); setContent(active.content); setSource(active.source); setRequirements(active.requirements); setReviewed(false) }} />)}
    <details className="rounded-lg border border-white/10 p-3"><summary className="cursor-pointer text-xs text-neutral-300">{editing ? `Stage an update for ${editing.name}` : "Install a reviewed skill"}</summary><div className="mt-3 space-y-3">
      <label className="block text-xs text-neutral-400">Skill name<input aria-label="Skill name" disabled={Boolean(editing)} className={field} maxLength={80} value={name} onChange={(event) => { setName(event.target.value); setReviewed(false) }} /></label>
      <label className="block text-xs text-neutral-400">Instructions<textarea aria-label="Skill instructions" className={`${field} min-h-28`} maxLength={20_000} value={content} onChange={(event) => { setContent(event.target.value); setReviewed(false) }} /></label>
      <label className="block text-xs text-neutral-400">Source label<input aria-label="Skill source" className={field} maxLength={500} value={source} onChange={(event) => { setSource(event.target.value); setReviewed(false) }} /></label>
      <p className="text-xs text-neutral-500">Source is a provenance label. Installation saves the supplied text; it does not download or execute code.</p>
      <p className="text-xs text-neutral-300">Required capabilities</p>
      {requirements.map((requirement, index) => <div key={index} className="flex flex-wrap gap-2"><select aria-label={`Requirement ${index + 1} domain`} className={field} value={requirement.domain} onChange={(event) => { setRequirements(requirements.map((item, slot) => slot === index ? { ...item, domain: event.target.value } : item)); setReviewed(false) }}>{["workspace", "integrations", "web", "browser", "computer", "memory", "history"].map((domain) => <option key={domain}>{domain}</option>)}</select><select aria-label={`Requirement ${index + 1} access`} className={field} value={requirement.access} onChange={(event) => { setRequirements(requirements.map((item, slot) => slot === index ? { ...item, access: event.target.value } : item)); setReviewed(false) }}>{["read", "write", "execute"].map((access) => <option key={access}>{access}</option>)}</select>{requirement.domain === "integrations" ? <input aria-label={`Requirement ${index + 1} toolkit`} className={field} placeholder="Toolkit, e.g. slack" value={requirement.toolkit ?? ""} onChange={(event) => { setRequirements(requirements.map((item, slot) => slot === index ? { ...item, toolkit: event.target.value } : item)); setReviewed(false) }} /> : null}<button type="button" className={button} onClick={() => { setRequirements(requirements.filter((_, slot) => slot !== index)); setReviewed(false) }}>Remove requirement</button></div>)}
      <button type="button" className={button} disabled={requirements.length >= 20} onClick={() => { setRequirements([...requirements, { domain: "workspace", access: "read" }]); setReviewed(false) }}>Add requirement</button>
      {!editing ? <label className="flex gap-2 text-xs text-neutral-300"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />I reviewed these instructions, their source and required capabilities.</label> : <p className="text-xs text-neutral-500">Staging an update does not activate it. Review the new version below before activation.</p>}
      <div className="flex gap-2"><button type="button" className={button} disabled={busy || !name.trim() || !content.trim() || !source.trim() || (!editing && !reviewed)} onClick={() => void mutate(editing ? { action: "stage", skillId: editing.id, revision: editing.revision, content, source, requirements } : { action: "install", name, content, source, requirements, reviewed })}>{editing ? "Stage skill update" : "Install skill"}</button><button type="button" className={button} onClick={reset}>Clear skill draft</button></div>
    </div></details>
    <details className="rounded-lg border border-white/10 p-3"><summary className="cursor-pointer text-xs text-neutral-300">Runtime capability matrix</summary><p className="mt-3 text-xs text-neutral-500">Support describes the configured runtime. Provider credentials, model vision support and host availability are checked separately.</p><table className="mt-3 w-full text-left text-xs text-neutral-400"><thead><tr><th className="py-2">Capability</th><th>Support</th><th>Limits</th></tr></thead><tbody>{capabilities.map((item) => <tr key={item.capability} className="border-t border-white/10"><td className="py-2 pr-3">{item.capability}</td><td className="pr-3">{item.support}</td><td>{item.detail}</td></tr>)}</tbody></table></details>
  </section>
}

function SkillReview({ skill, busy, onMutate, onEdit }: { skill: Skill; busy: boolean; onMutate: (body: unknown) => Promise<void>; onEdit: () => void }) {
  const [selected, setSelected] = useState(skill.versions[0]?.id ?? "")
  const [reviewed, setReviewed] = useState(false)
  const version = skill.versions.find((item) => item.id === selected)
  return <details className="rounded-lg border border-white/10 p-3 text-xs text-neutral-400"><summary className="cursor-pointer">{skill.name} · {skill.enabled ? `active v${skill.activeVersion}` : "disabled"}</summary><div className="mt-3 space-y-3"><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={onEdit}>Edit skill draft</button><button type="button" className={button} disabled={busy || !skill.enabled} onClick={() => void onMutate({ action: "disable", skillId: skill.id, revision: skill.revision })}>Disable skill</button></div><select aria-label={`Review ${skill.name} version`} className={field} value={selected} onChange={(event) => { setSelected(event.target.value); setReviewed(false) }}>{skill.versions.map((item) => <option key={item.id} value={item.id}>Version {item.version}{item.version === skill.activeVersion ? " · active" : ""}</option>)}</select>{version ? <><p>Source: {version.source}</p><p>Required: {version.requirements.map((item) => `${item.domain}:${item.access}${item.toolkit ? ` (${item.toolkit})` : ""}`).join(", ") || "No declared requirements"}</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded bg-black/20 p-3">{version.content}</pre><label className="flex gap-2"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />I reviewed this version, its source and required capabilities.</label><button type="button" className={button} disabled={busy || !reviewed || (skill.enabled && version.version === skill.activeVersion)} onClick={() => void onMutate({ action: "activate", skillId: skill.id, revision: skill.revision, versionId: version.id, hash: version.hash, reviewed })}>{version.version < skill.activeVersion ? "Roll back to reviewed version" : "Activate reviewed version"}</button></> : null}</div></details>
}
