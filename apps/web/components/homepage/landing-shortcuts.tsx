"use client"

import { useEffect } from "react"

type Shortcut = {
  url: string
  newTab?: boolean
  beacon?: boolean
}

const SHORTCUTS: Record<string, Shortcut> = {
  s: { url: "https://supercodeai.vercel.app/dashboard", newTab: true },
  n: { url: "https://nova.supercodeai.tech" },
  g: { url: "https://github.com/yashdev9274/superCli", newTab: true, beacon: true },
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  )
}

export default function LandingShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableTarget(event.target)) return

      const shortcut = SHORTCUTS[event.key.toLowerCase()]
      if (!shortcut) return

      event.preventDefault()
      if (shortcut.beacon) navigator.sendBeacon("/api/github/star")
      if (shortcut.newTab) {
        window.open(shortcut.url, "_blank", "noopener,noreferrer")
      } else {
        window.location.assign(shortcut.url)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  return null
}
