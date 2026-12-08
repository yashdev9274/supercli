"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, Code2, FileDiff, Loader2 } from "@/modules/nova-web/nova-icons"
import { toast } from "sonner"

import {
  getPrDiffFiles,
  getPrGithubDetails,
  commentOnPullRequest,
  getReview,
  queueReview,
} from "@/modules/dashboard/actions"
import {
  PrWorkspace,
  type PrTab,
} from "@/modules/pull-requests/components/pr-workspace"

const STALE_PENDING_MS = 10 * 60 * 1000

function isStalePending(review: {
  status: string
  updatedAt?: Date | string
} | null | undefined) {
  if (review?.status !== "pending" || !review.updatedAt) return false
  return Date.now() - new Date(review.updatedAt).getTime() >= STALE_PENDING_MS
}

function hasCompletedReview(review: {
  status: string
  review?: string
} | null | undefined) {
  if (!review) return false
  if (review.status !== "completed") return false
  const text = review.review?.trim() ?? ""
  if (!text) return false
  if (text === "Waiting for AI review worker…" || text === "Review queued.") {
    return false
  }
  return true
}

function githubPullUrl(
  fullName: string | undefined,
  prNumber: number | undefined,
): string | null {
  if (!fullName || !prNumber || !Number.isInteger(prNumber) || prNumber < 1) {
    return null
  }

  const parts = fullName.split("/")
  if (
    parts.length !== 2
    || parts.some((part) => !part || part === "." || part === ".." || !/^[\w.-]+$/.test(part))
  ) {
    return null
  }

  return `https://github.com/${parts.map(encodeURIComponent).join("/")}/pull/${prNumber}`
}

export function PullDetailView({
  pullId,
  onBack,
}: {
  pullId: string
  onBack: () => void
}) {
  const id = useMemo(() => {
    try {
      return decodeURIComponent(pullId)
    } catch {
      return pullId
    }
  }, [pullId])

  const queryClient = useQueryClient()
  const autoQueuedRef = useRef(false)
  const [tab, setTab] = useState<PrTab>("Overview")

  const { data: review, isLoading } = useQuery({
    queryKey: ["nova-review", id],
    queryFn: () => getReview(id),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === "pending" ? 4000 : false
    },
  })

  const { data: files = [], isLoading: filesLoading } = useQuery({
    queryKey: ["nova-pr-diff", id],
    queryFn: () => getPrDiffFiles(id),
    enabled: Boolean(review),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })

  // Older dashboard responses may omit these fields even when the server has
  // the separate GitHub details action. Try it before treating them as missing.
  const githubFallback = useQuery({
    queryKey: ["nova-pr-github-fallback", id],
    queryFn: () => getPrGithubDetails(id),
    enabled: Boolean(review && !review.githubDetails && !review.githubDetailsError),
    retry: false,
    staleTime: 30_000,
  })

  const commentMutation = useMutation({
    mutationFn: (body: string) => commentOnPullRequest(id, body),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["nova-review", id] }),
        queryClient.invalidateQueries({ queryKey: ["nova-pr-github-fallback", id] }),
      ])
    },
  })

  const queueMutation = useMutation({
    mutationFn: () => queueReview(id),
    onSuccess: async (result) => {
      toast.success(result.message || "AI review completed")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["nova-review", id] }),
        queryClient.invalidateQueries({ queryKey: ["nova-reviews"] }),
      ])
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to queue review")
    },
  })

  useEffect(() => {
    if (isLoading || !review || autoQueuedRef.current) return
    if (review.prState && review.prState !== "open") return
    if (hasCompletedReview(review)) return
    if (review.status === "pending" || review.status === "failed") return
    if (review.status !== "unreviewed" && review.review?.trim()) return

    autoQueuedRef.current = true
    queueMutation.mutate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, review?.status, review?.prState, review?.review])

  const stalePending = isStalePending(review)
  const isGenerating =
    queueMutation.isPending || (review?.status === "pending" && !stalePending)
  const completed = hasCompletedReview(review)
  const showGenerate =
    !!review
    && !completed
    && !isGenerating
    && (
      review.status === "unreviewed"
      || review.status === "failed"
      || stalePending
      || !review.review?.trim()
    )
  const pullUrl = githubPullUrl(review?.repository.fullName, review?.prNumber)

  if (!isLoading && !review) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[#0e0e10] text-[13px] text-[#85858e]">
        <p>Pull request not found.</p>
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-[12px] text-[#a0a0a0] hover:bg-white/[0.04]"
        >
          Back to pull requests
        </button>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#0e0e10]">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-4 sm:px-6">
        <button
          type="button"
          onClick={onBack}
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-[#8a8a8a] transition hover:bg-white/[0.04] hover:text-[#e8e8e8]"
        >
          <ArrowLeft className="size-3.5" />
          Pulls
        </button>
        {isLoading ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] text-[#85858e]">
            <Loader2 className="size-3.5 animate-spin" />
            Loading review…
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[12px] text-[#a0a0a0]">
            {review?.repository.fullName}#{review?.prNumber}
          </span>
        )}
        {pullUrl ? (
          <div className="flex shrink-0 items-center gap-1">
            <a
              href={pullUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open pull request on GitHub (opens in a new tab)"
              title="Open pull request on GitHub"
              className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-[#a0a0a0] transition hover:bg-white/[0.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/40"
            >
              <Code2 aria-hidden="true" className="size-4" />
              <span className="hidden sm:inline">Code</span>
            </a>
            <a
              href={`${pullUrl}/files`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open changed files on GitHub (opens in a new tab)"
              title="Open changed files on GitHub"
              className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-[#a0a0a0] transition hover:bg-white/[0.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/40"
            >
              <FileDiff aria-hidden="true" className="size-4" />
              <span className="hidden sm:inline">Files</span>
            </a>
          </div>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <PrWorkspace
          activeId={id}
          novaLayout
          githubDetails={review?.githubDetails ?? githubFallback.data}
          githubLoading={isLoading || (Boolean(review && !review.githubDetails && !review.githubDetailsError) && githubFallback.isFetching)}
          githubError={review?.githubDetailsError ?? (githubFallback.error instanceof Error ? githubFallback.error.message : githubFallback.isError ? "Could not load GitHub details." : undefined)}
          onGithubRetry={() => {
            void queryClient.invalidateQueries({ queryKey: ["nova-review", id] })
            if (!review?.githubDetails) void githubFallback.refetch()
          }}
          onComment={async (body) => { await commentMutation.mutateAsync(body) }}
          commentPending={commentMutation.isPending}
          review={review}
          files={files}
          filesLoading={filesLoading}
          tab={tab}
          onTabChange={setTab}
          isGenerating={Boolean(isGenerating && !completed)}
          completed={completed}
          showGenerate={showGenerate}
          onGenerate={() => queueMutation.mutate()}
          generatePending={queueMutation.isPending}
        />
      </div>
    </div>
  )
}
