"use client"

import { useEffect, useState } from "react"
import { ChevronDown, ChevronRight, FileText, Pencil, Search, Wrench } from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import { RunActivity } from "@/components/assistant-ui/elements/run-activity"
import { ThinkingIndicator } from "@/components/assistant-ui/elements/thinking-indicator"
import { ToolTimeline } from "@/components/assistant-ui/elements/tool-timeline"
import {
  formatWorkDuration,
  type WorkingStep,
  type WorkingStepChild,
} from "@/modules/nova-web/working-steps"

function FileChip({
  language,
  path,
  range,
}: {
  language?: string
  path: string
  range?: string
}) {
  const lang = (language || "file").toLowerCase()
  const tone =
    lang === "tsx" || lang === "jsx"
      ? "bg-[#f472b6]/15 text-[#f9a8d4]"
      : lang === "ts" || lang === "js"
        ? "bg-[#2dd4bf]/15 text-[#5eead4]"
        : lang === "css"
          ? "bg-sky-400/15 text-sky-300"
          : lang === "json"
            ? "bg-amber-400/15 text-amber-200"
            : "bg-white/[0.06] text-[#f2f2f2]"

  const name = path.split("/").pop() || path

  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-middle">
      <span className={cn("rounded px-1 py-px font-mono text-[10px] font-medium leading-4", tone)}>
        {lang}
      </span>
      <span className="truncate font-mono text-[12.5px] text-[#8ec9c0]">{name}</span>
      {range ? <span className="font-mono text-[11px] text-[#f2f2f2]">{range}</span> : null}
    </span>
  )
}

function DiffChip({ additions, deletions }: { additions?: number; deletions?: number }) {
  if (additions == null && deletions == null) return null
  return (
    <span className="ml-1.5 inline-flex items-center gap-1 font-mono text-[11.5px]">
      {additions != null ? <span className="text-emerald-400/90">+{additions}</span> : null}
      {deletions != null ? <span className="text-red-400/80">-{deletions}</span> : null}
    </span>
  )
}

function StepLine({ step, nested = false }: { step: WorkingStep; nested?: boolean }) {
  const [open, setOpen] = useState(true)
  const hasChildren = Boolean(step.children && step.children.length > 0)
  const isActive = step.status === "active"

  if (step.kind === "write" && step.meta?.path) {
    return (
      <p className={cn("text-[12.5px] leading-5 text-[#f2f2f2]", nested && "pl-0")}>
        <span className="text-[#f2f2f2]">Writing </span>
        <FileChip language={step.meta.language} path={step.meta.path} />
        <DiffChip additions={step.meta.additions} deletions={step.meta.deletions} />
      </p>
    )
  }

  if (step.kind === "read" && step.meta?.path) {
    return (
      <p className="text-[12.5px] leading-5 text-[#f2f2f2]">
        <span className="text-[#f2f2f2]">Reading </span>
        <FileChip language={step.meta.language} path={step.meta.path} />
      </p>
    )
  }

  if (step.kind === "explore" && hasChildren) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="group flex items-center gap-1 text-[12.5px] leading-5 text-[#f2f2f2] transition hover:text-[#f2f2f2]"
        >
          {open ? (
            <ChevronDown className="size-3 opacity-70" />
          ) : (
            <ChevronRight className="size-3 opacity-70" />
          )}
          <span>{step.label}</span>
        </button>
        {open ? (
          <ul className="mt-1 space-y-1 border-l border-white/[0.08] pl-3 ml-1.5">
            {step.children!.map((child) => (
              <li key={child.id}>
                <ChildLine child={child} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    )
  }

  return (
    <p
      className={cn(
        "text-[12.5px] leading-5",
        isActive ? "text-[#f2f2f2]" : "text-[#f2f2f2]",
      )}
    >
      {isActive && step.kind === "thinking" ? (
        <span className="inline-flex items-center gap-2">
          <span className="size-1 animate-pulse rounded-full bg-[#2dd4bf]/80" />
          {step.label}
        </span>
      ) : (
        step.label
      )}
    </p>
  )
}

function ChildLine({ child }: { child: WorkingStepChild }) {
  if (child.path) {
    return (
      <p className="text-[12.5px] leading-5 text-[#f2f2f2]">
        <span className="text-[#f2f2f2]">{child.label} </span>
        <FileChip language={child.language} path={child.path} range={child.range} />
      </p>
    )
  }
  return <p className="text-[12.5px] leading-5 text-[#f2f2f2]">{child.label}</p>
}

export function WorkedForLine({ ms, className }: { ms: number; className?: string }) {
  if (ms < 500) return null
  return (
    <p className={cn("text-[12.5px] leading-5 text-[#f2f2f2]", className)}>
      Worked for {formatWorkDuration(ms)}
    </p>
  )
}

/**
 * Capy-style live working block:
 * Working for 1m 9s ▾
 *   Inspected …
 *   Thinking for 4s
 *   Reading ts contracts.ts
 * ⋮⋮ Nova is working
 */
export function WorkingProcess({
  steps,
  workingSince,
  workingUntil,
  streaming,
  agentName = "Nova",
  defaultOpen,
}: {
  steps: WorkingStep[]
  workingSince: number | null
  /** When the turn finished; used for stable "Worked for" duration. */
  workingUntil?: number | null
  streaming: boolean
  agentName?: string
  /** Defaults to open while streaming, collapsed after (Capy-style). */
  defaultOpen?: boolean
}) {
  const [disclosure, setDisclosure] = useState<{ phase: boolean; open: boolean } | null>(null)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const open = disclosure?.phase === streaming ? disclosure.open : (defaultOpen ?? streaming)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!streaming || !workingSince) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [streaming, workingSince])

  if (!streaming && steps.length === 0) return null

  const end = streaming ? now : (workingUntil ?? now)
  const elapsed = workingSince ? Math.max(0, end - workingSince) : 0
  return (
    <RunActivity
      className="nova-ai my-4 rounded-2xl border border-border bg-popover p-4"
      status={streaming ? "running" : "complete"}
      statusLabel={streaming ? "Working for" : "Worked for"}
      durationLabel={formatWorkDuration(elapsed)}
      open={open}
      onOpenChange={(open) => setDisclosure({ phase: streaming, open })}
      entries={steps.map((step) => ({
        id: step.id,
        kind: step.kind === "thinking" || step.kind === "status" ? "commentary" : "tool",
        label: step.label,
        content: <StepLine step={step} />,
      }))}
    >
      {steps.some((step) => ["tool", "read", "write", "explore"].includes(step.kind)) ? <ToolTimeline
        className="max-w-none" open={timelineOpen} onOpenChange={setTimelineOpen} streaming={streaming}
        restingLabel="Tool timeline" activeLabel="Tool timeline" visibleSteps={steps.length}
        steps={steps.filter((step) => ["tool", "read", "write", "explore"].includes(step.kind)).map((step) => ({ id: step.id, verb: step.label, chip: step.meta?.path ?? "", icon: step.kind === "read" ? FileText : step.kind === "write" ? Pencil : step.kind === "explore" ? Search : Wrench }))}
        stats={steps.filter((step) => step.meta?.path && (step.meta.additions != null || step.meta.deletions != null)).map((step) => ({ file: step.meta!.path!, added: step.meta?.additions, removed: step.meta?.deletions }))}
      /> : null}
      {streaming ? <ThinkingIndicator label={`${agentName} is working`} /> : null}
    </RunActivity>
  )
}

export function StreamingAnswer({ text }: { text: string }) {
  if (!text) return null
  return null // rendered by parent via MarkdownBody
}
