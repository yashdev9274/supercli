"use client"

import Image from "next/image"
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  AtSign,
  AudioLines,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  File,
  FileText,
  Image as ImageIcon,
  Monitor,
  Plus,
  Search,
  X,
} from "@/modules/nova-web/nova-icons"

import { Composer as ElementComposer, ComposerToolbar, ComposerSend, ComposerAttachmentChip } from "@/components/assistant-ui/elements/composer"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { MACHINE_SIZES, isPremiumMachineSize, machineSizeLabel, machineSizeSchema } from "@/modules/nova/sandbox/machine-sizes"
import { useMachineSettings } from "@/modules/nova-web/machine-settings"
import { imageDataUrl, type LocalAttachment } from "@/modules/nova/attachments/contracts"
import { captureScreen } from "@/modules/nova-web/screen-capture"
import type { NovaReference, ReferenceKind } from "@/modules/nova/references/contracts"
import {
  filesFromClipboard,
  filesFromDataTransfer,
  mergeLocalAttachments,
  pickLocalFiles,
  readLocalFile,
} from "@/modules/nova-web/local-files"
import {
  isLocalFileReferenceId,
  localPathFromReferenceId,
  pickLocalWorkspaceFolder,
  readLocalWorkspaceFile,
  type LocalWorkspaceState,
} from "@/modules/nova-web/local-workspace"
import {
  addReference,
  filterReferenceCategories,
  insertMentionTrigger,
  moveMentionIndex,
  parseMentionQuery,
  REFERENCE_CATEGORIES,
  replaceMentionQuery,
  type MentionQuery,
} from "@/modules/nova-web/mention-helpers"
import {
  BYOK_PROVIDERS,
  CLAUDE_AGENT_MODELS,
  CLOUD_MODELS,
  CURSOR_AGENT_MODELS,
  DEVIN_AGENT_MODELS,
  DROID_AGENT_MODELS,
  GEMINI_AGENT_MODELS,
  OPENCODE_AGENT_MODELS,
  DEFAULT_NOVA_MODEL,
  DEFAULT_NOVA_PROVIDER,
  HARNESS_PROVIDERS,
  menuId,
  modelChipLabel,
  modelsForProvider,
  NOVA_EFFORTS,
  NOVA_AGENT_MODES,
  CODEX_EFFORT_LABELS,
  type HarnessProvider,
  type NovaAgentMode,
  type NovaEffort,
  type NovaModelEntry,
} from "@/modules/nova-web/models"

import { useCodexCatalog } from "../codex-catalog"
import { modelLogo, PROVIDER_LOGOS } from "../model-logos"
import { codexModelEntries } from "../model-settings"
import { MentionPicker, mentionOptionId, ReferenceIcon, useReferenceSearch } from "./mention-picker"
import { useProviderConnectionStates } from "./provider-connections"
import { useLocalAgentConnection } from "../local-agent-connection"
import { PROVIDER_INTEGRATION_BY_ID } from "@/modules/nova-web/provider-integrations"

const EMPTY_REFERENCES: NovaReference[] = []
const EMPTY_LOCAL_FILES: LocalAttachment[] = []

