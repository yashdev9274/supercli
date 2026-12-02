import { useEffect, useRef, useState } from "react"
import { ArrowUp, Mic, Plus, X } from "lucide-react"
import type { DesktopUserAttachment } from "@super/nova/desktop"

import { readSelectedAttachments } from "./attachments"
import { useDesktopPreferences } from "./preferences"

export function Composer({ draft, onChange, mode, onModeChange, compact = false, creating = false, onCreate, onStop, projectContext = false, blocked = "", stopKind = "cloud", stopping = false, attachments = [], onAttachmentsChange, attachmentsDisabled = "" }: {
  draft: string
  onChange: (value: string) => void
  mode: "chat" | "plan" | "agent"
  onModeChange: (value: "chat" | "plan" | "agent") => void
  compact?: boolean
  creating?: boolean
  onCreate?: () => void
  onStop?: () => void
  projectContext?: boolean
  blocked?: string
  stopKind?: "cloud" | "local"
  stopping?: boolean
  attachments?: DesktopUserAttachment[]
  onAttachmentsChange?: (files: DesktopUserAttachment[]) => void
  attachmentsDisabled?: string
}) {
  const { preferences } = useDesktopPreferences()
  const picker = useRef<HTMLInputElement>(null)
  const selection = useRef(0)
  const [reading, setReading] = useState(false)
  const [attachmentError, setAttachmentError] = useState("")
  useEffect(() => () => { selection.current += 1 }, [])
  const canSend = Boolean(onCreate && draft.trim() && !creating && !blocked && !reading && !(attachments.length && attachmentsDisabled))
  async function selectFiles(files: File[]) {
    const request = ++selection.current
    setReading(true)
    setAttachmentError("")
    try {
      const next = await readSelectedAttachments(files, attachments)
      if (selection.current === request) onAttachmentsChange?.(next)
    } catch (error) {
      if (selection.current === request) setAttachmentError(error instanceof Error ? error.message : "Could not read the selected files")
    } finally {
      if (selection.current === request) setReading(false)
    }
  }
  return <div className={`composer ${compact ? "composer-compact" : ""}`}>
    <input ref={picker} type="file" multiple hidden aria-label="Choose text or image files" disabled={creating || reading || Boolean(attachmentsDisabled) || !onAttachmentsChange} onChange={(event) => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ""
      if (files.length) void selectFiles(files)
    }} />
    {attachments.length > 0 && <ul aria-label="Selected attachments" style={{ listStyle: "none", margin: "8px 12px", padding: 0, display: "flex", flexWrap: "wrap", gap: 8 }}>
      {attachments.map((file) => <li key={file.id} style={{ display: "flex", alignItems: "center", gap: 6, maxWidth: "100%" }}>
        <span style={{ overflowWrap: "anywhere" }}>{file.name} · {Math.ceil(file.size / 1024)} KiB</span>
        <button type="button" aria-label={`Remove ${file.name}`} disabled={creating || reading || !onAttachmentsChange} onClick={() => { onAttachmentsChange?.(attachments.filter((item) => item.id !== file.id)); setAttachmentError("") }}><X size={14} /></button>
      </li>)}
    </ul>}
    {attachmentError && <p className="create-error" role="alert">{attachmentError}</p>}
    {reading && <p className="composer-notice" role="status">Reading selected files…</p>}
    <textarea onKeyDown={(event) => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.shiftKey && (preferences.sendOnEnter || event.metaKey || event.ctrlKey) && canSend) { event.preventDefault(); onCreate?.() }
    }} aria-label="Message to Nova" value={draft} onChange={(event) => onChange(event.target.value)} placeholder="Ask Nova anything…" rows={compact ? 2 : 3} />
    <div className="composer-footer"><div className="composer-options">
      <button type="button" disabled={creating || reading || Boolean(attachmentsDisabled) || !onAttachmentsChange || attachments.length >= 16} onClick={() => picker.current?.click()} title={attachmentsDisabled || "Choose text or images · 2 MiB each, 5 MiB total, up to 16 files"} aria-label="Add attachment"><Plus size={16} /></button>
      <select aria-label="Mode" value={mode} disabled={creating || reading} onChange={(event) => onModeChange(event.target.value as "chat" | "plan" | "agent")}><option value="chat">Chat</option><option value="plan">Plan</option><option value="agent" disabled={!projectContext}>Agent</option></select>
    </div><div className="composer-options"><button disabled title="Voice is coming to desktop" aria-label="Voice input"><Mic size={16} /></button>{creating && onStop ? <button disabled={stopping} onClick={onStop} aria-label={stopKind === "local" ? "Stop local task" : "Stop observing"} title={stopKind === "local" ? "Stop the dedicated local agent and wait for its process to exit" : "Stop observing; the hosted run may continue"}>{stopping ? "Stopping…" : stopKind === "local" ? "Stop local task" : "Stop viewing"}</button> : <button className="send-button" disabled={!canSend} onClick={onCreate} title="Send message" aria-label="Send message"><ArrowUp size={16} /></button>}</div></div>
    <div className="composer-notice">{blocked || attachmentsDisabled || (projectContext ? "Project chat · Up to eight small workspace text files plus your selected attachments are shared with the cloud model. Changes require your action." : attachments.length ? "Cloud chat · Selected files are shared with the model when you send. No project files are read." : "Cloud chat · No local project files are shared.")}</div>
  </div>
}
