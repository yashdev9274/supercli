"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, ChevronDown, GitMerge, GitPullRequest, Search } from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import { Skeleton } from "@/components/ui/skeleton"
import { getReviews, type ReviewItem } from "@/modules/dashboard/actions"
import { getConnectedRepos } from "@/modules/dashboard/actions/analytics"

type StateFilter = "open" | "merged" | "closed" | "all"

function updatedLabel(value: Date | string) {
  const elapsed = Date.now() - new Date(value).getTime()
  if (!Number.isFinite(elapsed)) return ""
  const days = Math.max(0, Math.floor(elapsed / 86_400_000))
  if (days === 0) return "Today"
  if (days < 7) return `${days}d`
  if (days < 30) return `${Math.floor(days / 7)}w`
  return `${Math.floor(days / 30)}mo`
}

export function PullsView({ onOpenPull, selectedId }: {
  onOpenPull: (id: string) => void
  selectedId?: string
}) {
  const [query, setQuery] = useState("")
  const [repoFilter, setRepoFilter] = useState("all")
  const [stateFilter, setStateFilter] = useState<StateFilter>("all")
  const { data: repos = [] } = useQuery({
    queryKey: ["nova-connected-repos"],
    queryFn: () => getConnectedRepos(),
    staleTime: 60_000,
  })
  const { data: reviews = [], isLoading, isFetching, error } = useQuery({
    queryKey: ["nova-reviews", repoFilter === "all" ? undefined : repoFilter],
    queryFn: () => getReviews(repoFilter === "all" ? undefined : repoFilter),
    refetchInterval: (q) => q.state.data?.some((item) => item.status === "pending") ? 5_000 : false,
  })
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase()
    return reviews.filter((item) => {
      if (stateFilter !== "all" && item.prState !== stateFilter) return false
      return !search || `${item.prTitle} ${item.repository.fullName} ${item.prNumber}`.toLowerCase().includes(search)
    })
  }, [query, reviews, stateFilter])

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#111113] text-[#e8e8ea]">
      <header className="flex h-[50px] shrink-0 items-center border-b border-white/[0.08] px-5">
        <h1 className="text-[13px] font-semibold">Pull requests</h1>
        {isFetching && !isLoading ? <span className="ml-2 text-[11px] text-[#85858e]">Refreshing…</span> : null}
      </header>
      <div className="shrink-0 space-y-2 px-3 py-3">
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Pull request state">
          {([ ["open", "Open"], ["merged", "Merged"], ["closed", "Closed"], ["all", "All"] ] as const).map(([value, label]) => (
            <button key={value} type="button" onClick={() => setStateFilter(value)} aria-pressed={stateFilter === value} className={cn("rounded-md border border-white/[0.08] px-3 py-1.5 text-xs transition-colors", stateFilter === value ? "bg-white/[0.1] text-white" : "bg-white/[0.03] text-[#99999f] hover:bg-white/[0.07] hover:text-white")}>{label}</button>
          ))}
        </div>
        <div className="flex gap-2">
          <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-white/[0.08] bg-white/[0.025] px-2.5">
            <Search className="size-3.5 shrink-0 text-[#85858e]" />
            <input aria-label="Search pull requests" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search pull requests" className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[#71717a]" />
          </label>
          <label className="relative flex h-8 max-w-[45%] items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.025] px-2.5 text-xs text-[#aaa]">
            <span className="truncate">{repoFilter === "all" ? "All repos" : repoFilter}</span><ChevronDown className="size-3 shrink-0" />
            <select aria-label="Repository filter" value={repoFilter} onChange={(event) => setRepoFilter(event.target.value)} className="absolute inset-0 w-full cursor-pointer opacity-0">
              <option value="all">All repos</option>
              {repos.map((repo) => <option key={repo.fullName ?? repo.name} value={repo.fullName ?? repo.name}>{repo.fullName ?? repo.name}</option>)}
            </select>
          </label>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {isLoading ? <div className="space-y-0.5" aria-busy="true" aria-label="Loading pull requests">{[0, 1, 2, 3, 4, 5, 6].map((item) => <div key={item} className="flex min-h-11 items-center gap-2 px-3"><Skeleton className="size-3.5 shrink-0 rounded" /><Skeleton className="h-3 w-10 shrink-0" /><Skeleton className="h-3 flex-1" /><Skeleton className="h-3 w-16 shrink-0" /><Skeleton className="h-3 w-8 shrink-0" /></div>)}</div> : error ? <div className="flex items-center gap-2 px-3 py-10 text-xs text-red-300"><AlertTriangle className="size-4" />{error instanceof Error ? error.message : "Could not load pull requests."}</div> : filtered.length === 0 ? <p className="px-3 py-10 text-center text-xs text-[#999]">{reviews.length ? "No pull requests match these filters." : "Connect a GitHub repository to see pull requests here."}</p> : <>
          <div className="rounded-md bg-white/[0.035] px-3 py-2.5 text-xs text-[#c7c7ca]">Recently updated <span className="ml-1 text-[#777]">{filtered.length}</span></div>
          <div className="mt-1 space-y-0.5">{filtered.map((item: ReviewItem) => {
            const selected = selectedId === item.id || selectedId === encodeURIComponent(item.id)
            const Icon = item.prState === "merged" ? GitMerge : GitPullRequest
            return <button key={item.id} type="button" onClick={() => onOpenPull(item.id)} aria-current={selected ? "true" : undefined} className={cn("flex min-h-11 w-full items-center gap-2 rounded-md border px-3 text-left text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-400", selected ? "border-violet-400/60 bg-white/[0.05]" : "border-transparent hover:bg-white/[0.045]")}>
              <Icon className={cn("size-3.5 shrink-0", item.prState === "merged" ? "text-violet-400" : item.prState === "closed" ? "text-red-400" : "text-emerald-400")} />
              <span className="shrink-0 font-mono text-[#85858e]">#{item.prNumber}</span>
              <span className="min-w-0 flex-1 truncate text-[#e1e1e3]">{item.prTitle}</span>
              <span className="hidden max-w-28 truncate text-[#85858e] sm:inline" title={item.repository.fullName}>{item.repository.name}</span>
              <span className="shrink-0 tabular-nums text-[#85858e]">{updatedLabel(item.updatedAt ?? item.createdAt)}</span>
            </button>
          })}</div>
        </>}
      </div>
    </div>
  )
}