type MentionState = {
  draft: string
  range: MentionQuery
  kind: ReferenceKind | null
  activeIndex: number
  session: number
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  large = false,
  disabled = false,
  streaming = false,
  placeholder,
  className,
  model = DEFAULT_NOVA_MODEL,
  provider = DEFAULT_NOVA_PROVIDER,
  effort = "low",
  mode = "agent",
  onModelChange,
  onEffortChange,
  onModeChange,
  references = EMPTY_REFERENCES,
  onReferencesChange,
  localFiles = EMPTY_LOCAL_FILES,
  onLocalFilesChange,
  onLocalProjectChange,
  projectLocked = false,
  modelLocked = false,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onStop?: () => void
  large?: boolean
  disabled?: boolean
  streaming?: boolean
  placeholder?: string
  className?: string
  model?: string
  provider?: HarnessProvider
  effort?: NovaEffort
  mode?: NovaAgentMode
  onModelChange?: (selection: { provider: HarnessProvider; model: string }) => void
  onEffortChange?: (effort: NovaEffort) => void
  onModeChange?: (mode: NovaAgentMode) => void
  references?: NovaReference[]
  onReferencesChange?: (references: NovaReference[]) => void
  localFiles?: LocalAttachment[]
  onLocalFilesChange?: (files: LocalAttachment[]) => void
  onLocalProjectChange?: (project: LocalWorkspaceState) => void
  projectLocked?: boolean
  modelLocked?: boolean
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const attachRef = useRef<HTMLButtonElement>(null)
  const machine = useMachineSettings()
  const pickerRef = useRef<HTMLDivElement>(null)
  const composingRef = useRef(false)
  const [openMenu, setOpenMenu] = useState<"attach" | "model" | "effort" | "mode" | null>(null)
  const attachMenuOpen = openMenu === "attach"
  function setMenu(menu: "attach" | "model" | "effort" | "mode", open: boolean) {
    setOpenMenu((current) => open ? menu : current === menu ? null : current)
  }
  const [localFileBusy, setLocalFileBusy] = useState(false)
  const [localFileError, setLocalFileError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const dragDepthRef = useRef(0)
  const sessionRef = useRef(0)
  const pendingCaretRef = useRef<{ value: string; caret: number } | null>(null)
  const [mention, setMention] = useState<MentionState | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const [referenceAnnouncement, setReferenceAnnouncement] = useState("")
  const pickerId = useId()
  const hintId = `${pickerId}-hint`
  const referencesEnabled = !!onReferencesChange && !disabled && !streaming
  const localFilesEnabled = !!onLocalFilesChange && !disabled && !streaming && !localFileBusy
  const attachEnabled = !disabled && !streaming
  const pickerOpen = referencesEnabled && mention !== null && mention.draft === value
  const categories = filterReferenceCategories(pickerOpen ? mention.range.query : "")
  const search = useReferenceSearch(pickerOpen ? mention.kind : null, pickerOpen ? mention.range.query : "", mention?.session ?? 0)
  const optionCount = pickerOpen && mention.kind ? search.items.length : categories.length
  const activeIndex = Math.max(0, Math.min(mention?.activeIndex ?? 0, optionCount - 1))
  const canSend = (value.trim().length > 0 || localFiles.length > 0) && !disabled && !streaming && !localFileBusy
  const slashCommands = [
    { name: "/computer-use", description: "Use this computer to complete a task" },
    { name: "/eve", description: "Run a read-only task in the background" },
    { name: "/eve-resume", description: "Resume observing a background run" },
  ].filter((command) => /^\/[a-z-]*$/i.test(value.trim()) && command.name.startsWith(value.trim().toLowerCase()))
  const codex = useCodexCatalog()
  const codexModel = codex.models.find((item) => item.id === model)
  const effortOptions = provider === "local" ? [] : provider === "codex" ? CODEX_EFFORT_LABELS.filter((item) => codexModel?.efforts.includes(item.id)) : NOVA_EFFORTS
  const effortMeta = CODEX_EFFORT_LABELS.find((item) => item.id === effort)!
  const chip = provider === "codex" ? `Codex · ${codexModel?.label ?? model}` : modelChipLabel(provider, model)

  const dismissMention = useCallback(() => setMention(null), [])

  useEffect(() => {
    if (!pickerOpen) return
    function onPointer(event: PointerEvent) {
      const target = event.target as Node
      if (pickerRef.current?.contains(target) || textareaRef.current?.contains(target) || attachRef.current?.contains(target)) return
      dismissMention()
    }
    document.addEventListener("pointerdown", onPointer)
    return () => document.removeEventListener("pointerdown", onPointer)
  }, [dismissMention, pickerOpen])

  useLayoutEffect(() => {
    const pending = pendingCaretRef.current
    const textarea = textareaRef.current
    if (!pending || !textarea || pending.value !== value) return
    pendingCaretRef.current = null
    textarea.focus({ preventScroll: true })
    textarea.setSelectionRange(pending.caret, pending.caret)
  }, [value, mention])

  function syncMention(textarea: HTMLTextAreaElement, userInput: boolean) {
    if (!userInput && pendingCaretRef.current) return
    const draft = textarea.value
    const range = parseMentionQuery(draft, textarea.selectionStart, textarea.selectionEnd)
    if (!referencesEnabled || !range) {
      setMention(null)
      return
    }
    const session = ++sessionRef.current
    setMention((previous) => {
      const current = previous?.draft === value || previous?.draft === draft ? previous : null
      if (!current && !userInput) return null
      const sameTrigger = current?.range.start === range.start
      return {
        draft,
        range,
        kind: sameTrigger ? current.kind : null,
        activeIndex: sameTrigger && current.range.query === range.query ? current.activeIndex : 0,
        session: sameTrigger ? current.session : session,
      }
    })
  }

  function openMention() {
    const textarea = textareaRef.current
    if (!referencesEnabled || !textarea) return
    setOpenMenu(null)
    const range = parseMentionQuery(value, textarea.selectionStart, textarea.selectionEnd)
    const edit = range
      ? { value, caret: textarea.selectionStart }
      : insertMentionTrigger(value, textarea.selectionStart, textarea.selectionEnd)
    const nextRange = range ?? parseMentionQuery(edit.value, edit.caret)
    if (!nextRange) return
    pendingCaretRef.current = edit
    setMention({ draft: edit.value, range: nextRange, kind: null, activeIndex: 0, session: ++sessionRef.current })
    if (edit.value !== value) onChange(edit.value)
  }


  async function handleCaptureScreen() {
    try {
      setLocalFileError(null)
      const file = await captureScreen()
      await ingestLocalFiles([file], "picker")
    } catch (error) {
      if (error instanceof Error && error.name === "NotAllowedError") return
      setLocalFileError(error instanceof Error ? error.message : "Could not capture the screen")
    }
  }

  async function ingestLocalFiles(picked: File[], source: "picker" | "paste" | "drop") {
    if (!localFilesEnabled || !onLocalFilesChange || picked.length === 0) return
    setOpenMenu(null)
    setLocalFileError(null)
    setLocalFileBusy(true)
    try {
      const read = await Promise.all(picked.map((file) => readLocalFile(file)))
      const ok = read.flatMap((item) => (item.ok ? [item.attachment] : []))
      const failed = read.flatMap((item) => (item.ok ? [] : [`${item.name}: ${item.error}`]))
      const merged = mergeLocalAttachments(localFiles, ok)
      onLocalFilesChange(merged.attachments)
      const notes = [...failed, ...merged.skipped]
      if (notes.length > 0) setLocalFileError(notes.slice(0, 3).join(" · "))
      const verb = source === "paste" ? "pasted" : source === "drop" ? "dropped" : "attached"
      setReferenceAnnouncement(
        ok.length > 0
          ? `${ok.length} file${ok.length === 1 ? "" : "s"} ${verb}.`
          : "No files attached.",
      )
    } catch (error) {
      setLocalFileError(error instanceof Error ? error.message : "Could not attach files")
    } finally {
      setLocalFileBusy(false)
      textareaRef.current?.focus({ preventScroll: true })
    }
  }

  async function handlePickLocalFiles() {
    if (!localFilesEnabled) return
    try {
      const picked = await pickLocalFiles()
      await ingestLocalFiles(picked, "picker")
    } catch (error) {
      setLocalFileError(error instanceof Error ? error.message : "Could not open the file picker")
    }
  }

  function onComposerDragEnter(event: React.DragEvent) {
    if (!localFilesEnabled) return
    if (![...event.dataTransfer.types].includes("Files")) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDragOver(true)
  }

  function onComposerDragLeave(event: React.DragEvent) {
    if (!localFilesEnabled) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragOver(false)
  }

  function onComposerDragOver(event: React.DragEvent) {
    if (!localFilesEnabled) return
    if (![...event.dataTransfer.types].includes("Files")) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
  }

  function onComposerDrop(event: React.DragEvent) {
    if (!localFilesEnabled) return
    event.preventDefault()
    dragDepthRef.current = 0
    setDragOver(false)
    const files = filesFromDataTransfer(event.dataTransfer)
    void ingestLocalFiles(files, "drop")
  }

  function onComposerPaste(event: React.ClipboardEvent) {
    if (!localFilesEnabled) return
    const files = filesFromClipboard(event.clipboardData)
    if (files.length === 0) return
    event.preventDefault()
    void ingestLocalFiles(files, "paste")
  }

  function pickCategory(kind: ReferenceKind | null) {
    if (!pickerOpen || !mention) return
    const edit = replaceMentionQuery(value, mention.range, "@")
    const range = parseMentionQuery(edit.value, edit.caret)
    if (!range) return
    pendingCaretRef.current = edit
    setMention({
      ...mention,
      draft: edit.value,
      range,
      kind,
      activeIndex: kind ? 0 : Math.max(0, REFERENCE_CATEGORIES.findIndex((category) => category.kind === mention.kind)),
    })
    if (edit.value !== value) onChange(edit.value)
  }

  async function pickReference(reference: NovaReference) {
    if (!pickerOpen || !mention) return

    // Local workspace files → attach file contents (browser can't resolve them server-side).
    if (isLocalFileReferenceId(reference.id)) {
      if (!localFilesEnabled || !onLocalFilesChange) return
      const path = localPathFromReferenceId(reference.id)
      if (!path) return
      setLocalFileBusy(true)
      setLocalFileError(null)
      try {
        const read = await readLocalWorkspaceFile(path)
        if (!read.ok) {
          setLocalFileError(`${read.name}: ${read.error}`)
          return
        }
        const merged = mergeLocalAttachments(localFiles, [read.attachment])
        onLocalFilesChange(merged.attachments)
        if (merged.skipped.length) setLocalFileError(merged.skipped.slice(0, 2).join(" · "))
        setReferenceAnnouncement(`${reference.label} attached from local folder.`)
        const edit = replaceMentionQuery(value, mention.range, "")
        pendingCaretRef.current = edit
        dismissMention()
        onChange(edit.value)
      } finally {
        setLocalFileBusy(false)
        textareaRef.current?.focus({ preventScroll: true })
      }
      return
    }

    if (!onReferencesChange) return
    const result = addReference(references, reference)
    if (result.status === "limit") return
    if (result.status === "added") onReferencesChange(result.references)
    setReferenceAnnouncement(`${reference.label} ${result.status === "added" ? "attached" : "is already attached"}.`)
    const edit = replaceMentionQuery(value, mention.range, "")
    pendingCaretRef.current = edit
    dismissMention()
    onChange(edit.value)
  }

  async function handleOpenLocalFolder() {
    if (!localFilesEnabled || projectLocked) return
    setLocalFileBusy(true)
    setLocalFileError(null)
    try {
      const state = await pickLocalWorkspaceFolder()
      if (!state) return
      search.refreshLocalWorkspace()
      onLocalProjectChange?.(state)
      setReferenceAnnouncement(
        state.projectId
          ? `Local project “${state.displayName}” saved · ${state.entries.length} files indexed and searchable.`
          : `Local folder “${state.rootName}” linked · ${state.entries.length} files searchable.`,
      )
    } catch (error) {
      setLocalFileError(error instanceof Error ? error.message : "Could not open local folder")
    } finally {
      setLocalFileBusy(false)
      textareaRef.current?.focus({ preventScroll: true })
    }
  }

  return (
    <ElementComposer
      data-streaming={streaming || undefined}
      onDragEnter={onComposerDragEnter}
      onDragLeave={onComposerDragLeave}
      onDragOver={onComposerDragOver}
      onDrop={onComposerDrop}
      className={cn(
        "nova-ai max-w-none rounded-[24px] border border-[color:var(--chat-border,rgba(255,255,255,0.10))] bg-[var(--chat-surface,#161618)] shadow-[0_8px_32px_rgba(0,0,0,0.12)] transition-colors focus-within:border-white/20",
        dragOver && "border-[#2dd4bf]/55 bg-[#2dd4bf]/[0.04] ring-1 ring-[#2dd4bf]/30",
        className,
      )}
    >
      {slashCommands.length > 0 && !slashDismissed && !disabled && !streaming ? <div role="listbox" aria-label="Slash commands" className="absolute bottom-[calc(100%+8px)] left-0 z-40 w-80 max-w-full rounded-xl border border-white/10 bg-[#1a1a1c] p-1.5 shadow-xl">
        {slashCommands.map((command, index) => <button type="button" role="option" aria-selected={index === Math.min(slashIndex, slashCommands.length - 1)} key={command.name}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { onChange(`${command.name} `); textareaRef.current?.focus() }}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-neutral-400">
          <span className="font-mono text-xs text-[#f2f2f2]">{command.name}</span><span className="text-xs text-[#f2f2f2]">{command.description}</span>
        </button>)}
      </div> : null}
      {dragOver ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-[#0a0a0a]/55 text-[13px] font-medium text-[#d7f5ef]">
          Drop files, photos, or documents
        </div>
      ) : null}
      <div className="px-3.5 pt-3">
        <textarea
          ref={textareaRef}
          value={value}
          disabled={disabled || streaming}
          aria-label="Message to Nova"
          role="combobox"
          onPaste={onComposerPaste}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={pickerOpen}
          aria-controls={pickerOpen ? pickerId : undefined}
          aria-activedescendant={pickerOpen && optionCount > 0 ? mentionOptionId(pickerId, activeIndex) : undefined}
          aria-describedby={referencesEnabled ? hintId : undefined}
          onChange={(event) => {
            setSlashDismissed(false)
            setSlashIndex(0)
            onChange(event.target.value)
            syncMention(event.target, true)
          }}
          onSelect={(event) => syncMention(event.currentTarget, false)}
          onCompositionStart={() => { composingRef.current = true }}
          onCompositionEnd={(event) => {
            composingRef.current = false
            syncMention(event.currentTarget, true)
          }}
          onKeyDown={(event) => {
            if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            if (!slashDismissed && slashCommands.length && !pickerOpen) {
              if (event.key === "Escape") { event.preventDefault(); setSlashDismissed(true); return }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                setSlashIndex((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + slashCommands.length) % slashCommands.length)
                return
              }
              if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
                event.preventDefault()
                onChange(`${slashCommands[Math.min(slashIndex, slashCommands.length - 1)].name} `)
                return
              }
            }
            if (pickerOpen && mention) {
              if (event.key === "Escape") {
                event.preventDefault()
                event.stopPropagation()
                dismissMention()
                return
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                setMention({ ...mention, activeIndex: moveMentionIndex(activeIndex, event.key === "ArrowDown" ? 1 : -1, optionCount) })
                return
              }
              if (event.key === "ArrowLeft" && mention.kind) {
                event.preventDefault()
                pickCategory(null)
                return
              }
              if (event.key === "ArrowRight" && !mention.kind) {
                const category = categories[activeIndex]
                if (category) {
                  event.preventDefault()
                  pickCategory(category.kind)
                }
                return
              }
              if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
                if (event.key === "Tab" && optionCount === 0) {
                  dismissMention()
                  return
                }
                event.preventDefault()
                if (!mention.kind) {
                  const category = categories[activeIndex]
                  if (category) pickCategory(category.kind)
                } else if (search.status === "error") {
                  search.retry()
                } else {
                  const reference = search.items[activeIndex]
                  if (reference) void pickReference(reference)
                }
                return
              }
              if (event.key === "Tab") dismissMention()
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault()
              if (canSend) onSubmit()
            }
          }}
          rows={large ? 3 : 2}
          placeholder={placeholder ?? "Ask Nova, paste or drop files, @mention refs"}
          className={cn(
            "w-full resize-none bg-transparent text-[14px] leading-6 text-[var(--chat-text,#ececec)] outline-none placeholder:text-[var(--chat-muted,#5a5a5a)] disabled:opacity-60",
            large ? "min-h-[64px]" : "min-h-[48px] max-h-[160px]",
          )}
        />
        <p id={hintId} className="sr-only">
          Paste or drop files, photos, and documents to attach them. Type @ to mention a reference.
          Use Up and Down to navigate, Enter or Tab to select, Right to open a category, Left to go back, and Escape to close.
        </p>
      </div>

      {references.length > 0 || localFiles.length > 0 ? (
        <ul aria-label="Attachments" className="flex flex-wrap gap-1.5 px-3.5 pb-2">
          {localFiles.map((file) => {
            const thumb = imageDataUrl(file)
            const KindIcon = file.kind === "image" ? ImageIcon : file.kind === "document" ? FileText : File
            if (!thumb) return (
              <li key={file.id} className="min-w-0">
                <ComposerAttachmentChip
                  attachment={{ name: file.name, meta: `${file.kind} · ${Math.max(1, Math.round(file.size / 1024))} KB`, state: "done", kind: "text" }}
                  onRemove={localFilesEnabled ? () => {
                    onLocalFilesChange?.(localFiles.filter((item) => item.id !== file.id))
                    setReferenceAnnouncement(`${file.name} removed.`)
                    textareaRef.current?.focus({ preventScroll: true })
                  } : undefined}
                />
              </li>
            )
            return (
              <li
                key={file.id}
                title={`${file.name} · ${file.kind} · ${Math.max(1, Math.round(file.size / 1024))}KB`}
                className="flex max-w-full items-center gap-1.5 rounded-md border border-[#2dd4bf]/25 bg-[#2dd4bf]/[0.08] py-0.5 pl-1.5 pr-0.5 text-[12px] text-[#d7f5ef]"
              >
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumb} alt="" className="size-5 shrink-0 rounded object-cover" />
                ) : (
                  <KindIcon className="size-3.5 shrink-0 text-[#2dd4bf]" />
                )}
                <span className="max-w-[180px] truncate">{file.name}</span>
                <button
                  type="button"
                  disabled={!localFilesEnabled}
                  aria-label={`Remove ${file.name}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onLocalFilesChange?.(localFiles.filter((item) => item.id !== file.id))
                    setReferenceAnnouncement(`${file.name} removed.`)
                    textareaRef.current?.focus({ preventScroll: true })
                  }}
                  className="flex size-6 shrink-0 items-center justify-center rounded text-[#f2f2f2] hover:bg-white/[0.07] hover:text-white focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-40"
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              </li>
            )
          })}
          {references.map((reference) => (
            <li key={`${reference.kind}:${reference.id}`} title={`${reference.label}${reference.description ? ` · ${reference.description}` : ""}`} className="flex max-w-full items-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.035] py-0.5 pl-2 pr-0.5 text-[12px] text-[#f2f2f2]">
              <ReferenceIcon kind={reference.kind} className="size-3 text-[#f2f2f2]" />
              <span className="max-w-[200px] truncate">{reference.label}</span>
              <button
                type="button"
                disabled={!referencesEnabled}
                aria-label={`Remove ${reference.label} reference`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onReferencesChange?.(references.filter((item) => item.kind !== reference.kind || item.id !== reference.id))
                  setReferenceAnnouncement(`${reference.label} removed.`)
                  textareaRef.current?.focus({ preventScroll: true })
                }}
                className="flex size-6 shrink-0 items-center justify-center rounded text-[#f2f2f2] hover:bg-white/[0.07] hover:text-white focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-40"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {localFileError ? (
        <p className="px-3.5 pb-2 text-[11px] leading-4 text-amber-300/90">{localFileError}</p>
      ) : null}
      <p role="status" aria-live="polite" className="sr-only">{referenceAnnouncement}</p>

      <ComposerToolbar className="relative flex-wrap justify-start gap-1.5 px-2.5 pb-2.5">
        <DropdownMenu open={attachMenuOpen && attachEnabled} onOpenChange={(open) => {
          setMenu("attach", open)
          if (open) dismissMention()
        }}>
          <DropdownMenuTrigger asChild>
            <button ref={attachRef} type="button" disabled={!attachEnabled}
              aria-label="Attachments and machine size"
              title={`Machine size: ${machineSizeLabel(machine.size)}`}
              className="flex size-7 items-center justify-center rounded-full bg-white/[0.035] text-[#f2f2f2] hover:bg-white/[0.08] hover:text-white focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-40">
              <Plus className="size-4" strokeWidth={1.75} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" collisionPadding={12}
            onCloseAutoFocus={(event) => event.preventDefault()}
            className="nova-dropdown dark min-w-[240px] rounded-xl border-white/10 bg-[#1a1a1a] text-[#f2f2f2] shadow-2xl">
            {localFilesEnabled ? (
              <DropdownMenuItem onSelect={() => void handlePickLocalFiles()}>
                <File className="size-3.5 text-[#2dd4bf]" />Files, photos, documents
              </DropdownMenuItem>
            ) : null}
            {localFilesEnabled ? <DropdownMenuItem onSelect={() => void handleCaptureScreen()}>
              <Monitor className="size-3.5 text-[#2dd4bf]" />Capture screen
            </DropdownMenuItem> : null}
            {referencesEnabled ? (
              <DropdownMenuItem onSelect={openMention}>
                <AtSign className="size-3.5" />Mention @
              </DropdownMenuItem>
            ) : null}
            {localFilesEnabled || referencesEnabled ? <DropdownMenuSeparator /> : null}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Cpu className="size-3.5" />Machine size
                <span className="ml-auto text-[11px] text-[#f2f2f2]">{machineSizeLabel(machine.size)}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent collisionPadding={12} sideOffset={6}
                  className="nova-dropdown dark max-h-[var(--radix-dropdown-menu-content-available-height)] w-[280px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl border-white/10 bg-[#1a1a1a] text-[#f2f2f2] shadow-2xl">
                  <p className="px-3 py-2 text-[11px] text-[#f2f2f2]">E2B cloud Agent workspaces only. Existing threads keep their machine and files.</p>
                  <DropdownMenuRadioGroup value={machine.size} onValueChange={(value) => {
                    const parsed = machineSizeSchema.safeParse(value)
                    if (parsed.success) machine.select(parsed.data)
                  }}>
                    {MACHINE_SIZES.map((size) => {
                      const available = machine.available.includes(size.id)
                      return (
                        <DropdownMenuRadioItem key={size.id} value={size.id}
                          disabled={size.id !== "default" && (machine.loading || !available)}>
                          {size.label}
                          <span className="ml-auto flex items-center gap-1.5 text-[10px] text-[#f2f2f2]">
                            {isPremiumMachineSize(size.id) ? <span className="rounded border border-amber-300/20 px-1 text-amber-200">Premium</span> : null}
                            <span>{size.id === "default" ? "Template default" : machine.loading ? "Loading…" : !available ? "Not configured" : ""}</span>
                          </span>
                        </DropdownMenuRadioItem>
                      )
                    })}
                  </DropdownMenuRadioGroup>
                  {machine.error ? <>
                    <p role="status" className="px-3 py-2 text-[11px] text-amber-300">{machine.error}</p>
                    <DropdownMenuItem onSelect={(event) => { event.preventDefault(); machine.retry() }}>Retry loading sizes</DropdownMenuItem>
                  </> : null}
                  {!machine.loading && !machine.available.includes(machine.size) ? <p role="status" className="px-3 py-2 text-[11px] text-amber-300">Saved size is unavailable. Choose Default or an available size.</p> : null}
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>

        <ModelPicker
          provider={provider}
          model={model}
          chip={chip}
          disabled={streaming || modelLocked}
          onChange={onModelChange}
          open={openMenu === "model"}
          onOpenChange={(open) => setMenu("model", open)}
        />

        <EffortPicker
          value={effort}
          label={effortOptions.length ? effortMeta.label : "Default"}
          options={effortOptions}
          disabled={streaming || !effortOptions.length}
          onChange={onEffortChange}
          open={openMenu === "effort"}
          onOpenChange={(open) => setMenu("effort", open)}
        />

        {onModeChange ? <DropdownMenu open={openMenu === "mode"} onOpenChange={(open) => setMenu("mode", open)}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`Conversation mode: ${provider === "local" ? "Local CLI default" : NOVA_AGENT_MODES.find((item) => item.id === mode)?.label ?? mode}`} disabled={disabled || streaming || provider === "local"} className="rounded-lg focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-40">
              <Pill>{provider === "local" ? "Local CLI default" : NOVA_AGENT_MODES.find((item) => item.id === mode)?.label ?? mode}</Pill>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" sideOffset={8} collisionPadding={12} className="nova-dropdown dark w-64">
            <DropdownMenuRadioGroup value={mode} onValueChange={(value) => onModeChange(value as NovaAgentMode)}>
              {NOVA_AGENT_MODES.map((item) => <DropdownMenuRadioItem key={item.id} value={item.id} className="items-start py-2.5">
                <span className="min-w-0"><span className="block text-[13px] text-[#f2f2f2]">{item.label}</span><span className="mt-0.5 block text-[11px] leading-4 text-[#f2f2f2]">{item.description}</span></span>
              </DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu> : null}

        <div className="ml-auto flex items-center gap-1.5">
          <IconBtn label="Voice input is not available in web yet" disabled>
            <AudioLines className="size-4" strokeWidth={1.75} />
          </IconBtn>
          <ComposerSend streaming={streaming} idle={!canSend}
            disabled={streaming ? !onStop : !canSend}
            onClick={streaming ? onStop : onSubmit}
            className="disabled:cursor-not-allowed disabled:opacity-40" />
        </div>
      </ComposerToolbar>
      {pickerOpen && mention ? (
        <MentionPicker
          id={pickerId}
          anchorRef={textareaRef}
          panelRef={pickerRef}
          categories={categories}
          kind={mention.kind}
          query={mention.range.query}
          items={search.items}
          status={search.status}
          message={search.message}
          activeIndex={activeIndex}
          references={references}
          onActiveIndexChange={(index) => setMention({ ...mention, activeIndex: index })}
          onCategorySelect={pickCategory}
          onReferenceSelect={(reference) => void pickReference(reference)}
          onBack={() => pickCategory(null)}
          onRetry={search.retry}
          onOpenLocalFolder={localFilesEnabled && !projectLocked ? () => void handleOpenLocalFolder() : undefined}
          onAttachLocalFiles={localFilesEnabled ? () => void handlePickLocalFiles() : undefined}
          localFolderBusy={localFileBusy}
        />
      ) : null}
    </ElementComposer>
  )
}

function IconBtn({ children, label, buttonRef, disabled, onClick, onMouseDown }: {
  children: React.ReactNode
  label: string
  buttonRef?: React.RefObject<HTMLButtonElement | null>
  disabled?: boolean
  onClick?: () => void
  onMouseDown?: React.MouseEventHandler<HTMLButtonElement>
}) {
  return (
    <button
      type="button"
      ref={buttonRef}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={onMouseDown}
      aria-label={label}
      title={label}
      className="flex size-8 items-center justify-center rounded-lg text-[var(--chat-muted,#6b6b6b)] transition hover:bg-[var(--chat-hover,rgba(255,255,255,0.04))] hover:text-[var(--chat-text,#c8c8c8)] focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-40"
    >
      {children}
    </button>
  )
}

function Pill({ children, open }: { children: React.ReactNode; open?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-8 max-w-[240px] items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-[var(--chat-muted,#b8b8b8)] transition hover:bg-[var(--chat-hover,rgba(255,255,255,0.04))] hover:text-[var(--chat-text,#e8e8e8)]",
        open && "bg-white/[0.05] text-white",
      )}
    >
      {children}
      <ChevronDown className="size-3 shrink-0 opacity-50" />
    </span>
  )
}

function EffortPicker({
  value,
  label,
  disabled,
  onChange,
  options = NOVA_EFFORTS,
  open,
  onOpenChange,
}: {
  value: NovaEffort
  label: string
  options?: Array<{ id: NovaEffort; label: string }>
  disabled?: boolean
  onChange?: (effort: NovaEffort) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild><button type="button" aria-label={`Reasoning effort: ${label}`} disabled={disabled} className="rounded-lg focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-50">
        <Pill open={open}>{label}</Pill>
      </button></DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={8} collisionPadding={12} className="nova-dropdown dark w-48">
          <div className="px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-[0.08em] text-[#d0d0d0]">
            Reasoning
          </div>
          <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange?.(next as NovaEffort)}>{options.map((item) => (
            <DropdownMenuRadioItem
              key={item.id}
              value={item.id}
              className={cn(
                "flex h-8 w-full items-center px-2.5 text-left text-[13px] text-[#f2f2f2] transition hover:bg-white/[0.05]",
                item.id === value && "text-white",
              )}
            >
              <span className="flex-1">{item.label}</span>
            </DropdownMenuRadioItem>
          ))}</DropdownMenuRadioGroup>

        </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ModelPicker({
  provider,
  model,
  chip,
  disabled,
  onChange,
  effort,
  onEffortChange,
  open: controlledOpen,
  onOpenChange,
}: {
  provider: HarnessProvider
  model: string
  chip: string
  disabled?: boolean
  onChange?: (selection: { provider: HarnessProvider; model: string }) => void
  effort?: NovaEffort
  onEffortChange?: (effort: NovaEffort) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const [query, setQuery] = useState("")
  const [activeProvider, setActiveProvider] = useState<HarnessProvider | "all">(provider === "codex" ? "codex" : "all")
  const codex = useCodexCatalog()
  const providerConnections = useProviderConnectionStates()
  const localAgents = useLocalAgentConnection()
  const codexEntries = useMemo(() => codexModelEntries(codex.models), [codex.models])
  // Codex agent sessions reuse the connected ChatGPT account's model catalog;
  // the provider id selects the persistent app-server lane instead of the
  // stateless Codex transport.
  const agentEntries = useMemo<NovaModelEntry[]>(() => codex.models.map((model) => ({
    id: model.id,
    provider: "codex-agent",
    label: model.label,
    desc: `Codex agent session · ${model.description}`,
  })), [codex.models])
  const claudeEntries = useMemo<NovaModelEntry[]>(() => [...CLAUDE_AGENT_MODELS], [])
  const acpEntries = useMemo<NovaModelEntry[]>(() => [...GEMINI_AGENT_MODELS, ...OPENCODE_AGENT_MODELS], [])
  const droidEntries = useMemo<NovaModelEntry[]>(() => [...DROID_AGENT_MODELS], [])
  const cursorAgentEntries = useMemo<NovaModelEntry[]>(() => [...CURSOR_AGENT_MODELS], [])
  const devinEntries = useMemo<NovaModelEntry[]>(() => [...DEVIN_AGENT_MODELS], [])
  const dynamicProviders = useMemo(() => Object.entries(providerConnections.states)
    .filter(([id, state]) => Boolean(state?.connected && !HARNESS_PROVIDERS.some((item) => item.id === id)))
    .map(([id, state]) => ({ id: id as HarnessProvider, label: providerConnections.states[id]?.name || PROVIDER_INTEGRATION_BY_ID[id]?.label || id, models: (state?.models ?? []).map((entry) => ({ id: entry.id, provider: id as HarnessProvider, label: entry.label, desc: entry.description ?? "Available through the connected provider" })) })), [providerConnections.states])
  const dynamicModels = useMemo(() => dynamicProviders.flatMap((item) => item.models), [dynamicProviders])
  const codexModel = codex.models.find((item) => item.id === model)
  const effortOptions = provider === "local" ? [] : provider === "codex" ? CODEX_EFFORT_LABELS.filter((item) => codexModel?.efforts.includes(item.id)) : NOVA_EFFORTS
  function changeOpen(nextOpen: boolean) {
    if (controlledOpen === undefined) setInternalOpen(nextOpen)
    onOpenChange?.(nextOpen)
    if (!nextOpen) setQuery("")
    else setActiveProvider("all")
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let list =
      activeProvider === "all"
        ? [...codexEntries, ...agentEntries, ...claudeEntries, ...acpEntries, ...droidEntries, ...cursorAgentEntries, ...devinEntries, ...CLOUD_MODELS, ...BYOK_PROVIDERS.flatMap((p) => modelsForProvider(p.id)), ...dynamicModels]
        : activeProvider === "codex" ? codexEntries
        : activeProvider === "codex-agent" ? agentEntries
        : activeProvider === "claude-code-agent" ? claudeEntries
        : activeProvider === "gemini-agent" || activeProvider === "opencode-agent" ? acpEntries.filter((entry) => entry.provider === activeProvider)
        : activeProvider === "droid-agent" ? droidEntries
        : activeProvider === "cursor-agent" ? cursorAgentEntries
        : activeProvider === "devin-agent" ? devinEntries
        : activeProvider === "supercode"
          ? CLOUD_MODELS
          : modelsForProvider(activeProvider).length ? modelsForProvider(activeProvider) : dynamicProviders.find((item) => item.id === activeProvider)?.models ?? []
    if (q) {
      list = list.filter(
        (entry) =>
          entry.label.toLowerCase().includes(q)
          || entry.id.toLowerCase().includes(q)
          || entry.desc.toLowerCase().includes(q)
          || entry.provider.includes(q),
      )
    }
    return list
  }, [activeProvider, query, codexEntries, agentEntries, claudeEntries, acpEntries, droidEntries, cursorAgentEntries, devinEntries, dynamicModels, dynamicProviders])

  function providerReady(providerId: HarnessProvider) {
    const state = providerConnections.states[providerId]
    if (!state) return true
    return Boolean(state.connected && state.enabled)
  }

  function openProviderSettings() {
    changeOpen(false)
    window.location.href = "/settings?section=models"
  }

  function pick(entry: NovaModelEntry) {
    if (!providerReady(entry.provider)) return
    onChange?.({ provider: entry.provider, model: entry.id })
    changeOpen(false)
    setQuery("")
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} aria-label={`Select model: ${chip}`} className="rounded-lg focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-50">
          <Pill open={open}>
            <Cpu className="size-3.5 opacity-80" strokeWidth={1.75} />
            <span className="truncate">{chip}</span>
          </Pill>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12}
        aria-label="Select model"
        className="nova-dropdown dark flex h-[min(420px,var(--radix-popover-content-available-height))] w-[520px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border-white/10 bg-[#1a1a1a] p-0 text-[#f2f2f2] shadow-[0_20px_60px_rgba(0,0,0,0.55)]">
          {/* Provider rail */}
          <div className="w-[120px] shrink-0 overflow-y-auto overscroll-contain border-r border-white/[0.06] bg-[#141414] py-2 sm:w-[156px]">
            <ProviderRailItem
              active={activeProvider === "all"}
              label="All models"
              onClick={() => setActiveProvider("all")}
            />
            <div className="my-1 border-t border-white/[0.05]" />
            <ProviderRailItem
              active={activeProvider === "supercode"}
              label="Supercode Cloud"
              onClick={() => setActiveProvider("supercode")}
            />
            <ProviderRailItem active={activeProvider === "local"} label="Local agents" onClick={() => setActiveProvider("local")} />
            <ProviderRailItem active={activeProvider === "codex"} label="OpenAI Codex" onClick={() => setActiveProvider("codex")} />
            <ProviderRailItem active={activeProvider === "codex-agent"} label="Codex Agent" onClick={() => setActiveProvider("codex-agent")} />
            <ProviderRailItem active={activeProvider === "claude-code-agent"} label="Claude Agent" onClick={() => setActiveProvider("claude-code-agent")} />
            <ProviderRailItem active={activeProvider === "gemini-agent"} label="Gemini Agent" onClick={() => setActiveProvider("gemini-agent")} />
            <ProviderRailItem active={activeProvider === "opencode-agent"} label="OpenCode Agent" onClick={() => setActiveProvider("opencode-agent")} />
            <ProviderRailItem active={activeProvider === "droid-agent"} label="Droid Agent" onClick={() => setActiveProvider("droid-agent")} />
            <ProviderRailItem active={activeProvider === "cursor-agent"} label="Cursor Agent" onClick={() => setActiveProvider("cursor-agent")} />
            <ProviderRailItem active={activeProvider === "devin-agent"} label="Devin Agent" onClick={() => setActiveProvider("devin-agent")} />
            {BYOK_PROVIDERS.map((item) => (
              <ProviderRailItem key={item.id} active={activeProvider === item.id} label={item.id === "cursor" && localAgents.agents.some((agent) => agent.id === "cursor-agent") ? "Cursor" : item.label} onClick={() => setActiveProvider(item.id)} />
            ))}
            {dynamicProviders.map((item) => <ProviderRailItem key={item.id} active={activeProvider === item.id} label={item.id === "cursor" && localAgents.agents.some((agent) => agent.id === "cursor-agent") ? "Cursor" : item.label} onClick={() => setActiveProvider(item.id)} />)}
          </div>

          {/* Model list */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3">
              <Search className="size-3.5 text-[#d0d0d0]" />
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search models"
                aria-label="Search models"
                className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[#f2f2f2] outline-none placeholder:text-[#888]"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
              {activeProvider === "all" || activeProvider === "local" ? <div className="px-3 py-2 text-[10px] uppercase text-[#f2f2f2]">Local agents</div> : null}
              {(activeProvider === "all" || activeProvider === "local" ? localAgents.agents : activeProvider === "cursor" ? localAgents.agents.filter((agent) => agent.id === "cursor-agent") : []).filter((agent) => !localAgents.disabled[agent.id] && !localAgents.hiddenModels[agent.id] && ["claude-code", "gemini-cli", "cursor-agent", "factory", "opencode"].includes(agent.id) && !(agent.id === "opencode" && localAgents.opencode?.models.length) && `${agent.label} local`.toLowerCase().includes(query.toLowerCase())).map((agent) => <button key={agent.id} type="button" role="menuitemradio" aria-checked={provider === "local" && model === agent.id} onClick={() => { onChange?.({ provider: "local", model: agent.id }); changeOpen(false) }} className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-white/5"><span>{agent.label} · CLI default</span>{provider === "local" && model === agent.id ? <Check className="size-3" /> : null}</button>)}
              {(activeProvider === "all" || activeProvider === "local" || activeProvider === "opencode") && !localAgents.disabled.opencode ? localAgents.opencode?.models.filter((entry) => !localAgents.hiddenModels[`opencode:${entry.id}`] && `${entry.label} ${entry.id}`.toLowerCase().includes(query.toLowerCase())).map((entry) => <button key={`local-opencode:${entry.id}`} type="button" disabled={!localAgents.client} role="menuitemradio" aria-checked={provider === "local" && model === `opencode:${entry.id}`} onClick={() => { onChange?.({ provider: "local", model: `opencode:${entry.id}` }); changeOpen(false) }} className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-white/5 disabled:opacity-40"><span>{entry.label}<span className="ml-2 text-[#f2f2f2]">OpenCode · {entry.free ? "Free" : entry.provider}</span></span>{provider === "local" && model === `opencode:${entry.id}` ? <Check className="size-3" /> : null}</button>) : null}
              {!localAgents.client ? <button type="button" onClick={openProviderSettings} className="px-3 py-2 text-xs text-[#f2f2f2]">Connect your local agents in Settings → Models</button> : null}
              {activeProvider === "codex" || activeProvider === "all" ? <>
                <div className="flex items-center justify-between px-2.5 py-1 text-[10px] uppercase tracking-wide text-[#f2f2f2]">OpenAI Codex <button type="button" onClick={codex.retry} className="normal-case hover:text-white">Refresh</button></div>
                {codex.loading ? <p role="status" className="px-3 py-3 text-xs text-[#f2f2f2]">Loading account models…</p>
                  : codex.error ? <p role="alert" className="px-3 py-3 text-xs text-amber-300">{codex.error}</p>
                  : !codex.connected ? <p className="px-3 py-3 text-xs text-[#f2f2f2]">Connect Codex in Settings → Models.</p>
                  : !codexEntries.length ? <p className="px-3 py-3 text-xs text-[#f2f2f2]">No models available for this account.</p> : null}
                {activeProvider === "all" ? filtered.filter((entry) => entry.provider === "codex").map((entry) => <ModelRow key={menuId(entry)} entry={entry} active={provider === "codex" && model === entry.id} onClick={() => pick(entry)} />) : null}
              </> : null}
              {activeProvider === "codex-agent" || activeProvider === "all" ? (
                <>
                  <div className="flex items-center justify-between px-2.5 py-1 text-[10px] uppercase tracking-wide text-[#f2f2f2]">Codex Agent <button type="button" onClick={codex.retry} className="normal-case hover:text-white">Refresh</button></div>
                  {codex.loading ? <p role="status" className="px-3 py-3 text-xs text-[#f2f2f2]">Loading account models…</p>
                    : codex.error ? <p role="alert" className="px-3 py-3 text-xs text-amber-300">{codex.error}</p>
                    : !codex.connected ? <p className="px-3 py-3 text-xs text-[#f2f2f2]">Connect Codex in Settings → Models to run agent sessions.</p>
                    : !agentEntries.length ? <p className="px-3 py-3 text-xs text-[#f2f2f2]">No models available for this account.</p> : null}
                  {activeProvider === "all"
                    ? filtered.filter((entry) => entry.provider === "codex-agent").map((entry) => <ModelRow key={menuId(entry)} entry={entry} active={provider === "codex-agent" && model === entry.id} onClick={() => pick(entry)} />)
                    : null}
                </>
              ) : null}
              {activeProvider === "claude-code-agent" || activeProvider === "all" ? (
                <>
                  <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-[#f2f2f2]">Claude Agent</div>
                  {!providerConnections.states["claude-code"]?.connected ? (
                    <p className="px-3 py-2 text-[11px] leading-4 text-[#f2f2f2]">Connect a Claude setup token or API key in Settings → Models, or set CLAUDE_CODE_OAUTH_TOKEN / ANTHROPIC_API_KEY on the server.</p>
                  ) : null}
                  {activeProvider === "all"
                    ? filtered.filter((entry) => entry.provider === "claude-code-agent").map((entry) => <ModelRow key={menuId(entry)} entry={entry} active={provider === "claude-code-agent" && model === entry.id} onClick={() => pick(entry)} />)
                    : null}
                </>
              ) : null}
              {(["gemini-agent", "opencode-agent"] as const).map((id) => (activeProvider === id || activeProvider === "all") ? (
                <div key={id}>
                  <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-[#f2f2f2]">{id === "gemini-agent" ? "Gemini Agent" : "OpenCode Agent"}</div>
                  {activeProvider === "all"
                    ? filtered.filter((entry) => entry.provider === id).map((entry) => <ModelRow key={menuId(entry)} entry={entry} active={provider === id && model === entry.id} onClick={() => pick(entry)} />)
                    : null}
                </div>
              ) : null)}
              {activeProvider === "droid-agent" || activeProvider === "all" ? (
                <div>
                  <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-[#f2f2f2]">Droid Agent</div>
                  {activeProvider === "all"
                    ? filtered.filter((entry) => entry.provider === "droid-agent").map((entry) => <ModelRow key={menuId(entry)} entry={entry} active={provider === "droid-agent" && model === entry.id} onClick={() => pick(entry)} />)
                    : null}
                </div>
              ) : null}
              {activeProvider === "cursor-agent" || activeProvider === "all" ? (
                <div>
                  <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-[#f2f2f2]">Cursor Agent</div>
                  {activeProvider === "all"
                    ? filtered.filter((entry) => entry.provider === "cursor-agent").map((entry) => <ModelRow key={menuId(entry)} entry={entry} active={provider === "cursor-agent" && model === entry.id} onClick={() => pick(entry)} />)
                    : null}
                </div>
              ) : null}
              {activeProvider === "devin-agent" || activeProvider === "all" ? (
                <div>
                  <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-[#f2f2f2]">Devin Agent</div>
                  {activeProvider === "all"
                    ? filtered.filter((entry) => entry.provider === "devin-agent").map((entry) => <ModelRow key={menuId(entry)} entry={entry} active={provider === "devin-agent" && model === entry.id} onClick={() => pick(entry)} />)
                    : null}
                </div>
              ) : null}
              {activeProvider === "cursor" || activeProvider === "opencode" ? (
                !providerReady(activeProvider) && !(activeProvider === "opencode" && localAgents.client && localAgents.opencode?.models.length) && !(activeProvider === "cursor" && localAgents.agents.some((agent) => agent.id === "cursor-agent")) ? <div className="px-3 py-6 text-center"><p className="text-[12px] text-[#f2f2f2]">Connect and turn on {activeProvider === "cursor" ? "Cursor Cloud Agents" : "OpenCode Go"} first.</p><button type="button" onClick={openProviderSettings} className="mt-3 rounded-md bg-[#2dd4bf] px-2.5 py-1.5 text-[11px] font-medium text-black hover:bg-[#5eead4]">Manage providers</button></div> : null
              ) : null}
              {activeProvider === "all" || activeProvider === "supercode" ? (
                <>
                  <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[#d0d0d0]">
                    Supercode Cloud
                  </div>
                  {filtered.filter((entry) => entry.provider === "supercode").map((entry) => (
                    <ModelRow
                      key={menuId(entry)}
                      entry={entry}
                      active={provider === entry.provider && model === entry.id}
                      onClick={() => pick(entry)}
                    />
                  ))}
                </>
              ) : null}

              {activeProvider === "all"
                ? [...BYOK_PROVIDERS.map((prov) => ({ id: prov.id, label: prov.label, models: modelsForProvider(prov.id) })), ...dynamicProviders].map((prov) => {
                    const models = prov.models.filter((e) =>
                      !query.trim()
                        || e.label.toLowerCase().includes(query.toLowerCase())
                        || e.id.toLowerCase().includes(query.toLowerCase())
                        || prov.label.toLowerCase().includes(query.toLowerCase()),
                    )
                    if (models.length === 0) return null
                    return (
                      <div key={prov.id}>
                        <div className="px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-[#d0d0d0]">
                          {prov.label}
                        </div>
                        {models.map((entry) => (
                          <ModelRow
                            key={menuId(entry)}
                            entry={entry}
                            active={provider === entry.provider && model === entry.id}
                            onClick={() => pick(entry)}
                          />
                        ))}
                      </div>
                    )
                  })
                : activeProvider !== "supercode"
                  ? filtered.map((entry) => (
                      <ModelRow
                        key={menuId(entry)}
                        entry={entry}
                        active={provider === entry.provider && model === entry.id}
                        onClick={() => pick(entry)}
                      />
                    ))
                  : null}

              {filtered.length === 0 && activeProvider !== "local" && (activeProvider !== "codex" && activeProvider !== "codex-agent" || (codexEntries.length + agentEntries.length > 0 && !codex.loading && !codex.error)) ? (
                <p className="px-3 py-6 text-center text-[12px] text-[#d0d0d0]">No models match</p>
              ) : null}
            </div>
            {effort && onEffortChange ? <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.06] px-3 py-2 text-[11px] text-[#f2f2f2]"><span>Effort</span><select aria-label="Agent effort" value={effort} onChange={(event) => onEffortChange(event.target.value as NovaEffort)} className="h-7 min-w-28 rounded-md border border-white/10 bg-[#303030] px-2 text-[12px] text-[#f2f2f2] outline-none focus:border-white/30">{(effortOptions.length ? effortOptions : NOVA_EFFORTS).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div> : null}
            <div className="shrink-0 border-t border-white/[0.06] px-3 py-2 text-[10px] leading-4 text-[#f2f2f2]">
              <div className="flex items-center justify-between gap-2"><span>{HARNESS_PROVIDERS.length} providers · Subscription & cloud models</span><button type="button" onClick={openProviderSettings} className="text-[#c0c0c0] hover:text-white">Manage providers</button></div>
            </div>
          </div>
      </PopoverContent>
    </Popover>
  )
}

function ProviderRailItem({
  label,
  active,
  onClick,
}: {
  label: string
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={!!active}
      title={label}
      className={cn(
        "flex h-9 w-full items-center gap-2 px-3 text-left text-[12px] transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-neutral-400",
        active ? "bg-white/[0.06] text-white" : "text-[#f2f2f2] hover:bg-white/[0.03] hover:text-[#f2f2f2]",
      )}
    >
      <span className="truncate">{label}</span>
      {active ? <ChevronRight className="ml-auto size-3 opacity-50" /> : null}
    </button>
  )
}

function ModelRow({
  entry,
  active,
  onClick,
  disabled,
}: {
  entry: NovaModelEntry
  active?: boolean
  onClick: () => void
  disabled?: boolean
}) {
  const logo = modelLogo(entry)
  const providerLogo = PROVIDER_LOGOS[entry.provider]
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-neutral-400 disabled:cursor-not-allowed disabled:opacity-45",
        active && "bg-white/[0.05]",
      )}
    >
      <Image src={logo.src} width={16} height={16} unoptimized alt="" className={cn("size-4 shrink-0 object-contain", logo.monochrome && "brightness-0 invert")} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] text-[#f2f2f2]">{entry.label}</span>
        <span className="mt-0.5 block truncate text-[11px] text-[#f2f2f2]">
          {entry.desc}
          {entry.cost ? ` · ${entry.cost}` : ""}
        </span>
      </span>
      {providerLogo && providerLogo.src !== logo.src ? <span title={`Served by ${entry.provider}`} className="flex size-6 shrink-0 items-center justify-center rounded-md bg-white/[0.05]"><Image src={providerLogo.src} width={14} height={14} unoptimized alt="" className={cn("size-3.5 object-contain", providerLogo.monochrome && "brightness-0 invert")} /></span> : null}
      {active ? <Check className="size-3.5 shrink-0 text-[#2dd4bf]" /> : null}
    </button>
  )
}
