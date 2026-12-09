"use client"

import { useState } from "react"
import { ChevronRight } from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { NOVA_RELEASES } from "@/modules/nova-web/changelog"

function shortDate(value: string) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
}

export function NovaReleaseHistoryDialog({
  open,
  onOpenChange,
  focusVersion,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  focusVersion?: string | null
}) {
  const [expandedVersion, setExpandedVersion] = useState<string | null>(focusVersion ?? null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl border-white/[0.1] bg-[#111111] p-0 text-[#f2f2f2] shadow-2xl sm:max-w-[620px]"
        overlayClassName="bg-black/70 backdrop-blur-sm"
      >
        <div className="shrink-0 border-b border-white/[0.07] px-6 py-5">
          <DialogTitle className="text-[18px] font-medium tracking-[-0.02em]">
            Release history
          </DialogTitle>
          <DialogDescription className="mt-1 text-[12px] text-[#a8a8a8]">
            Every curated release, newest first.
          </DialogDescription>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {NOVA_RELEASES.map((release) => {
            const expanded = expandedVersion === release.version
            const updates: number = release.features.length
            return (
              <section key={release.version} className="border-b border-white/[0.06] last:border-b-0">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedVersion(expanded ? null : release.version)}
                  className="flex w-full items-center gap-3 px-6 py-4 text-left transition hover:bg-white/[0.03]"
                >
                  <span className="w-12 shrink-0 text-[11px] text-[#a8a8a8]">
                    {shortDate(release.date)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-[#f2f2f2]">
                      Version {release.version}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#a8a8a8]">
                      {updates} {updates === 1 ? "update" : "updates"}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      "size-4 shrink-0 text-[#8a8a8a] transition-transform",
                      expanded && "rotate-90 text-[#f2f2f2]",
                    )}
                  />
                </button>

                {expanded ? (
                  <div className="px-6 pb-6 pt-1">
                    <h3 className="text-[16px] font-medium tracking-[-0.02em] text-[#f2f2f2]">
                      {release.title}
                    </h3>
                    <p className="mt-2 text-[12px] leading-5 text-[#d0d0d0]">
                      {release.introduction}
                    </p>
                    <div className="mt-5 space-y-4">
                      {release.features.map((feature) => (
                        <div key={feature.title}>
                          <p className="text-[12px] font-medium text-[#f2f2f2]">
                            {feature.title}
                          </p>
                          <p className="mt-1 text-[11px] leading-5 text-[#c0c0c0]">
                            {feature.description}
                          </p>
                        </div>
                      ))}
                    </div>
                    <p className="mt-5 text-[11px] text-[#a8a8a8]">
                      {release.dateLabel}
                    </p>
                  </div>
                ) : null}
              </section>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
