"use client"

import { useState, type ReactNode } from "react"
import {
  Globe,
  HelpCircle,
  Keyboard,
  MailCheck,
  Sparkles,
} from "@/modules/nova-web/nova-icons"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { NOVA_RELEASES } from "@/modules/nova-web/changelog"
import { NovaFeedbackDialog, type NovaFeedbackDiagnostics } from "@/modules/nova-web/components/feedback-dialog"
import { NovaReleaseHistoryDialog } from "@/modules/nova-web/components/release-history"

const DOCS_URL = "https://supercli-docs.vercel.app/docs/intro"

function shortDate(value: string) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
}

const rowClass =
  "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-[#f2f2f2] transition hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-white/60"

function HelpRow({
  icon,
  label,
  href,
  external,
  onClick,
}: {
  icon: ReactNode
  label: string
  href?: string
  external?: boolean
  onClick?: () => void
}) {
  const content = (
    <>
      <span className="flex size-4 items-center justify-center text-[#a8a8a8]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </>
  )
  if (href) {
    return (
      <a
        href={href}
        {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
        onClick={onClick}
        className={rowClass}
      >
        {content}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} className={rowClass}>
      {content}
    </button>
  )
}

export function NovaHelpMenu({ onNavigate, diagnostics }: { onNavigate: (href: string) => void; diagnostics?: NovaFeedbackDiagnostics }) {
  const [open, setOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [focusVersion, setFocusVersion] = useState<string | null>(null)
  const latestReleases = NOVA_RELEASES.slice(0, 3)

  function openHistory(version?: string) {
    setFocusVersion(version ?? null)
    setOpen(false)
    setHistoryOpen(true)
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Help"
            title="Help"
            className="flex size-9 items-center justify-center rounded-[10px] text-[#a8a8a8] transition hover:bg-white/[0.04] hover:text-[#f2f2f2] focus-visible:outline-2 focus-visible:outline-white/60"
          >
            <HelpCircle className="size-[18px]" strokeWidth={1.4} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="right"
          align="end"
          sideOffset={8}
          className="w-[300px] overflow-hidden rounded-xl border-white/[0.1] bg-[#151517] p-0 text-[#f2f2f2] shadow-2xl"
        >
          <div className="px-3 pb-2 pt-3">
            <p className="px-2 text-[12px] font-medium text-[#e4e4e4]">What’s new</p>
            <div className="mt-1">
              {latestReleases.map((release) => (
                <button
                  key={release.version}
                  type="button"
                  onClick={() => openHistory(release.version)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.05]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] text-[#f2f2f2]">
                      {release.title}
                    </span>
                    <span className="mt-0.5 block text-[10px] text-[#a8a8a8]">
                      Nova v{release.version}
                    </span>
                  </span>
                  <time className="shrink-0 text-[10px] text-[#a8a8a8]">
                    {shortDate(release.date)}
                  </time>
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-white/[0.06] p-1.5">
            <HelpRow
              icon={<Sparkles className="size-3.5" />}
              label="Full changelog"
              onClick={() => openHistory()}
            />
            <HelpRow
              icon={<Keyboard className="size-3.5" />}
              label="Keyboard shortcuts"
              onClick={() => {
                setOpen(false)
                onNavigate("/settings?section=shortcuts")
              }}
            />
            <HelpRow
              icon={<MailCheck className="size-3.5" />}
              label="Send feedback"
              onClick={() => {
                setOpen(false)
                setFeedbackOpen(true)
              }}
            />
            <HelpRow
              icon={<Globe className="size-3.5" />}
              label="Docs"
              href={DOCS_URL}
              external
              onClick={() => setOpen(false)}
            />
          </div>
        </PopoverContent>
      </Popover>

      <NovaReleaseHistoryDialog
        key={`history-${historyOpen ? (focusVersion ?? "all") : "closed"}`}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        focusVersion={focusVersion}
      />
      <NovaFeedbackDialog
        key={`feedback-${feedbackOpen ? "open" : "closed"}`}
        open={feedbackOpen}
        onOpenChange={setFeedbackOpen}
        diagnostics={diagnostics}
      />
    </>
  )
}
