"use client"

import { useMemo, useSyncExternalStore } from "react"

import { parseChatAppearance, type ChatAppearance } from "@/modules/nova-web/chat-appearance"

const STORAGE_KEY = "nova:chat-appearance:v1"
const CHANGE_EVENT = "nova:chat-appearance-change"

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange)
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => {
    window.removeEventListener("storage", onChange)
    window.removeEventListener(CHANGE_EVENT, onChange)
  }
}

let memoryValue: string | null = null

function getSnapshot(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? memoryValue
  } catch {
    return memoryValue
  }
}

function getServerSnapshot(): null {
  return null
}

export function useChatAppearance() {
  const raw = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  const appearance = useMemo(() => parseChatAppearance(raw), [raw])
  function update(next: ChatAppearance) {
    memoryValue = JSON.stringify(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, memoryValue)
    } catch {
      // Keep session preferences usable when browser storage is unavailable.
    }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }
  return { appearance, update }
}


