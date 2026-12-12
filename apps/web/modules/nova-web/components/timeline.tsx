"use client"

import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  Activity,
  AtSign,
  CircleDot,
  ShieldCheck,
  X,
} from "@/modules/nova-web/nova-icons"

import { ApprovalCard as ElementApprovalCard } from "@/components/assistant-ui/elements/approval-card"
import { ErrorState } from "@/components/assistant-ui/elements/error-state"
import { ComposerAttachmentChip } from "@/components/assistant-ui/elements/composer"
import { MessageActions } from "@/components/assistant-ui/elements/message-actions"
import { Sources } from "@/components/assistant-ui/elements/sources"
import { CodeBlock } from "@/components/nova/code-block"
import { CodeDiff, type DiffLine } from "@/components/assistant-ui/elements/code-diff"
import { cn } from "@/lib/utils"
import { stripProposalTrailer } from "@/modules/nova-web/apply-proposals"
import { NovaIcon } from "@/modules/nova-web/components/nova-icon"
import type { ApprovalRequest, HarnessInteractionData, TimelineActivity, TimelineEntry } from "@/modules/nova-web/types"

export function NovaMark({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden rounded-[7px]",
        size === "sm" ? "size-6" : "size-7",
      )}
    >
      <NovaIcon size={size === "sm" ? "sm" : "md"} alt="" className={size === "sm" ? "size-6" : "size-7"} />
    </div>
  )
}

function MessageActionRow({ content, messageType = "response", className }: { content: string; messageType?: "message" | "response"; className?: string }) {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(messageType === "response" ? stripProposalTrailer(content) : content)
      setCopied(true)
      setCopyError(false)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopyError(true)
    }
  }

  return <div className={cn("nova-ai", className)}>
    <MessageActions copied={copied} messageType={messageType} onCopy={() => void copy()} />
    {copyError ? <p role="status" className="text-xs text-amber-300">Could not copy. Select the message and copy it manually.</p> : null}
  </div>
}

function AssistantMessage({ content, createdAt }: { content: string; createdAt: string }) {
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const sources = Array.from(new Map(
    [...stripProposalTrailer(content).replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`]*`/g, "").matchAll(/(?<!!)\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)]
      .map((match) => [match[2], { title: match[1], url: match[2] }]),
  ).values())

  return (
    <article data-slot="assistant-message" className="nova-ai group/message py-4">
      <MarkdownBody content={content} />
      {sources.length ? <Sources className="mt-4 max-w-none" label="Referenced links" sources={sources} open={sourcesOpen} onOpenChange={setSourcesOpen} layout="list" /> : null}
      <div className="mt-3 flex items-center justify-between gap-3">
        <MessageActionRow content={content} />
        <time dateTime={createdAt} className="text-[10px] tabular-nums text-[#e4e4e4] opacity-0 transition-opacity group-hover/message:opacity-100 group-focus-within/message:opacity-100" title={createdAt}>
          {Number.isFinite(Date.parse(createdAt)) ? new Date(createdAt).toISOString().slice(11, 16) + " UTC" : ""}
        </time>
      </div>
    </article>
  )
}

function codeText(node: ReactNode): string {
  return Children.toArray(node).map((child) => {
    if (typeof child === "string" || typeof child === "number") return String(child)
    return isValidElement<{ children?: ReactNode }>(child) ? codeText(child.props.children) : ""
  }).join("")
}

function MarkdownCode({ children }: { children?: ReactNode }) {
  const child = Children.toArray(children)[0]
  const language = isValidElement<{ className?: string }>(child)
    ? child.props.className?.replace("language-", "")
    : undefined
  const code = codeText(children).replace(/\n$/, "")
  if (language === "diff" && code.length <= 100_000) {
    const lines: DiffLine[] = code.split("\n").map((line) => ({ kind: line.startsWith("+") && !line.startsWith("+++") ? "added" : line.startsWith("-") && !line.startsWith("---") ? "removed" : "context", text: /^[+-](?![+-]{2})/.test(line) ? line.slice(1) : line }))
    const filename = code.match(/^\+\+\+\s+(?:b\/)?(.+)$/m)?.[1] ?? "Changes"
    return <CodeDiff className="nova-ai mb-4 max-w-none" filename={filename} lines={lines} additions={lines.filter((line) => line.kind === "added").length} deletions={lines.filter((line) => line.kind === "removed").length} cycle={0} />
  }
  return <CodeBlock className="mb-4 rounded-2xl" code={code} language={language} />
}

