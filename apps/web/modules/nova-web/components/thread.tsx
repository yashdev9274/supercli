"use client"

import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  ChevronDown,
  MoreHorizontal,
  PanelRight,
} from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import { EmptyState, EmptyStateGreeting, EmptyStateSuggestion, EmptyStateSuggestions } from "@/components/assistant-ui/elements/empty-state"
import { Composer } from "@/modules/nova-web/components/composer"
import {
  ApprovalCard,
  StreamingBubble,
  TimelineItem,
  WorkedFor,
} from "@/modules/nova-web/components/timeline"
import { WorkingProcess } from "@/modules/nova-web/components/working-process"
import { WorkspacePanel } from "@/modules/nova-web/components/workspace-panel"
import { WorkspaceLayout } from "@/modules/nova-web/components/workspace-layout"
import { ConversationSplitContext } from "@/modules/nova-web/components/side-thread-group"
import type {
  HarnessProvider,
  NovaAgentMode,
  NovaEffort,
} from "@/modules/nova-web/models"
import {
  sessionUiLabel,
  sessionUiStatus,
  type ApprovalRequest,
  type SessionDetail,
  type TimelineActivity,
  type TimelineEntry,
} from "@/modules/nova-web/types"
import type { LocalProjectDto } from "@/modules/nova-web/api"
import { ProjectPicker, type ProjectSelection } from "@/modules/nova-web/components/project-picker"
import type { WorkingStep } from "@/modules/nova-web/working-steps"
import type { LocalWorkspaceState } from "@/modules/nova-web/local-workspace"
import type { LocalAttachment } from "@/modules/nova/attachments/contracts"
import type { NovaReference } from "@/modules/nova/references/contracts"

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function workedMsBetween(prev: TimelineEntry, next: TimelineEntry): number | null {
  const a = Date.parse(prev.createdAt)
  const b = Date.parse(next.createdAt)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null
  return b - a
}

