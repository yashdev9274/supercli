"use client"

import { DEFAULT_AGENT_CAPABILITIES } from "../../nova/agents/capabilities"
import { AgentCapabilitySettings } from "./agent-capability-settings"
import { useEffect, useState } from "react"
import { BotAvatar, type BotAvatarType } from "bot-avatars"
import { Bell, Check, ChevronRight, Loader2, Upload } from "@/modules/nova-web/nova-icons"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { updateAgent } from "@/modules/nova-web/api"
import { AgentModelPicker, AGENT_COLORS } from "@/modules/nova-web/components/agents"
import { AgentHostPicker } from "./agent-host-picker"
import type { ExecutionHost } from "../../nova/agents/host-contract"
import { AgentRoutinesCard } from "@/modules/nova-web/components/agent-routines-card"
import { CLOUD_MODELS, modelChipLabel, type HarnessProvider, type NovaEffort } from "@/modules/nova-web/models"
import { modelLogo, PROVIDER_LOGOS } from "@/modules/nova-web/model-logos"
import type { NovaAgent } from "@/modules/nova-web/types"

export function AgentSettingsCard({ agent, onClose, onSaved }: { agent: NovaAgent | null; onClose: () => void; onSaved: (agent: NovaAgent) => void }) {
  const [capabilities, setCapabilities] = useState(DEFAULT_AGENT_CAPABILITIES)
  const [host, setHost] = useState<ExecutionHost>({ kind: "cloud" })
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [modelDialogOpen, setModelDialogOpen] = useState(false)
  const [colorDialogOpen, setColorDialogOpen] = useState(false)
  const [publishDialogOpen, setPublishDialogOpen] = useState(false)
  const [routinesOpen, setRoutinesOpen] = useState(false)
  const [modelProvider, setModelProvider] = useState<HarnessProvider>("supercode")
  const [model, setModel] = useState(CLOUD_MODELS[0]?.id ?? "")
  const [effort, setEffort] = useState<NovaEffort>("high")
  const [chatColor, setChatColor] = useState("#3b93ed")
  const [instructions, setInstructions] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!agent) return
    setCapabilities(agent.capabilities ?? DEFAULT_AGENT_CAPABILITIES)
    setHost(agent.executionHost ?? { kind: "cloud" })
    setName(agent.name)
    setDescription(agent.description)
    setModelProvider((agent.provider || "supercode") as HarnessProvider)
    setModel(agent.model || CLOUD_MODELS[0]?.id || "")
    setEffort((agent.effort || "high") as NovaEffort)
    setChatColor(agent.avatarColor || "#3b93ed")
    setInstructions(agent.instructions)
    setError(null)
  }, [agent])

  async function savePatch(patch: Parameters<typeof updateAgent>[1], close?: () => void) {
    if (!agent || saving) return
    setSaving(true)
    setError(null)
    try {
      const result = await updateAgent(agent.id, patch)
      onSaved(result.agent)
      close?.()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save agent settings")
    } finally {
      setSaving(false)
    }
  }

  function publish() {
    return savePatch({ capabilities, executionHost: host, provider: modelProvider, model, effort, avatarColor: chatColor, instructions: instructions.trim() || agent?.instructions, status: "active" }, () => setPublishDialogOpen(false))
  }

  function saveChanges() {
    if (!name.trim() || !instructions.trim()) return
    return savePatch({ capabilities, executionHost: host, name: name.trim(), description: description.trim(), instructions: instructions.trim(), provider: modelProvider, model, effort, avatarColor: chatColor }, onClose)
  }

  const selectedLogo = PROVIDER_LOGOS[modelProvider] ?? modelLogo({ id: model, provider: modelProvider, label: modelChipLabel(modelProvider, model), desc: "" })
  const updatedLabel = agent ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(agent.updatedAt)) : ""

  return (
    <Dialog open={agent !== null && !routinesOpen} onOpenChange={(open) => { if (!open && !saving) { setRoutinesOpen(false); onClose() } }}>
      <DialogContent className="max-h-[calc(100vh-24px)] gap-0 overflow-y-auto rounded-xl border-white/[0.08] bg-[#151517] p-0 text-[#f2f2f2] shadow-2xl sm:max-w-[800px]">
        {agent ? (
          <div className="p-4 sm:p-6">
            <DialogTitle className="sr-only">Settings for {agent.name}</DialogTitle>
            <div className="flex flex-col items-center border-b border-white/[0.08] pb-5">
              <BotAvatar type={(agent.avatarType as BotAvatarType) || "clover"} color={chatColor} size={66} state="default" seed={agent.id.length / 10} interactive={false} />
            </div>

            <div className="mt-5 space-y-4">
              <label className="block text-[12px] text-[#e4e4e4]">Name<input value={name} onChange={(event) => setName(event.target.value)} className="mt-1.5 h-9 w-full rounded-lg border border-white/[0.08] bg-[#0e0e10] px-3 text-[13px] text-white outline-none focus:border-white/25" /></label>
              <label className="block text-[12px] text-[#e4e4e4]">Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} className="mt-1.5 min-h-20 w-full resize-y rounded-lg border border-white/[0.08] bg-[#0e0e10] px-3 py-2 text-[13px] leading-5 text-white outline-none focus:border-white/25" /></label>
              <label className="block text-[12px] text-[#e4e4e4]">Instructions<textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} className="mt-1.5 min-h-28 w-full resize-y rounded-lg border border-white/[0.08] bg-[#0e0e10] px-3 py-2 text-[13px] leading-5 text-white outline-none focus:border-white/25" /></label>
            </div>

            <div className="mt-5"><AgentCapabilitySettings value={capabilities} onChange={setCapabilities} /><AgentHostPicker userId={agent.ownerUserId} value={host} onChange={setHost} /></div>
            <SettingsSection title="Brain">
              <SettingsRow icon={<ProviderLogo src={selectedLogo.src} alt={`${modelProvider} logo`} monochrome={selectedLogo.monochrome} />} label="Model" value={modelChipLabel(modelProvider, model)} onClick={() => setModelDialogOpen(true)} />
              <SettingsRow icon={<span className="size-3.5 rounded-full" style={{ backgroundColor: chatColor }} />} label="Chat color" value={colorLabel(chatColor)} onClick={() => setColorDialogOpen(true)} />
            </SettingsSection>
            <SettingsSection title="Does">
              <SettingsRow icon={<Bell />} label="Routines" value="Schedule this agent" onClick={() => setRoutinesOpen(true)} />
              <SettingsRow icon={<Upload />} label="Activate agent" value={agent.status === "active" ? "Active" : "Inactive"} onClick={() => setPublishDialogOpen(true)} />
            </SettingsSection>

            {error ? <p role="alert" className="mt-4 text-[12px] text-red-300">{error}</p> : null}
            <div className="mt-5 flex justify-end gap-2 border-t border-white/[0.08] pt-4">
              <button type="button" onClick={onClose} disabled={saving} className="rounded-lg px-3 py-2 text-[12px] text-[#d0d0d0] hover:bg-white/[0.06]">Cancel</button>
              <button type="button" onClick={() => void saveChanges()} disabled={saving || !name.trim() || !instructions.trim()} className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-[12px] font-medium text-[#171717] hover:bg-[#d9d9d9] disabled:opacity-40">{saving ? <Loader2 className="size-3.5 animate-spin" /> : null}{saving ? "Saving…" : "Save changes"}</button>
            </div>
          </div>
        ) : null}
      </DialogContent>

      <Dialog open={modelDialogOpen} onOpenChange={setModelDialogOpen}>
        <DialogContent className="gap-0 rounded-xl border-white/[0.08] bg-[#151517] p-5 text-[#f2f2f2] sm:max-w-[440px]">
          <DialogTitle className="text-[13px] font-medium">Choose model</DialogTitle>
          <DialogDescription className="mt-1 text-xs text-[#c0c0c0]">This model will be used for new chats and scheduled routines.</DialogDescription>
          <div className="mt-4"><AgentModelPicker provider={modelProvider} model={model} effort={effort} onEffortChange={setEffort} onChange={(selection) => { setModelProvider(selection.provider); setModel(selection.model) }} /></div>
          <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setModelDialogOpen(false)} className="rounded-lg px-3 py-2 text-[12px] text-[#d0d0d0] hover:bg-white/[0.06]">Done</button><button type="button" onClick={() => void savePatch({ provider: modelProvider, model, effort }, () => setModelDialogOpen(false))} disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-[12px] font-medium text-[#171717] disabled:opacity-40">{saving ? <Loader2 className="size-3.5 animate-spin" /> : null}Save model</button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={colorDialogOpen} onOpenChange={setColorDialogOpen}>
        <DialogContent className="gap-0 rounded-xl border-white/[0.08] bg-[#151517] p-5 text-[#f2f2f2] sm:max-w-[360px]">
          <DialogTitle className="text-[13px] font-medium">Choose chat color</DialogTitle>
          <DialogDescription className="mt-1 text-xs text-[#c0c0c0]">This color identifies the agent across Nova chats.</DialogDescription>
          <div className="mt-5 grid grid-cols-8 gap-3">{AGENT_COLORS.map((color) => <button key={color} type="button" aria-label={`Use ${color} chat color`} aria-pressed={chatColor === color} onClick={() => { setChatColor(color); void savePatch({ avatarColor: color }, () => setColorDialogOpen(false)) }} className="flex size-7 items-center justify-center rounded-full border border-transparent transition hover:scale-110" style={{ backgroundColor: color }}>{chatColor === color ? <Check className="size-3.5 text-white drop-shadow" /> : null}</button>)}</div>
        </DialogContent>
      </Dialog>

      <Dialog open={publishDialogOpen} onOpenChange={setPublishDialogOpen}>
        <DialogContent className="gap-0 rounded-xl border-white/[0.08] bg-[#151517] p-5 text-[#f2f2f2] sm:max-w-[420px]">
          <DialogTitle className="text-[13px] font-medium">Activate {agent?.name ?? "agent"}?</DialogTitle>
          <DialogDescription className="mt-1 text-xs leading-5 text-[#c0c0c0]">Activating keeps this agent private and available to you. Active routines will run automatically at their scheduled times.</DialogDescription>
          <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setPublishDialogOpen(false)} className="rounded-lg px-3 py-2 text-[12px] text-[#d0d0d0] hover:bg-white/[0.06]">Cancel</button><button type="button" onClick={() => void publish()} disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-[12px] font-medium text-[#171717] disabled:opacity-40">{saving ? <Loader2 className="size-3.5 animate-spin" /> : null}{saving ? "Activating…" : "Activate agent"}</button></div>
        </DialogContent>
      </Dialog>

      {error ? <p role="alert" className="fixed bottom-5 left-1/2 z-[100] -translate-x-1/2 rounded-lg border border-red-400/20 bg-[#2a1717] px-3 py-2 text-[12px] text-red-300">{error}</p> : null}
      {agent && routinesOpen ? <AgentRoutinesCard agentId={agent.id} onClose={() => setRoutinesOpen(false)} /> : null}
    </Dialog>
  )
}

function SettingsSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="mt-5"><p className="mb-2 text-[11px] font-medium text-[#c0c0c0]">{title}</p><div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0e0e10]">{children}</div></section>
}

function SettingsRow({ icon, label, value, onClick }: { icon: React.ReactNode; label: string; value?: string; onClick?: () => void }) {
  return <button type="button" onClick={onClick} className="flex min-h-[66px] w-full items-center gap-3 border-b border-white/[0.08] px-4 text-left last:border-b-0 hover:bg-white/[0.035]"><span className="flex size-5 shrink-0 items-center justify-center text-[#e4e4e4] [&>svg]:size-4">{icon}</span><span className="min-w-0 flex-1"><span className="block text-[13px] text-[#f2f2f2]">{label}</span>{value ? <span className="mt-1 block truncate text-[12px] text-[#c0c0c0]">{value}</span> : null}</span><ChevronRight className="size-4 shrink-0 text-[#c0c0c0]" /></button>
}

function ProviderLogo({ src, alt, monochrome }: { src: string; alt: string; monochrome: boolean }) {
  return <span className="flex size-5 items-center justify-center overflow-hidden rounded-md border border-white/[0.08] bg-white/[0.08]"><img src={src} alt={alt} className={`size-4 object-contain ${monochrome ? "brightness-0 invert opacity-80" : ""}`} /></span>
}

function colorLabel(color: string) {
  const index = AGENT_COLORS.indexOf(color)
  return ["Blue", "Red", "Orange", "Yellow", "Lime", "Mint", "Teal", "Sky", "Indigo", "Violet", "Magenta", "Pink", "Crimson", "Ochre", "Sand", "Gray"][index] ?? "Custom"
}
