"use client"

import { useCallback, useMemo, useSyncExternalStore } from "react"

export type ShortcutId =
  | "command-menu"
  | "new-thread"
  | "new-branch-thread"
  | "toggle-sidebar"
  | "toggle-workspace"
  | "automations"
  | "pulls"
  | "connections"
  | "home"
  | "settings"
  | "models"

export type ShortcutGroupId = "general" | "threads" | "layout" | "navigate" | "settings"

export type ShortcutDef = {
  id: ShortcutId
  label: string
  description: string
  group: ShortcutGroupId
  defaultCombo: string
}

export const SHORTCUT_GROUPS: Array<{ id: ShortcutGroupId; label: string }> = [
  { id: "general", label: "General" },
  { id: "threads", label: "Threads" },
  { id: "layout", label: "Layout" },
  { id: "navigate", label: "Navigate" },
  { id: "settings", label: "Settings" },
]

export const SHORTCUTS: ShortcutDef[] = [
  { id: "command-menu", label: "Command menu", description: "Search commands, actions and threads", group: "general", defaultCombo: "mod+k" },
  { id: "new-thread", label: "New thread", description: "Start a new conversation from the home composer", group: "threads", defaultCombo: "mod+t" },
  { id: "new-branch-thread", label: "New branch thread", description: "Open a side thread on the current conversation", group: "threads", defaultCombo: "mod+shift+t" },
  { id: "toggle-sidebar", label: "Toggle sidebar", description: "Show or hide the thread sidebar", group: "layout", defaultCombo: "mod+b" },
  { id: "toggle-workspace", label: "Toggle workspace panel", description: "Show or hide the workspace panel on threads and home", group: "layout", defaultCombo: "mod+alt+b" },
  { id: "automations", label: "Automations", description: "Jump to scheduled agent automations", group: "navigate", defaultCombo: "mod+shift+a" },
  { id: "pulls", label: "Pull requests", description: "Jump to the pull request list", group: "navigate", defaultCombo: "mod+p" },
  { id: "connections", label: "Connections", description: "Jump to connected apps and integrations", group: "navigate", defaultCombo: "mod+shift+c" },
  { id: "home", label: "Home", description: "Return to the home composer", group: "navigate", defaultCombo: "mod+shift+h" },
  { id: "settings", label: "Settings", description: "Open the settings page", group: "settings", defaultCombo: "mod+," },
  { id: "models", label: "Model providers", description: "Open Models inside settings", group: "settings", defaultCombo: "mod+shift+m" },
]

const SHORTCUT_IDS = new Set<string>(SHORTCUTS.map((item) => item.id))

export type ShortcutOverrides = Partial<Record<ShortcutId, string | null>>

function comboKey(event: KeyboardEvent): string | null {
  const letter = /^Key([A-Z])$/.exec(event.code)
  if (letter) return letter[1].toLowerCase()
  const digit = /^Digit(\d)$/.exec(event.code)
  if (digit) return digit[1]
  if (event.key === " ") return "space"
  if (event.key === "Escape") return "escape"
  const key = event.key.toLowerCase()
  if (key.length === 1 || ["enter", "tab", "backspace", "delete", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) {
    return key === " " ? "space" : key
  }
  return null
}

/** Canonical "mod+alt+shift+key" combo, or null when the event is not a shortcut. */
export function comboFromEvent(event: KeyboardEvent): string | null {
  if (!(event.metaKey || event.ctrlKey)) return null
  const key = comboKey(event)
  if (!key || key === "control" || key === "meta" || key === "alt" || key === "shift") return null
  const parts = ["mod"]
  if (event.altKey) parts.push("alt")
  if (event.shiftKey) parts.push("shift")
  parts.push(key)
  return parts.join("+")
}

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform)

export function comboParts(combo: string): string[] {
  return combo.split("+").map((part) => {
    if (part === "mod") return isMac ? "⌘" : "Ctrl"
    if (part === "alt") return isMac ? "⌥" : "Alt"
    if (part === "shift") return isMac ? "⇧" : "Shift"
    if (part === "space") return "Space"
    if (part === "escape") return "Esc"
    if (part.length === 1) return part.toUpperCase()
    return part
  })
}

export function resolveShortcutCombo(id: ShortcutId, overrides: ShortcutOverrides): string | null {
  const value = overrides[id]
  if (value !== undefined) return value
  return SHORTCUTS.find((item) => item.id === id)?.defaultCombo ?? null
}

export function findShortcutConflict(combo: string, excludeId: ShortcutId, overrides: ShortcutOverrides): ShortcutDef | null {
  return SHORTCUTS.find((item) => item.id !== excludeId && resolveShortcutCombo(item.id, overrides) === combo) ?? null
}

const EVENT = "nova-shortcuts"
const memory = new Map<string, string>()

function storageKey(userId: string) {
  return `nova:shortcuts:v1:${userId}`
}

function read(userId: string): string | null {
  const key = storageKey(userId)
  if (memory.has(key)) return memory.get(key) ?? null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function parseOverrides(raw: string | null): ShortcutOverrides {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const next: ShortcutOverrides = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (!SHORTCUT_IDS.has(key)) continue
      if (value === null) next[key as ShortcutId] = null
      else if (typeof value === "string" && value.length > 0 && value.length <= 40) next[key as ShortcutId] = value
    }
    return next
  } catch {
    return {}
  }
}

export function useShortcutOverrides(userId: string) {
  const key = storageKey(userId)
  const subscribe = useCallback((notify: () => void) => {
    function onStorage(event: StorageEvent) {
      if (event.key === key || event.key === null) {
        memory.delete(key)
        notify()
      }
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener(EVENT, notify)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(EVENT, notify)
    }
  }, [key])
  const raw = useSyncExternalStore(subscribe, () => read(userId), () => null)
  const overrides = useMemo(() => parseOverrides(raw), [raw])

  const write = useCallback((next: ShortcutOverrides) => {
    const json = JSON.stringify(next)
    memory.set(key, json)
    try {
      localStorage.setItem(key, json)
    } catch {
      // Overrides still apply in memory when storage is unavailable.
    }
    window.dispatchEvent(new Event(EVENT))
  }, [key])

  const update = useCallback((id: ShortcutId, combo: string | null | undefined) => {
    const next = { ...parseOverrides(read(userId)) }
    if (combo === undefined) delete next[id]
    else next[id] = combo
    write(next)
  }, [userId, write])

  const clearAll = useCallback(() => write({}), [write])

  return [overrides, update, clearAll] as const
}