export function ThreadView({
  session,
  projectLocked = false,
  timeline,
  approvals,
  draft,
  references,
  onReferencesChange,
  localFiles,
  onLocalFilesChange,
  localProject,
  workspaceControls,
  readWorkspaceFile,
  writeWorkspaceFile,
  onLocalProjectChange,
  onProjectChange,
  onManageProjects,
  streamingText,
  streamingUpdates,
  streamingToolStarted,
  streamPhase,
  workingSteps,
  streaming,
  workingSince,
  completedWorkByRunId,
  fileProposals,
  applyStatus,
  onApplyProposals,
  loading,
  decidingApprovalId,
  detailsOpen,
  model,
  provider,
  effort,
  mode,
  onDraftChange,
  onModelChange,
  onEffortChange,
  onModeChange,
  onSubmit,
  onStop,
  onRefresh,
  onToggleDetails,
  onDecision,
  onInteractionAnswer,
  onInteractionDecision,
  decidingInteractionId,
  onResumeInterrupted,
  chatOnly = false,
  agentName = "Nova",
}: {
  session: SessionDetail
  projectLocked?: boolean
  chatOnly?: boolean
  agentName?: string
  timeline: TimelineEntry[]
  approvals: ApprovalRequest[]
  draft: string
  references: NovaReference[]
  onReferencesChange: (references: NovaReference[]) => void
  localFiles: LocalAttachment[]
  onLocalFilesChange: (files: LocalAttachment[]) => void
  localProject?: LocalProjectDto | null
  workspaceControls?: ReactNode
  readWorkspaceFile?: (path: string) => Promise<string>
  writeWorkspaceFile?: (path: string, content: string) => Promise<void>
  onLocalProjectChange?: (project: LocalWorkspaceState) => void
  onProjectChange?: (selection: ProjectSelection) => void
  onManageProjects?: () => void
  streamingText: string
  streamingUpdates: string[]
  streamingToolStarted: boolean
  streamPhase: string | null
  workingSteps: WorkingStep[]
  streaming: boolean
  workingSince: number | null
  completedWorkByRunId?: Record<string, { steps: WorkingStep[]; since: number; until: number }>
  fileProposals?: Array<{ path: string; content: string; language?: string }>
  applyStatus?: string | null
  onApplyProposals?: () => void | Promise<void>
  loading: boolean
  decidingApprovalId: string | null
  detailsOpen: boolean
  model: string
  provider: HarnessProvider
  effort: NovaEffort
  mode: NovaAgentMode
  onDraftChange: (value: string) => void
  onModelChange: (selection: { provider: HarnessProvider; model: string }) => void
  onEffortChange: (effort: NovaEffort) => void
  onModeChange: (mode: NovaAgentMode) => void
  onSubmit: () => void
  onStop?: () => void
  onRefresh: () => void
  onToggleDetails: () => void
  onDecision: (approval: ApprovalRequest, decision: "approved" | "denied") => void
  onInteractionAnswer?: (activity: TimelineActivity, answers: string[]) => void
  onInteractionDecision?: (activity: TimelineActivity, decision: "approve" | "deny") => void
  decidingInteractionId?: string | null
  /** Offer to continue a provider session whose last run was interrupted. */
  onResumeInterrupted?: () => void
}) {
  const conversationSplit = useContext(ConversationSplitContext)
  const bottomRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => Date.now())
  const [jump, setJump] = useState<{ sessionId: string; visible: boolean } | null>(null)
  const showJump = jump?.sessionId === session.id && jump.visible

  const sessionApprovals = approvals.filter(
    (approval) => approval.sessionId === session.id && approval.status === "pending",
  )
  const uiStatus = streaming ? "working" : sessionUiStatus(session)
  // Provider-lane runs that ended interrupted keep their native thread —
  // offer a one-click resume while the latest run is the interrupted one.
  const interruptedRun = !streaming && session.runs[0]?.status === "interrupted" ? session.runs[0] : null

  useEffect(() => {
    if (!workingSince && !streaming) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [streaming, workingSince])

  useEffect(() => {
    if (!showJump) bottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" })
  }, [session.id, timeline.length, streamingText, streamingUpdates, streaming, sessionApprovals.length, showJump])

  const visibleTimeline = useMemo(() => {
    return timeline.filter((entry) => {
      if (entry.kind !== "activity") return true
      if (entry.type === "subagent") return false
      // Working/tool noise lives in WorkingProcess, not as separate timeline cards.
      if (entry.type === "acknowledgement" && entry.status === "working") return false
      if (entry.type === "action" || entry.type === "result") return false
      if ((entry.type as string) === "tool_result") return entry.status === "failed" || entry.status === "denied"
      if (entry.type === "plan" && !entry.body) return false
      return true
    })
  }, [timeline])

  const workedSeconds = workingSince
    ? Math.max(1, Math.floor((now - workingSince) / 1000))
    : null

  function onScroll() {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    const visible = distance > 180
    setJump((current) => current?.sessionId === session.id && current.visible === visible ? current : { sessionId: session.id, visible })
  }

  return (
    <div className="nova-ai dark flex h-full min-h-0 flex-col bg-[#0e0e10]">
      {/* Capy-like thin header */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] bg-[#0e0e10] px-5">
        <span
          className={cn(
            "size-2 rounded-full",
            uiStatus === "working" || uiStatus === "idle" ? "bg-emerald-400" : "bg-[#3d3d3d]",
          )}
        />
        <h1 className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#ededf0]">
          {session.objective}
        </h1>
        <div className="hidden sm:block">
          {chatOnly ? <span className="text-[11px] text-[#92929b]">{agentName}</span> : <ProjectPicker
            value={localProject}
            disabled={loading || streaming || projectLocked}
            onChange={(selection) => onProjectChange?.(selection)}
            onManageProjects={onManageProjects}
          />}
        </div>
        {streaming && workedSeconds != null ? (
          <span className="hidden text-[11px] text-[#92929b] sm:inline">
            Working · {formatDuration(workedSeconds * 1000)}
          </span>
        ) : (
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.08em] text-[#66666e] sm:inline">
            {sessionUiLabel(uiStatus)}
          </span>
        )}
        <button
          type="button"
          onClick={() => {
            if (typeof window !== "undefined") window.location.href = "/settings?section=usage"
          }}
          className="rounded-md px-2 py-1 text-[12px] text-[#a1a1aa] transition hover:bg-white/[0.04] hover:text-[#c8c8c8]"
          title="Usage"
        >
          Usage
        </button>
        <button
          type="button"
          onClick={onToggleDetails}
          className={cn(
            "flex size-7 items-center justify-center rounded-md transition",
            chatOnly && "hidden",
            detailsOpen
              ? "bg-white/[0.06] text-[#ededf0]"
              : "text-[#85858e] hover:bg-white/[0.04] hover:text-[#a0a0a0]",
          )}
          aria-label="Toggle details"
        >
          <PanelRight className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onRefresh}
          className="flex size-7 items-center justify-center rounded-md text-[#85858e] transition hover:bg-white/[0.04] hover:text-[#a0a0a0]"
          aria-label="More"
        >
          <MoreHorizontal className="size-3.5" />
        </button>
      </header>

      <WorkspaceLayout
        open={!chatOnly && detailsOpen && !conversationSplit}
        renderWorkspace={(expanded, onToggleExpanded) => (
          <WorkspacePanel
            key={session.id}
            session={session}
            timeline={timeline}
            workingSteps={workingSteps}
            streaming={streaming}
            localProject={localProject}
            readWorkspaceFile={readWorkspaceFile}
            writeWorkspaceFile={writeWorkspaceFile}
            localFiles={localFiles}
            fileProposals={fileProposals}
            expanded={expanded}
            onToggleExpanded={onToggleExpanded}
            onClose={onToggleDetails}
          />
        )}
      >
      <div className="relative flex min-h-0 flex-1">
        <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[760px] px-5 py-8 sm:px-8">
            {sessionApprovals.map((approval) => (
              <div key={approval.id} className="mb-4">
                <ApprovalCard
                  approval={approval}
                  deciding={decidingApprovalId === approval.id}
                  onDecision={onDecision}
                />
              </div>
            ))}

            {visibleTimeline.length > 0 || streaming ? (
              <>
                {visibleTimeline.map((entry, index) => {
                  const prev = visibleTimeline[index - 1]
                  const isAnswer =
                    (entry.kind === "activity" && entry.type === "response")
                    || (entry.kind === "message" && entry.role === "assistant")
                  const runId = entry.kind === "activity" ? entry.runId : null
                  const completed = runId && completedWorkByRunId
                    ? completedWorkByRunId[runId]
                    : null

                  // Full Capy-style working log frozen onto this run's answer.
                  if (isAnswer && completed && completed.steps.length > 0) {
                    return (
                      <div key={`${entry.kind}-${entry.id}`}>
                        <WorkingProcess
                          steps={completed.steps}
                          workingSince={completed.since}
                          workingUntil={completed.until}
                          streaming={false}
                          agentName="Nova"
                        />
                        <TimelineItem entry={entry} />
                      </div>
                    )
                  }

                  const showWorked =
                    isAnswer
                    && prev
                    && (
                      (prev.kind === "message" && prev.role === "user")
                      || (prev.kind === "activity" && prev.type !== "response")
                    )
                  let workedMs: number | null = null
                  if (showWorked) {
                    for (let i = index - 1; i >= 0; i -= 1) {
                      const candidate = visibleTimeline[i]
                      if (candidate?.kind === "message" && candidate.role === "user") {
                        workedMs = workedMsBetween(candidate, entry)
                        break
                      }
                    }
                  }
                  return (
                    <div key={`${entry.kind}-${entry.id}`}>
                      {showWorked && workedMs != null ? <WorkedFor ms={workedMs} /> : null}
                      <TimelineItem entry={entry} onInteractionAnswer={onInteractionAnswer} onInteractionDecision={onInteractionDecision} decidingInteractionId={decidingInteractionId} />
                    </div>
                  )
                })}
                {streaming ? (
                  <div className="pt-1">
                    <div aria-live="polite" aria-atomic="false">
                      {streamingUpdates.map((update, index) => <StreamingBubble key={index} text={update} complete />)}
                      {!streamingToolStarted && streamingText ? <StreamingBubble text={streamingText} /> : null}
                      {!streamingUpdates.length && !streamingText ? <p className="nova-ai py-4 text-sm leading-6 text-foreground">I’ll look into your request and keep you updated as I work.</p> : null}
                    </div>
                    <WorkingProcess
                      steps={workingSteps}
                      workingSince={workingSince}
                      streaming
                      agentName="Nova"
                    />
                    {streamingToolStarted ? <StreamingBubble text={streamingText} phase={streamPhase} /> : null}
                  </div>
                ) : null}
                {!streaming && !draft.trim() && (() => {
                  const last = visibleTimeline.at(-1)
                  const isAnswer = last && (last.kind === "message" && last.role === "assistant" || last.kind === "activity" && last.type === "response")
                  const lastQuestion = [...visibleTimeline].reverse().find((entry) => entry.kind === "message" && entry.role === "user")
                  if (!isAnswer || !lastQuestion || lastQuestion.kind !== "message") return null
                  const question = lastQuestion.content.trim().slice(0, 160)
                  if (!question) return null
                  const prompts = [`Explain the key points in more detail.`, `What are the next steps based on your answer?`, `Summarize your answer to: ${question}`]
                  return <div aria-label="Follow-up suggestions" className="mt-4 flex flex-wrap gap-2">{prompts.map((prompt) => <button key={prompt} type="button" onClick={() => onDraftChange(prompt)} className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-xs text-[#b7b7bf] transition hover:border-[#2dd4bf]/40 hover:text-white focus-visible:outline-2 focus-visible:outline-neutral-400">{prompt}</button>)}</div>
                })()}
              </>
            ) : (
              <EmptyState className="mx-auto py-16">
                <EmptyStateGreeting>What shall we work on?</EmptyStateGreeting>
                <p className="-mt-4 text-center text-[13px] leading-6 text-muted-foreground">Bring a question, a task, or a little context. {agentName} will take it from here.</p>
                <EmptyStateSuggestions>
                  {(chatOnly ? ["Help me think through an idea", "Summarize what you can help with"] : ["Explore this project", "Help me fix a bug", "Plan a new feature"]).map((prompt, index) => (
                    <EmptyStateSuggestion key={prompt} index={index} onClick={() => onDraftChange(prompt)}>{prompt}</EmptyStateSuggestion>
                  ))}
                </EmptyStateSuggestions>
              </EmptyState>
            )}
            <div ref={bottomRef} className="h-6" />
          </div>
        </div>

        {showJump ? (
          <button
            type="button"
            onClick={() => bottomRef.current?.scrollIntoView({ behavior: "smooth" })}
            className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#151517]/95 px-3 py-1.5 text-[12px] text-[#a0a0a0] shadow-lg backdrop-blur transition hover:text-white"
          >
            <ChevronDown className="size-3.5" />
            Jump to latest
          </button>
        ) : null}

      </div>

      <div className="shrink-0 px-4 pb-4 pt-2 sm:px-6">
        <div className="mx-auto max-w-[760px]">
          {!chatOnly && workspaceControls && <div className="mb-2 flex items-center gap-3">{workspaceControls}</div>}
          {interruptedRun && onResumeInterrupted ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2">
              <p className="min-w-0 flex-1 text-[12.5px] leading-5 text-amber-100/80">
                The agent session was interrupted — its thread is preserved.
              </p>
              <button
                type="button"
                onClick={onResumeInterrupted}
                disabled={loading}
                className="shrink-0 rounded-full bg-amber-300 px-3.5 py-1.5 text-[12.5px] font-medium text-[#0c0c0c] transition hover:bg-amber-200 disabled:opacity-50"
              >
                Resume session
              </button>
            </div>
          ) : null}
          {fileProposals && fileProposals.length > 0 ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-[#2dd4bf]/25 bg-[#2dd4bf]/[0.06] px-3 py-2">
              <p className="min-w-0 flex-1 text-[12.5px] leading-5 text-[#b8d9d4]">
                {applyStatus
                  ? applyStatus
                  : `${fileProposals.length} file${fileProposals.length === 1 ? "" : "s"} ready — one click writes the whole set into your project folder`}
              </p>
              <button
                type="button"
                onClick={() => void onApplyProposals?.()}
                disabled={streaming || loading || Boolean(applyStatus?.startsWith("Granting"))}
                className="shrink-0 rounded-full bg-[#2dd4bf] px-3.5 py-1.5 text-[12.5px] font-medium text-[#0c0c0c] transition hover:bg-[#5eead4] disabled:opacity-50"
              >
                {applyStatus?.startsWith("Applied") && !applyStatus.includes("Couldn’t")
                  ? "Applied"
                  : "Make these changes"}
              </button>
            </div>
          ) : null}
          <Composer
            value={draft}
            onChange={onDraftChange}
            references={chatOnly ? [] : references}
            onReferencesChange={chatOnly ? undefined : onReferencesChange}
            localFiles={chatOnly ? [] : localFiles}
            onLocalFilesChange={chatOnly ? undefined : onLocalFilesChange}
            onLocalProjectChange={chatOnly ? undefined : onLocalProjectChange}
            projectLocked={projectLocked || chatOnly}
             modelLocked={chatOnly}
            onSubmit={onSubmit}
            onStop={onStop}
            streaming={streaming}
            disabled={loading}
            model={model}
            provider={provider}
            effort={effort}
            mode={chatOnly ? "chat" : mode}
            onModelChange={onModelChange}
            onEffortChange={onEffortChange}
            onModeChange={chatOnly ? undefined : onModeChange}
            placeholder={chatOnly ? `Message ${agentName}…` : "Message Nova…"}
          />
        </div>
      </div>
      </WorkspaceLayout>
    </div>
  )
}
