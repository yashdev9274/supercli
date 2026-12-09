"use client"

import { useState } from "react"

import { novaClientPlatform } from "@super/nova/client-platform"

import { cn } from "@/lib/utils"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { LATEST_NOVA_RELEASE } from "@/modules/nova-web/changelog"

const FEEDBACK_EMAIL = "yashdev.yvd@gmail.com"
const FEEDBACK_CATEGORIES = ["Bug", "Session", "UI", "Performance", "Idea", "Other"] as const
type FeedbackCategory = typeof FEEDBACK_CATEGORIES[number]

export type NovaFeedbackDiagnostics = {
  provider?: string
  model?: string
  effort?: string
  mode?: string
  view?: string
  sessionActive?: boolean
}

function buildFeedbackBody(category: FeedbackCategory, details: string, diagnostics?: NovaFeedbackDiagnostics) {
  const surface = novaClientPlatform() ? "desktop" : "web"
  const rows: Array<[string, string | undefined]> = [
    ["Surface", surface],
    ["Nova release", `v${LATEST_NOVA_RELEASE.version}`],
    ["Provider", diagnostics?.provider],
    ["Model", diagnostics?.model],
    ["Effort", diagnostics?.effort],
    ["Mode", diagnostics?.mode],
    ["View", diagnostics?.view],
    ["Session active", diagnostics?.sessionActive === undefined ? undefined : diagnostics.sessionActive ? "yes" : "no"],
    ["OS / user agent", navigator.userAgent],
    ["Language", navigator.language],
    ["Viewport", `${window.innerWidth}x${window.innerHeight}`],
    ["Origin", window.location.origin],
  ]
  const diagnosticsText = rows
    .filter((row): row is [string, string] => Boolean(row[1]))
    .map(([label, value]) => `- ${label}: ${value}`)
    .join("\n")

  return [`Category: ${category}`, "", "Details:", details, "", "Diagnostics", diagnosticsText].join("\n")
}

export function NovaFeedbackDialog({
  open,
  onOpenChange,
  diagnostics,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  diagnostics?: NovaFeedbackDiagnostics
}) {
  const [category, setCategory] = useState<FeedbackCategory>("Bug")
  const [details, setDetails] = useState("")
  const [error, setError] = useState<string | null>(null)
  const canSend = details.trim().length > 0

  function sendFeedback() {
    const trimmed = details.trim()
    if (!trimmed) {
      setError("Add a few details before sending.")
      return
    }
    setError(null)
    const subject = `Nova feedback: ${category}`
    const body = buildFeedbackBody(category, trimmed, diagnostics)
    const mailto = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    window.open(mailto, "_blank", "noopener,noreferrer")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-0 overflow-hidden rounded-2xl border-white/[0.1] bg-[#111111] p-0 text-[#f2f2f2] shadow-2xl sm:max-w-[520px]"
        overlayClassName="bg-black/70 backdrop-blur-sm"
      >
        <div className="border-b border-white/[0.07] px-6 py-5">
          <DialogTitle className="text-[18px] font-medium tracking-[-0.02em]">Share feedback</DialogTitle>
          <DialogDescription className="mt-1 text-[12px] text-[#a8a8a8]">
            Tell us what happened and we’ll route it to the right place.
          </DialogDescription>
        </div>

        <div className="px-6 py-5">
          <div role="group" aria-label="Feedback category" className="flex flex-wrap gap-2">
            {FEEDBACK_CATEGORIES.map((item) => {
              const selected = category === item
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setCategory(item)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-[12px] transition",
                    selected
                      ? "border-white/20 bg-[#f2f2f2] text-[#111111]"
                      : "border-white/[0.08] bg-white/[0.03] text-[#c0c0c0] hover:bg-white/[0.07] hover:text-white",
                  )}
                >
                  {item}
                </button>
              )
            })}
          </div>

          <label htmlFor="nova-feedback-details" className="mt-5 block text-[12px] font-medium text-[#e4e4e4]">
            Share details <span className="text-[#a8a8a8]">(required)</span>
          </label>
          <textarea
            id="nova-feedback-details"
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            rows={6}
            placeholder="What happened? What did you expect? Steps to reproduce help."
            className="mt-2 w-full resize-y rounded-lg border border-white/[0.08] bg-[#151517] px-3 py-2.5 text-[13px] leading-5 text-[#f2f2f2] outline-none placeholder:text-[#777] focus:border-white/25"
          />
          {error ? <p className="mt-2 text-[11px] text-red-300">{error}</p> : null}
          <p className="mt-3 text-[11px] leading-5 text-[#a8a8a8]">
            Diagnostics include app version, OS, provider/model, modes, and session state — never prompts, messages, paths, or logs.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/[0.07] px-6 py-4">
          <DialogClose asChild>
            <button type="button" className="h-9 rounded-lg border border-white/10 px-4 text-[12px] text-[#c0c0c0] transition hover:bg-white/5 hover:text-white">
              Cancel
            </button>
          </DialogClose>
          <button
            type="button"
            onClick={sendFeedback}
            disabled={!canSend}
            className={cn(
              "h-9 rounded-lg px-4 text-[12px] font-semibold transition",
              canSend ? "bg-[#2dd4bf] text-[#071b17] hover:bg-[#5eead4]" : "cursor-not-allowed bg-white/[0.06] text-[#777]",
            )}
          >
            Send feedback
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
