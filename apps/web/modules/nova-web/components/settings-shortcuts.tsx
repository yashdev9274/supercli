"use client"

import { useEffect, useMemo, useState } from "react"
import { Info, RotateCcw, Search, X } from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import {
  SHORTCUTS,
  SHORTCUT_GROUPS,
  comboFromEvent,
  comboParts,
  findShortcutConflict,
  resolveShortcutCombo,
  useShortcutOverrides,
  type ShortcutDef,
  type ShortcutId,
} from "@/modules/nova-web/shortcuts"

function Cap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-md border border-white/[0.09] border-b-2 border-b-white/[0.16] bg-[#26262b] px-1.5 font-mono text-[11.5px] text-[#e4e4e4]">
      {children}
    </kbd>
  )
}

function ShortcutRow({
  def,
  combo,
  custom,
  recording,
  error,
  onRecord,
  onUpdate,
}: {
  def: ShortcutDef
  combo: string | null
  custom: boolean
  recording: boolean
  error: string | null
  onRecord: (id: ShortcutId) => void
  onUpdate: (id: ShortcutId, combo: string | null | undefined) => void
}) {
  return (
    <div
      className={cn(
        "group flex h-[52px] items-center gap-3.5 border-b border-white/[0.05] px-4 transition last:border-b-0 hover:bg-white/[0.025]",
        recording && "bg-white/[0.03] hover:bg-white/[0.03]",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[13.5px] text-[#f2f2f2]">
          {custom ? (
            <span className="size-1.5 shrink-0 rounded-full bg-[#a371f7]" title="Custom shortcut" />
          ) : null}
          <span className="truncate">{def.label}</span>
        </div>
        <div className={cn("truncate text-[12px]", error ? "text-red-300/90" : "text-[#a8a8a8]")}>
          {error ?? def.description}
        </div>
      </div>
      {recording ? (
        <span className="flex h-[30px] shrink-0 items-center gap-2 rounded-lg border border-dashed border-white/[0.3] bg-white/[0.03] px-3 text-[12.5px] text-[#e4e4e4]">
          <span className="h-3.5 w-px bg-[#a371f7]" />
          Press shortcut…
          <Cap>esc</Cap>
        </span>
      ) : combo ? (
        <button
          type="button"
          onClick={() => onRecord(def.id)}
          title="Click to change shortcut"
          className="flex shrink-0 items-center gap-1 rounded-md px-1 py-0.5 transition hover:bg-white/[0.06]"
        >
          {comboParts(combo).map((part) => (
            <Cap key={part}>{part}</Cap>
          ))}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onRecord(def.id)}
          className="flex h-[30px] shrink-0 items-center rounded-lg border border-dashed border-white/[0.2] px-3 text-[12px] text-[#c0c0c0] transition hover:border-white/[0.35] hover:text-[#e4e4e4]"
        >
          None — click to assign
        </button>
      )}
      {!recording && combo ? (
        <span className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
          {custom ? (
            <button
              type="button"
              title="Restore default"
              onClick={() => onUpdate(def.id, undefined)}
              className="flex size-[26px] items-center justify-center rounded-md text-[#c0c0c0] transition hover:bg-white/[0.07] hover:text-[#f2f2f2]"
            >
              <RotateCcw className="size-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            title="Unassign shortcut"
            onClick={() => onUpdate(def.id, null)}
            className="flex size-[26px] items-center justify-center rounded-md text-[#c0c0c0] transition hover:bg-white/[0.07] hover:text-[#f2f2f2]"
          >
            <X className="size-3.5" />
          </button>
        </span>
      ) : null}
    </div>
  )
}

export function ShortcutsSection({ userId }: { userId: string }) {
  const [overrides, update, clearAll] = useShortcutOverrides(userId)
  const [query, setQuery] = useState("")
  const [recording, setRecording] = useState<ShortcutId | null>(null)
  const [recordError, setRecordError] = useState<string | null>(null)
  const [restoreError, setRestoreError] = useState<{ id: ShortcutId; message: string } | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return SHORTCUTS
    return SHORTCUTS.filter((item) => `${item.label} ${item.description}`.toLowerCase().includes(q))
  }, [query])

  useEffect(() => {
    const target = recording
    if (!target) return
    function onKeyDown(event: KeyboardEvent) {
      if (!target) return
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        event.stopPropagation()
        setRecording(null)
        setRecordError(null)
        return
      }
      const combo = comboFromEvent(event)
      if (!combo) return
      event.preventDefault()
      event.stopPropagation()
      const conflict = findShortcutConflict(combo, target, overrides)
      if (conflict) {
        setRecordError(`Already used by ${conflict.label}`)
        return
      }
      update(target, combo)
      setRecording(null)
      setRecordError(null)
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [recording, overrides, update])

  function startRecording(id: ShortcutId) {
    setRecording(id)
    setRecordError(null)
    setRestoreError(null)
  }

  function handleUpdate(id: ShortcutId, combo: string | null | undefined) {
    if (combo === undefined) {
      const def = SHORTCUTS.find((item) => item.id === id)
      const conflict = def?.defaultCombo ? findShortcutConflict(def.defaultCombo, id, overrides) : null
      if (conflict) {
        setRestoreError({ id, message: `Default is already used by ${conflict.label}` })
        return
      }
    }
    setRestoreError((current) => (current?.id === id ? null : current))
    update(id, combo)
  }

  const customCount = SHORTCUTS.filter(
    (item) => overrides[item.id] !== undefined && overrides[item.id] !== item.defaultCombo,
  ).length

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-medium tracking-[-0.025em]">Keyboard shortcuts</h1>
          <p className="mt-2 max-w-[520px] text-[13px] leading-5 text-[#c0c0c0]">
            Customize the shortcuts used across Nova. Click a shortcut to record a new one.
          </p>
        </div>
        <button
          type="button"
          disabled={customCount === 0}
          onClick={() => {
            clearAll()
            setRestoreError(null)
          }}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-[12.5px] text-[#f2f2f2] transition hover:bg-white/[0.07] disabled:opacity-40"
        >
          <RotateCcw className="size-3.5" />
          Restore defaults
        </button>
      </div>

      <div className="mt-6 flex items-center gap-3">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/[0.08] bg-[#151517] px-3">
          <Search className="size-3.5 shrink-0 text-[#a8a8a8]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search shortcuts"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#f2f2f2] outline-none placeholder:text-[#7c7c85]"
          />
        </div>
      </div>

      <div className="mt-5 space-y-5">
        {SHORTCUT_GROUPS.map((group) => {
          const rows = filtered.filter((item) => item.group === group.id)
          if (rows.length === 0) return null
          return (
            <div key={group.id}>
              <p className="mb-2 px-1 text-[11px] font-medium uppercase tracking-[0.07em] text-[#a8a8a8]">
                {group.label}
              </p>
              <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
                {rows.map((def) => {
                  const combo = resolveShortcutCombo(def.id, overrides)
                  const custom = overrides[def.id] !== undefined && overrides[def.id] !== def.defaultCombo
                  return (
                    <ShortcutRow
                      key={def.id}
                      def={def}
                      combo={combo}
                      custom={custom}
                      recording={recording === def.id}
                      error={recording === def.id ? recordError : restoreError?.id === def.id ? restoreError.message : null}
                      onRecord={startRecording}
                      onUpdate={handleUpdate}
                    />
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.03] px-4 py-3 text-[12.5px] leading-5 text-[#c0c0c0]">
        <Info className="mt-0.5 size-3.5 shrink-0 text-[#a8a8a8]" />
        <span>
          Shortcuts follow your layout (&#8984; on Mac, Ctrl elsewhere) and apply inside Nova.
          A filled dot marks a custom binding — hover a row to restore the default or unassign it.
        </span>
      </div>
    </>
  )
}