function MarkdownBody({ content }: { content: string }) {
  const cleaned = stripProposalTrailer(content)
  return (
    <div className="nova-md text-[13px] leading-6 text-[#f2f2f2]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
          h1: ({ children }) => <h1 className="mb-3 mt-5 text-[18px] font-semibold text-white first:mt-0">{children}</h1>,
          h2: ({ children }) => <h2 className="mb-2.5 mt-5 text-[16px] font-semibold text-white first:mt-0">{children}</h2>,
          h3: ({ children }) => <h3 className="mb-2 mt-4 text-[15px] font-semibold text-white first:mt-0">{children}</h3>,
          ul: ({ children }) => <ul className="mb-3 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="mb-3 list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li className="leading-6">{children}</li>,
          strong: ({ children }) => <strong className="font-semibold text-[#f2f2f2]">{children}</strong>,
          a: ({ href, children }) => (
            <a href={href} className="text-[#2dd4bf] underline-offset-2 hover:underline" target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          code: ({ className, children }) => {
            const isBlock = Boolean(className)
            if (!isBlock) {
              return (
                <code className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[12.5px] text-[#f2f2f2]">
                  {children}
                </code>
              )
            }
            return (
              <code className={cn("block font-mono text-[12.5px] leading-5 text-[#f2f2f2]", className)}>
                {children}
              </code>
            )
          },
          pre: MarkdownCode,
          table: ({ children }) => (
            <div className="mb-3 overflow-x-auto rounded-xl border border-white/[0.08]">
              <table className="w-full border-collapse text-left text-[13px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-white/[0.04] text-[#f2f2f2]">{children}</thead>,
          th: ({ children }) => (
            <th className="border-b border-white/[0.08] px-3 py-2 font-medium">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border-b border-white/[0.08] px-3 py-2 text-[#f2f2f2]">{children}</td>
          ),
          blockquote: ({ children }) => (
            <blockquote className="mb-3 border-l-2 border-white/[0.12] pl-3 text-[#f2f2f2]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-5 border-white/[0.08]" />,
        }}
      >
        {cleaned}
      </ReactMarkdown>
    </div>
  )
}

export function WorkedFor({ seconds, ms }: { seconds?: number; ms?: number }) {
  const totalMs = ms ?? (seconds != null ? seconds * 1000 : 0)
  if (totalMs < 500) return null
  const totalSeconds = Math.max(0, Math.floor(totalMs / 1000))
  const label =
    totalSeconds < 60
      ? `${totalSeconds}s`
      : `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`
  return (
    <p className="mb-1 mt-4 text-[12.5px] leading-5 text-[#f2f2f2]">Worked for {label}</p>
  )
}

export function HarnessQuestionCard({
  activity,
  deciding,
  onSubmit,
}: {
  activity: TimelineActivity
  deciding: boolean
  onSubmit: (activity: TimelineActivity, answers: string[]) => void
}) {
  const data = activity.data as HarnessInteractionData | null
  const questions = data?.payload?.args?.questions ?? []
  const [selected, setSelected] = useState<Record<number, string[]>>({})
  const [written, setWritten] = useState<Record<number, string>>({})
  if (activity.status !== "pending" || data?.kind !== "question" || questions.length === 0) return null

  const answer = (index: number) => written[index]?.trim() || (selected[index] ?? []).join(", ")
  const complete = questions.every((_, index) => Boolean(answer(index)))
  return (
    <article className="my-3 max-w-[620px] rounded-xl border border-white/[0.08] bg-[#151517] p-4">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-white">Nova has a question</p>
          {questions.map((question, index) => (
            <div key={`${question.question}-${index}`} className={cn(index ? "mt-4" : "mt-2")}>
              {question.header ? <p className="mb-1 text-[11px] uppercase tracking-[0.08em] text-[#f2f2f2]">{question.header}</p> : null}
              <p className="text-[13px] leading-6 text-[#f2f2f2]">{question.question}</p>
              {question.options?.length ? (
                <div className="mt-3 space-y-2">
                  {question.options.map((option, optionIndex) => {
                    const active = (selected[index] ?? []).includes(option.label)
                    return (
                      <button
                        key={option.label}
                        type="button"
                        disabled={deciding}
                        aria-pressed={active}
                        onClick={() => setSelected((current) => {
                          const currentValues = current[index] ?? []
                          const next = question.multiple
                            ? active ? currentValues.filter((value) => value !== option.label) : [...currentValues, option.label]
                            : [option.label]
                          return { ...current, [index]: next }
                        })}
                        className={cn("flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition", active ? "border-[#2dd4bf]/60 bg-[#2dd4bf]/10" : "border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05]", deciding && "opacity-60")}
                      >
                        <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold", active ? "bg-[#2dd4bf] text-[#0a0a0a]" : "bg-[#315256] text-[#8edbd0]")}>{String.fromCharCode(65 + optionIndex)}</span>
                        <span className="min-w-0"><span className="block text-[13px] text-[#f2f2f2]">{option.label}</span>{option.description ? <span className="mt-0.5 block text-[12px] leading-5 text-[#c0c0c0]">{option.description}</span> : null}</span>
                      </button>
                    )
                  })}
                </div>
              ) : null}
              <textarea aria-label={`Your answer: ${question.question}`} value={written[index] ?? ""}
                disabled={deciding} onChange={(event) => setWritten((current) => ({ ...current, [index]: event.target.value }))}
                placeholder={question.options?.length ? "Or write your own answer…" : "Your answer…"}
                rows={2} className="mt-3 w-full resize-y rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[13px] text-[#f2f2f2] outline-none focus:border-white/30" />
            </div>
          ))}
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-full border border-white/10 px-2 py-1 text-[10px] text-[#f2f2f2]">Input needed</span>
      </div>
      <div className="flex items-center justify-end gap-2">
        <button type="button" disabled={deciding} onClick={() => onSubmit(activity, questions.map((_, index) => answer(index) || "Skipped"))} className="rounded-lg px-3 py-1.5 text-[12px] text-[#f2f2f2] hover:bg-white/[0.05]">Skip</button>
        <button type="button" disabled={deciding || !complete} onClick={() => onSubmit(activity, questions.map((_, index) => answer(index)))} className="rounded-lg bg-[#a0a0a0] px-4 py-1.5 text-[12px] font-medium text-[#141414] transition hover:bg-white disabled:opacity-40">{deciding ? "Saving…" : "Done"}</button>
      </div>
    </article>
  )
}

export function HarnessApprovalCard({
  activity,
  deciding,
  onDecision,
}: {
  activity: TimelineActivity
  deciding: boolean
  onDecision: (activity: TimelineActivity, decision: "approve" | "deny") => void
}) {
  const data = activity.data as HarnessInteractionData | null
  if (activity.status !== "pending" || data?.kind !== "approval") return null
  const args = data.payload?.args ?? {}
  const command = typeof args.command === "string" ? args.command : null
  const reason = typeof args.reason === "string" ? args.reason : null
  const cwd = typeof args.cwd === "string" ? args.cwd : null
  return (
    <article className="nova-ai my-3 max-w-[620px] rounded-xl border border-amber-400/20 bg-amber-400/[0.04] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-white">{activity.title || "Approval required"}</p>
          {command ? <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-black/30 p-2.5 font-mono text-[11px] leading-5 text-[#f2f2f2]">{command}</pre> : null}
          {reason ? <p className="mt-2 text-[12px] leading-5 text-[#f2f2f2]">{reason}</p> : null}
          {cwd ? <p className="mt-1 text-[11px] text-[#a8a8a8]">{cwd}</p> : null}
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-400/20 px-2 py-1 text-[10px] text-amber-200/80">Approval needed</span>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        <button type="button" disabled={deciding} onClick={() => onDecision(activity, "deny")} className="rounded-lg px-3 py-1.5 text-[12px] text-[#f2f2f2] hover:bg-white/[0.05] disabled:opacity-50">{deciding ? "Saving…" : "Deny"}</button>
        <button type="button" disabled={deciding} onClick={() => onDecision(activity, "approve")} className="rounded-lg bg-[#2dd4bf] px-4 py-1.5 text-[12px] font-medium text-[#0a0a0a] transition hover:bg-[#43e0c8] disabled:opacity-50">{deciding ? "Saving…" : "Approve"}</button>
      </div>
    </article>
  )
}

function RecoveryReview({ entry }: { entry: TimelineActivity }) {
  const [busy, setBusy] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  const [error, setError] = useState("")
  async function review() {
    setBusy(true)
    try {
      const response = await fetch(`/api/nova/sessions/${encodeURIComponent(entry.sessionId)}/runs/${encodeURIComponent(entry.runId ?? "")}/resolve`, { method: "POST" })
      if (!response.ok) throw new Error("Could not record the review. Refresh and try again.")
      setReviewed(true)
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Review unavailable") }
    finally { setBusy(false) }
  }
  return <div className="my-4 rounded-xl border border-amber-400/20 p-4 text-xs text-amber-200"><p>{entry.body}</p><button type="button" disabled={busy || reviewed} className="mt-3 underline disabled:opacity-50" onClick={() => void review()}>{reviewed ? "Outcome reviewed. You can submit a new request." : "I reviewed the outcome · release this conversation"}</button>{error ? <p role="alert" className="mt-2">{error}</p> : null}</div>
}

export function TimelineItem({ entry, onInteractionAnswer, onInteractionDecision, decidingInteractionId }: {
  entry: TimelineEntry
  onInteractionAnswer?: (activity: TimelineActivity, answers: string[]) => void
  onInteractionDecision?: (activity: TimelineActivity, decision: "approve" | "deny") => void
  decidingInteractionId?: string | null
}) {
  if (entry.kind === "message") {
    const fromUser = entry.role === "user"
    if (fromUser) {
      return (
        <article data-slot="user-message" className="flex justify-end py-4">
          <div className="max-w-[min(560px,85%)]">
          <div className="rounded-xl border border-white/[0.08] bg-[#202023] px-4 py-2.5 text-[13px] leading-6 text-[#f2f2f2]">
            <div className="whitespace-pre-wrap">{entry.content}</div>
            {entry.localAttachments?.length ? <ul aria-label="Attached files" className="nova-ai mt-3 flex flex-wrap gap-2">
              {entry.localAttachments.map((file) => <li key={file.id}><ComposerAttachmentChip attachment={{ name: file.name, meta: `${file.kind} · ${Math.max(1, Math.round(file.size / 1024))} KB`, state: "done", kind: file.kind === "image" ? "image" : "text" }} /></li>)}
            </ul> : null}
            {entry.references?.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Attached references">
                {entry.references.map((reference) => (
                  <span key={`${reference.kind}:${reference.id}`} title={reference.description} className="inline-flex max-w-full items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-[#b8d9d4]">
                    <AtSign className="size-3 shrink-0" />
                    <span className="truncate">{reference.label}</span>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          <MessageActionRow content={entry.content} messageType="message" className="mt-2 flex flex-col items-end" />
          </div>
        </article>
      )
    }
    return (
      <AssistantMessage content={entry.content} createdAt={entry.createdAt} />
    )
  }

  if (entry.type === "error" && entry.status === "uncertain" && entry.runId) return <RecoveryReview entry={entry} />

  if (entry.type === "error") return <ErrorState className="nova-ai my-4 max-w-none" title={entry.title || "Something went wrong"} detail={(entry.body || "The run could not finish.") + "\n\nIf this provider cannot resume, choose another provider in the model selector to continue this conversation with its saved history. Review any uncertain external actions before retrying."} retrying={false} />

  if ((entry.type as string) === "tool_result" && (entry.status === "failed" || entry.status === "denied")) return <details data-slot="tool-fallback" className="nova-ai my-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.04] px-4 py-3">
    <summary className="cursor-pointer text-xs font-medium text-amber-200">{entry.title || "Tool"} {entry.status === "denied" ? "was denied" : "failed"}</summary>
    {entry.body ? <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-[#f2f2f2]">{entry.body}</p> : null}
  </details>

  const isError = false
  const isApproval = entry.type === "approval_request"
  const isResponse = entry.type === "response"

  if (entry.type === "harness_interaction") {
    const kind = (entry.data as HarnessInteractionData | null)?.kind
    if (kind === "approval") {
      return onInteractionDecision ? <HarnessApprovalCard activity={entry} deciding={decidingInteractionId === entry.id} onDecision={onInteractionDecision} /> : null
    }
    return onInteractionAnswer ? <HarnessQuestionCard activity={entry} deciding={decidingInteractionId === entry.id} onSubmit={onInteractionAnswer} /> : null
  }

  if (isResponse && entry.body) {
    return (
      <AssistantMessage content={entry.body} createdAt={entry.createdAt} />
    )
  }

  // Collapsed working status — Capy shows these as quiet "Worked for" lines, not heavy cards.
  if (entry.type === "acknowledgement" && entry.status === "working") {
    return null
  }

  if (entry.type === "action" || entry.type === "result" || entry.type === "plan") {
    return (
      <details data-slot="tool-call" className="nova-ai my-3 rounded-2xl border border-border bg-popover px-4 py-3">
        <summary className="cursor-pointer text-[13px] text-[#e4e4e4] focus-visible:outline-2 focus-visible:outline-neutral-400">
          {entry.title || (entry.type === "plan" ? "Agent plan" : "Tool activity")}
        </summary>
        {entry.body ? <div className="mt-3"><MarkdownBody content={entry.body} /></div> : null}
      </details>
    )
  }

  return (
    <article
      className={cn(
        "my-3 rounded-xl border px-3.5 py-3",
        isError
          ? "border-red-500/20 bg-red-500/[0.04]"
          : isApproval
            ? "border-orange-400/20 bg-orange-400/[0.04]"
            : "border-white/[0.08] bg-white/[0.015]",
      )}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-white/[0.04] text-[#f2f2f2]">
          {isError ? (
            <X className="size-3 text-red-400" />
          ) : isApproval ? (
            <ShieldCheck className="size-3 text-orange-300" />
          ) : (
            <Activity className="size-3" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-medium text-[#f2f2f2]">
            {entry.title ?? entry.type.replaceAll("_", " ")}
          </p>
          {entry.body ? (
            <p className="mt-1 whitespace-pre-wrap text-[12px] leading-5 text-[#f2f2f2]">{entry.body}</p>
          ) : null}
          <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#d0d0d0]">
            <CircleDot className="size-2.5" />
            {entry.status}
          </div>
        </div>
      </div>
    </article>
  )
}

export function StreamingBubble({ text, complete = false }: { text: string; phase?: string | null; complete?: boolean }) {
  if (!text) return null
  return (
    <article aria-label={complete ? "Nova progress update" : "Nova is responding"} aria-busy={!complete} className="nova-ai py-4">
      <div className="relative">
        <MarkdownBody content={text} />
        {!complete ? <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-[#2dd4bf]/80 align-middle" /> : null}
      </div>
    </article>
  )
}

export { MarkdownBody }

export function ApprovalCard({
  approval,
  deciding,
  onDecision,
}: {
  approval: ApprovalRequest
  deciding: boolean
  onDecision: (approval: ApprovalRequest, decision: "approved" | "denied") => void
}) {
  return (
    <ElementApprovalCard
      className="nova-ai max-w-none border-amber-400/20"
      state={approval.status === "pending" ? "request" : approval.status === "approved" ? "done" : "denied"}
      statusLabel={approval.status === "pending" ? undefined : approval.status.charAt(0).toUpperCase() + approval.status.slice(1)}
      title="Approval required"
      subtitle={approval.capability.replaceAll("_", " ")}
      icon={<ShieldCheck className="size-4 text-amber-300" />}
      command={approval.mutation?.tool}
      description={approval.mutation?.text}
      details={approval.mutation ? [{ label: "Target", value: JSON.stringify(approval.mutation.target) }] : undefined}
      disabled={deciding}
      aria-busy={deciding}
      allowOnceLabel={deciding ? "Saving decision…" : "Approve once"}
      onAllowOnce={() => onDecision(approval, "approved")}
      onDeny={() => onDecision(approval, "denied")}
    />
  )
}
