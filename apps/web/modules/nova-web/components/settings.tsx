"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Activity,
  ArrowLeft,
  ChevronDown,
  Copy,
  Cpu,
  CreditCard,
  ExternalLink,
  FolderGit2,
  FolderOpen,
  Github,
  Keyboard,
  Loader2,
  MoreHorizontal,
  Monitor,
  Palette,
  Plus,
  Search,
  Settings2,
  Trash2,
  UserRound,
  Wallet,
} from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import { Skeleton } from "@/components/ui/skeleton"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import {
  createLocalProjectFromGithub,
  listLocalProjects,
  requestJson,
  type LocalProjectDto,
} from "@/modules/nova-web/api"
import { AccountMenu } from "@/modules/nova-web/components/account-menu"
import { BillingSection } from "@/modules/nova-web/components/settings-billing"
import { UsageSection } from "@/modules/nova-web/components/settings-usage"
import { ModelsSection } from "@/modules/nova-web/components/settings-models"
import { AppearanceSection } from "@/modules/nova-web/components/settings-appearance"
import { ComputerUseSection } from "@/modules/nova-web/components/settings-computer-use"
import { ShortcutsSection } from "@/modules/nova-web/components/settings-shortcuts"
import type { HarnessProvider } from "@/modules/nova-web/models"
import { getConnectedRepos } from "@/modules/dashboard/actions/analytics"
import type { SettingsActivity, SettingsUsage } from "@/modules/nova/settings/service"
import {
  localWorkspaceSupportsPicker,
  pickLocalWorkspaceFolder,
} from "@/modules/nova-web/local-workspace"
import type { SettingsSectionId } from "@/modules/nova-web/settings-sections"
import { sessionTitle, type NovaUser } from "@/modules/nova-web/types"

export type { SettingsSectionId } from "@/modules/nova-web/settings-sections"
export { normalizeSettingsSection, SETTINGS_SECTIONS } from "@/modules/nova-web/settings-sections"

type SettingsSectionMeta = {
  id: SettingsSectionId
  label: string
  icon: React.ComponentType<{ className?: string }>
}

const SETTINGS_NAV_GROUPS: Array<{
  id: string
  label?: string
  items: SettingsSectionMeta[]
}> = [
  {
    id: "account",
    items: [{ id: "profile", label: "Profile", icon: UserRound }],
  },
  {
    id: "nova",
    label: "Nova",
    items: [
      { id: "general", label: "General", icon: Settings2 },
      { id: "appearance", label: "Appearance", icon: Palette },
      { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
    ],
  },
  {
    id: "agents",
    label: "Agents",
    items: [
      { id: "models", label: "Models", icon: Cpu },
      { id: "usage", label: "Usage", icon: CreditCard },
      { id: "billing", label: "Billing", icon: Wallet },
    ],
  },
  {
    id: "connections",
    label: "Connections",
    items: [{ id: "computer-use", label: "Computer use", icon: Monitor }],
  },
  {
    id: "workspace",
    label: "Workspace",
    items: [
      { id: "projects", label: "Projects", icon: FolderGit2 },
      { id: "activity", label: "Activity", icon: Activity },
    ],
  },
]

const PREFS_KEY = "nova:settings:general"

type GeneralPrefs = {
  openLinksInDesktop: boolean
  enterBehavior: "interrupt" | "queue" | "newline"
  cmdEnterBehavior: "queue" | "interrupt" | "steer"
  altEnterBehavior: "steer" | "queue" | "interrupt"
}

const DEFAULT_PREFS: GeneralPrefs = {
  openLinksInDesktop: false,
  enterBehavior: "interrupt",
  cmdEnterBehavior: "queue",
  altEnterBehavior: "steer",
}

function readPrefs(): GeneralPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return DEFAULT_PREFS
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) as Partial<GeneralPrefs> }
  } catch {
    return DEFAULT_PREFS
  }
}

function writePrefs(prefs: GeneralPrefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
}

export function SettingsView({
  user,
  section,
  onSectionChange,
  onBack,
  onNavigate,
  provider,
  model,
  onUseModel,
}: {
  provider: HarnessProvider
  model: string
  onUseModel: (selection: { provider: HarnessProvider; model: string }) => void
  user: NovaUser
  section: SettingsSectionId
  onSectionChange: (section: SettingsSectionId) => void
  onBack: () => void
  onNavigate: (href: string) => void
}) {
  const [query, setQuery] = useState("")
  const [prefs, setPrefs] = useState<GeneralPrefs>(DEFAULT_PREFS)
  const [copied, setCopied] = useState<string | null>(null)
  const [activity, setActivity] = useState<SettingsActivity | null>(null)
  const [activityRange, setActivityRange] = useState<7 | 30 | 90>(30)
  const [activityLoading, setActivityLoading] = useState(false)
  const [activityError, setActivityError] = useState<string | null>(null)
  const [usage, setUsage] = useState<SettingsUsage | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [usageError, setUsageError] = useState<string | null>(null)
  const [usageRefresh, setUsageRefresh] = useState(0)

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      setPrefs(readPrefs())
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (section !== "activity") return
    let cancelled = false
    void Promise.resolve().then(async () => {
      if (cancelled) return
      setActivityLoading(true)
      setActivityError(null)
      try {
        const payload = await requestJson<SettingsActivity>(
          `/api/nova/settings/activity?range=${activityRange}`,
        )
        if (!cancelled) setActivity(payload)
      } catch (error) {
        if (!cancelled) {
          setActivityError(error instanceof Error ? error.message : "Could not load activity")
        }
      } finally {
        if (!cancelled) setActivityLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [activityRange, section])

  useEffect(() => {
    if (section !== "usage") return
    let cancelled = false
    void Promise.resolve().then(async () => {
      if (cancelled) return
      setUsageLoading(true)
      setUsageError(null)
      try {
        const payload = await requestJson<SettingsUsage>("/api/nova/settings/usage")
        if (!cancelled) setUsage(payload)
      } catch (error) {
        if (!cancelled) {
          setUsage(null)
          setUsageError(error instanceof Error ? error.message : "Could not load usage")
        }
      } finally {
        if (!cancelled) setUsageLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [section, usageRefresh])

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return SETTINGS_NAV_GROUPS
    return SETTINGS_NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => item.label.toLowerCase().includes(q)),
    })).filter((group) => group.items.length > 0)
  }, [query])

  function updatePrefs(patch: Partial<GeneralPrefs>) {
    setPrefs((current) => {
      const next = { ...current, ...patch }
      writePrefs(next)
      return next
    })
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label)
      window.setTimeout(() => setCopied(null), 1_500)
    } catch {
      setCopied(null)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0e0e10] text-[13px] text-[#f2f2f2] sm:flex-row">
      <aside className="flex w-full shrink-0 flex-col border-b border-white/[0.08] bg-[#0e0e10] sm:w-[208px] sm:border-b-0 sm:border-r">
        <div className="flex h-11 items-center gap-2 border-b border-white/[0.05] px-3">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12px] text-[#c0c0c0] transition hover:bg-white/[0.04] hover:text-white"
          >
            <ArrowLeft className="size-3.5" />
            Settings
          </button>
        </div>
        <div className="px-2 py-2">
          <div className="flex h-8 items-center gap-2 rounded-lg border border-white/[0.06] bg-[#151517] px-2.5">
            <Search className="size-3.5 text-[#a8a8a8]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search settings"
              className="min-w-0 flex-1 bg-transparent text-[12px] text-[#f2f2f2] outline-none placeholder:text-[#71717a]"
            />
          </div>
        </div>
        <nav
          aria-label="Settings sections"
          className="flex min-h-0 gap-1 overflow-x-auto px-2 pb-2 sm:block sm:flex-1 sm:overflow-y-auto sm:px-2 sm:pb-3"
        >
          {filteredGroups.map((group, groupIndex) => (
            <section
              key={group.id}
              aria-label={group.label ?? "Account"}
              className={cn("contents sm:block", groupIndex > 0 && "sm:mt-3")}
            >
              <h2
                className={cn(
                  "hidden px-2 py-1 text-[12px] font-normal text-[#a8a8a8] sm:block",
                  !group.label && "sr-only",
                )}
              >
                {group.label ?? "Account"}
              </h2>
              <div className="contents sm:flex sm:flex-col sm:gap-0.5">
                {group.items.map((item) => (
                  <SettingsNavItem
                    key={item.id}
                    item={item}
                    active={section === item.id}
                    onSelect={onSectionChange}
                  />
                ))}
              </div>
            </section>
          ))}
          {filteredGroups.length === 0 ? (
            <p className="hidden px-2 py-3 text-[12px] text-[#a8a8a8] sm:block">
              No settings found.
            </p>
          ) : null}
        </nav>
        <div className="border-t border-white/[0.05] p-2">
          <AccountMenu user={user} onNavigate={onNavigate} />
        </div>
      </aside>

      <section className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[#0e0e10]">
        <div className={cn("mx-auto px-5 py-9 sm:px-10 sm:py-14", section === "models" || section === "usage" ? "max-w-[1040px]" : "max-w-[840px]")}>
          {section === "general" ? (
            <GeneralSection prefs={prefs} onChange={updatePrefs} />
          ) : null}
          {section === "appearance" ? <AppearanceSection /> : null}
          {section === "computer-use" ? <ComputerUseSection userId={user.id} /> : null}
          {section === "profile" ? (
            <ProfileSection user={user} copied={copied} onCopy={copyText} />
          ) : null}
          {section === "projects" ? (
            <ProjectsSection onNavigate={onNavigate} />
          ) : null}
          {section === "models" ? (
            <ModelsSection provider={provider} model={model} onUseModel={onUseModel} />
          ) : null}
          {section === "activity" ? (
            <ActivitySection
              range={activityRange}
              onRangeChange={setActivityRange}
              loading={activityLoading}
              error={activityError}
              data={activity}
              onOpenThread={(id) => onNavigate(`/s/${id}`)}
            />
          ) : null}
          {section === "usage" ? (
            <UsageSection loading={usageLoading} error={usageError} data={usage} onRefresh={() => setUsageRefresh((value) => value + 1)} />
          ) : null}
          {section === "billing" ? <BillingSection /> : null}
          {section === "shortcuts" ? <ShortcutsSection userId={user.id} /> : null}
        </div>
      </section>
    </div>
  )
}

function SettingsNavItem({
  item,
  active,
  onSelect,
}: {
  item: SettingsSectionMeta
  active: boolean
  onSelect: (section: SettingsSectionId) => void
}) {
  const Icon = item.icon
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => onSelect(item.id)}
      className={cn(
        "flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-[13px] transition sm:w-full",
        active
          ? "bg-white/[0.08] text-white"
          : "text-[#f2f2f2] hover:bg-white/[0.05]",
      )}
    >
      <Icon className="size-4 opacity-80" />
      <span className="truncate">{item.label}</span>
    </button>
  )
}

function relativeUpdated(value: string | null) {
  if (!value) return "—"
  const ms = Date.now() - new Date(value).getTime()
  if (!Number.isFinite(ms) || ms < 0) return "—"
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function ProjectsSection({ onNavigate }: { onNavigate: (href: string) => void }) {
  const [projects, setProjects] = useState<LocalProjectDto[]>([])
  const [repos, setRepos] = useState<Array<{ fullName: string; owner: string; name: string }>>([])
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [removing, setRemoving] = useState<LocalProjectDto | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [projectRes, repoList] = await Promise.all([
        listLocalProjects(),
        getConnectedRepos().catch(() => []),
      ])
      setProjects(projectRes.projects)
      setRepos(repoList)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load projects")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return projects
    return projects.filter((project) =>
      `${project.displayName} ${project.rootName} ${project.repositoryFullName ?? ""}`
        .toLowerCase()
        .includes(q),
    )
  }, [projects, query])

  async function addFromGithub(fullName: string) {
    setBusy(true)
    setError(null)
    try {
      await createLocalProjectFromGithub(fullName)
      setNewOpen(false)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create project from GitHub")
    } finally {
      setBusy(false)
    }
  }

  async function addFromMac() {
    if (!localWorkspaceSupportsPicker()) {
      setError("This browser can’t open folders. Use Chrome or Edge.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const workspace = await pickLocalWorkspaceFolder()
      if (!workspace) return
      setNewOpen(false)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open folder")
    } finally {
      setBusy(false)
    }
  }

  async function removeProject(project: LocalProjectDto) {
    setBusy(true)
    setError(null)
    try {
      await requestJson(`/api/nova/local-projects/${encodeURIComponent(project.id)}`, { method: "DELETE" })
      setProjects((current) => current.filter((item) => item.id !== project.id))
      setRemoving(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove project")
    } finally { setBusy(false) }
  }

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-medium tracking-[-0.025em]">Projects & setup</h1>
          <p className="mt-2 max-w-[520px] text-[13px] leading-5 text-[#c0c0c0]">
            Manage projects, setup, and create new ones from repositories or folders on this Mac.
          </p>
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => setNewOpen((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-[12.5px] text-[#f2f2f2] transition hover:bg-white/[0.07] disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            New project
          </button>
          {newOpen ? (
            <>
              <button type="button" className="fixed inset-0 z-20" aria-label="Close" onClick={() => setNewOpen(false)} />
              <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-[300px] overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517] p-1 shadow-2xl">
                <p className="px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-[#a8a8a8]">
                  Sources
                </p>
                <button
                  type="button"
                  disabled={busy || repos.length === 0}
                  onClick={() => {
                    // If only one repo, create immediately; else show list inline by expanding
                    if (repos.length === 1) void addFromGithub(repos[0]!.fullName)
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-50"
                >
                  <Github className="size-3.5 text-[#c0c0c0]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] text-[#f2f2f2]">GitHub repository</span>
                    <span className="block text-[11px] text-[#c0c0c0]">
                      {repos.length ? `${repos[0]?.owner ?? "account"} · ${repos.length} repos` : "No connected repos"}
                    </span>
                  </span>
                </button>
                {repos.length > 1 ? (
                  <div className="mb-1 max-h-[160px] overflow-y-auto border-t border-white/[0.06] pt-1">
                    {repos.map((repo) => (
                      <button
                        key={repo.fullName}
                        type="button"
                        disabled={busy}
                        onClick={() => void addFromGithub(repo.fullName)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[#e4e4e4] transition hover:bg-white/[0.05]"
                      >
                        <FolderGit2 className="size-3.5 text-[#c0c0c0]" />
                        <span className="truncate">{repo.fullName}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void addFromMac()}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-50"
                >
                  <FolderOpen className="size-3.5 text-[#c0c0c0]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] text-[#f2f2f2]">Open a folder</span>
                    <span className="block text-[11px] text-[#c0c0c0]">Browse this Mac</span>
                  </span>
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-6 flex items-center gap-3">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/[0.08] bg-[#151517] px-3">
          <Search className="size-3.5 shrink-0 text-[#a8a8a8]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search projects"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#f2f2f2] outline-none placeholder:text-[#7c7c85]"
          />
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/[0.06] px-3 py-2 text-[12.5px] text-amber-100/90">
          {error}
        </p>
      ) : null}

      <div className="mt-5 overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
        <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_0.7fr_0.6fr_0.7fr_36px] gap-2 border-b border-white/[0.06] px-4 py-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#a8a8a8]">
          <span>Project</span>
          <span>Repositories</span>
          <span>Setup</span>
          <span>Snapshot</span>
          <span className="text-right">Updated</span>
          <span />
        </div>

        <div className="border-b border-white/[0.05] bg-[#151517] px-4 py-1.5 text-[11px] text-[#c0c0c0]">
          Active {filtered.length}
        </div>

        {loading ? (
          <div aria-busy="true" aria-label="Loading projects">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_0.7fr_0.6fr_0.7fr_36px] items-center gap-2 border-b border-white/[0.04] px-4 py-3 last:border-b-0">
                <div className="flex min-w-0 items-center gap-2.5"><Skeleton className="size-4 shrink-0 rounded" /><div className="min-w-0 flex-1 space-y-1.5"><Skeleton className="h-3 w-2/5" /><Skeleton className="h-2.5 w-1/4" /></div></div>
                <Skeleton className="h-3 w-3/4" /><Skeleton className="h-3 w-2/3" /><Skeleton className="h-3 w-1/2" /><Skeleton className="h-3 w-10 justify-self-end" /><span />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-[#a8a8a8]">
            No projects yet. Create one from GitHub or open a folder on this Mac.
          </p>
        ) : (
          filtered.map((project) => (
            <div
              key={project.id}
              className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_0.7fr_0.6fr_0.7fr_36px] items-center gap-2 border-b border-white/[0.04] px-4 py-3 last:border-b-0"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {project.repositoryFullName ? (
                  <FolderGit2 className="size-4 shrink-0 text-[#c0c0c0]" />
                ) : (
                  <FolderOpen className="size-4 shrink-0 text-[#c0c0c0]" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-[#f2f2f2]">{project.displayName}</p>
                  <p className="truncate text-[11px] text-[#a8a8a8]">
                    {project.fileCount} files{project.truncated ? " · partial" : ""}
                  </p>
                </div>
              </div>
              <p className="truncate text-[12.5px] text-[#d0d0d0]">
                {project.repositoryFullName || "No repositories"}
              </p>
              <p className="text-[12.5px] text-[#c0c0c0]">Default</p>
              <p className="flex items-center gap-1.5 text-[12.5px] text-[#c0c0c0]">
                <span className="size-1.5 rounded-full bg-[#3d3d3d]" />
                Off
              </p>
              <p className="text-right text-[12px] text-[#c0c0c0]">
                {relativeUpdated(project.lastUsedAt || project.updatedAt)}
              </p>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><button type="button" aria-label={`Actions for ${project.displayName}`} disabled={busy} className="flex size-7 items-center justify-center rounded-md text-[#a8a8a8] hover:bg-white/[0.05] hover:text-[#e4e4e4] focus-visible:outline-2 focus-visible:outline-neutral-400"><MoreHorizontal className="size-3.5" /></button></DropdownMenuTrigger>
                <DropdownMenuContent className="nova-dropdown" align="end"><DropdownMenuItem onSelect={() => setRemoving(project)} className="text-red-300 focus:text-red-200"><Trash2 className="size-4" />Remove project</DropdownMenuItem></DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))
        )}
      </div>

      <AlertDialog open={removing !== null} onOpenChange={(open) => { if (!open && !busy) setRemoving(null) }}>
        <AlertDialogContent className="dark border-white/10 bg-[#19191c] text-[#f2f2f2]">
          <AlertDialogHeader><AlertDialogTitle>Remove {removing?.displayName}?</AlertDialogTitle><AlertDialogDescription>This archives the project in Nova. Your repository and local files are not deleted.</AlertDialogDescription></AlertDialogHeader>
          {error ? <p role="alert" className="text-xs text-red-300">{error}</p> : null}
          <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); if (removing) void removeProject(removing) }} className="bg-red-500 text-white hover:bg-red-600">{busy ? "Removing…" : "Remove project"}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <button
        type="button"
        onClick={() => onNavigate("/settings?section=profile")}
        className="mt-4 flex w-full items-center gap-2 rounded-xl border border-white/[0.08] bg-[#151517] px-4 py-3 text-left text-[12.5px] text-[#c0c0c0] transition hover:bg-white/[0.03] hover:text-[#e4e4e4]"
      >
        <Github className="size-3.5" />
        Don’t see a repository? Manage the GitHub installation
        <ExternalLink className="ml-auto size-3.5 opacity-70" />
      </button>
    </>
  )
}

function GeneralSection({
  prefs,
  onChange,
}: {
  prefs: GeneralPrefs
  onChange: (patch: Partial<GeneralPrefs>) => void
}) {
  return (
    <>
      <h1 className="text-[22px] font-medium tracking-[-0.025em]">General</h1>

      <h2 className="mt-10 text-[13px] font-medium text-[#d0d0d0]">Interface</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
        <Row
          title="Sidebar"
          description="Choose which items appear in the sidebar and their order"
          action={
            <span className="text-[12px] text-[#c0c0c0]">Customize</span>
          }
        />
        <Row
          title="Open links in desktop app"
          description="Open Nova links in the installed desktop app when available"
          action={
            <Toggle
              checked={prefs.openLinksInDesktop}
              onChange={(value) => onChange({ openLinksInDesktop: value })}
            />
          }
        />
      </div>

      <h2 className="mt-10 text-[13px] font-medium text-[#d0d0d0]">Input</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
        <Row
          title="Enter behavior"
          description="What pressing Enter does mid-run; Newline keeps ⌘/Ctrl+Enter and ⌥/Alt+Enter sends"
          action={
            <Select
              label="Enter behavior"
              value={prefs.enterBehavior}
              onChange={(value) => onChange({ enterBehavior: value as GeneralPrefs["enterBehavior"] })}
              options={[
                { value: "interrupt", label: "Interrupt" },
                { value: "queue", label: "Queue" },
                { value: "newline", label: "Newline" },
              ]}
            />
          }
        />
        <Row
          title="⌘/Ctrl+Enter behavior"
          description="What pressing ⌘/Ctrl+Enter does mid-run"
          action={
            <Select
              label="Command Enter behavior"
              value={prefs.cmdEnterBehavior}
              onChange={(value) => onChange({ cmdEnterBehavior: value as GeneralPrefs["cmdEnterBehavior"] })}
              options={[
                { value: "queue", label: "Queue" },
                { value: "interrupt", label: "Interrupt" },
                { value: "steer", label: "Steer" },
              ]}
            />
          }
        />
        <Row
          title="⌥/Alt+Enter behavior"
          description="What pressing ⌥/Alt+Enter does mid-run"
          action={
            <Select
              label="Alt Enter behavior"
              value={prefs.altEnterBehavior}
              onChange={(value) => onChange({ altEnterBehavior: value as GeneralPrefs["altEnterBehavior"] })}
              options={[
                { value: "steer", label: "Steer" },
                { value: "queue", label: "Queue" },
                { value: "interrupt", label: "Interrupt" },
              ]}
            />
          }
        />
      </div>
    </>
  )
}

function ProfileSection({
  user,
  copied,
  onCopy,
}: {
  user: NovaUser
  copied: string | null
  onCopy: (label: string, value: string) => void
}) {
  return (
    <>
      <h1 className="text-[22px] font-medium tracking-[-0.025em]">Profile</h1>
      <div className="mt-8 overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
        <Row
          title="Profile picture"
          description="Shown across your account"
          action={
            user.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.image} alt="" className="size-8 rounded-lg object-cover" />
            ) : (
              <div className="flex size-8 items-center justify-center rounded-lg bg-[#2dd4bf]/15 text-[12px] font-semibold text-[#2dd4bf]">
                {user.name.slice(0, 1).toUpperCase()}
              </div>
            )
          }
        />
        <Row
          title="Name"
          description="Shown to teammates"
          action={
            <span className="rounded-lg border border-white/[0.08] bg-[#151517] px-3 py-1.5 text-[13px] text-[#f2f2f2]">
              {user.name}
            </span>
          }
        />
        <Row
          title="Email"
          description="Signed-in account"
          action={
            <button
              type="button"
              onClick={() => onCopy("email", user.email)}
              className="inline-flex items-center gap-1.5 text-[13px] text-[#d0d0d0] transition hover:text-white"
            >
              {user.email}
              <ExternalLink className="size-3 opacity-60" />
            </button>
          }
        />
        <Row
          title="User ID"
          description="For support and API requests"
          action={
            <button
              type="button"
              onClick={() => onCopy("id", user.id)}
              className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#c0c0c0] transition hover:text-white"
            >
              {user.id}
              <Copy className="size-3 opacity-70" />
              {copied === "id" ? <span className="text-[11px] text-[#2dd4bf]">Copied</span> : null}
            </button>
          }
        />
      </div>

      <h2 className="mt-10 text-[13px] font-medium text-[#d0d0d0]">Danger zone</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
        <Row
          title="Delete account"
          description="Permanently revoke your access to Nova"
          action={
            <span className="text-[13px] text-[#f87171]">Contact support</span>
          }
        />
      </div>
    </>
  )
}

function ActivitySection({
  range,
  onRangeChange,
  loading,
  error,
  data,
  onOpenThread,
}: {
  range: 7 | 30 | 90
  onRangeChange: (range: 7 | 30 | 90) => void
  loading: boolean
  error: string | null
  data: SettingsActivity | null
  onOpenThread: (id: string) => void
}) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-medium tracking-[-0.025em]">Activity</h1>
          <p className="mt-1 text-[13px] text-[#c0c0c0]">What Nova got done in your workspace</p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#151517] p-1">
          {([7, 30, 90] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => onRangeChange(value)}
              className={cn(
                "rounded-md px-2.5 py-1 text-[12px] transition",
                range === value
                  ? "bg-white/[0.08] text-white"
                  : "text-[#c0c0c0] hover:text-white",
              )}
            >
              {value}d
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <p className="mt-6 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3 text-[13px] text-red-300">
          {error}
        </p>
      ) : null}

      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Threads started" loading={loading && !data} value={String(data?.sessions ?? 0)} delta={deltaLabel(data?.sessions ?? 0, data?.sessionsPrevious ?? 0)} />
        <MetricCard label="Runs completed" loading={loading && !data} value={String(data?.completedRuns ?? 0)} delta={deltaLabel(data?.completedRuns ?? 0, data?.completedRunsPrevious ?? 0)} />
        <MetricCard label="Approvals" loading={loading && !data} value={String(data?.approvals ?? 0)} delta={data ? `${data.failedRuns} failed runs` : "—"} />
        <MetricCard label="Agent hours" loading={loading && !data} value={`${data?.agentHours ?? 0}h`} delta={deltaLabel(data?.agentHours ?? 0, data?.agentHoursPrevious ?? 0)} />
      </div>

      <h2 className="mt-10 text-[13px] font-medium text-[#d0d0d0]">Contribution</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517] p-4">
        {loading && !data ? (
          <div className="flex h-28 items-end gap-1" aria-busy="true" aria-label="Loading activity heatmap">
            {Array.from({ length: 52 }, (_, week) => (
              <div key={week} className="flex flex-1 flex-col justify-end gap-1">
                {Array.from({ length: 7 }, (_, day) => <Skeleton key={day} className="h-2.5 flex-1 rounded-[2px]" />)}
              </div>
            ))}
          </div>
        ) : (
          <>
        <Heatmap days={data?.heatmap ?? []} />
        <div className="mt-3 flex items-center justify-between text-[11px] text-[#a8a8a8]">
          <span>
            {(data?.heatmap.reduce((sum, day) => sum + day.count, 0) ?? 0)} touches in the last 52 weeks
          </span>
          <span className="flex items-center gap-1">
            Less
            {[0, 1, 2, 3, 4].map((level) => (
              <span key={level} className={cn("size-2.5 rounded-[2px]", heatColor(level as 0 | 1 | 2 | 3 | 4))} />
            ))}
            More
          </span>
        </div>
          </>
        )}
      </div>

      <h2 className="mt-10 text-[13px] font-medium text-[#d0d0d0]">Recent threads</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517]">
        {loading && !data ? (
          <div aria-busy="true" aria-label="Loading activity">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="border-b border-white/[0.06] px-4 py-3.5 last:border-b-0">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="mt-2 h-2.5 w-2/5" />
              </div>
            ))}
          </div>
        ) : (data?.recent ?? []).length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-[#c0c0c0]">
            No threads yet. Start one from the home composer.
          </p>
        ) : (
          data?.recent.map((thread) => (
            <button
              key={thread.id}
              type="button"
              onClick={() => onOpenThread(thread.id)}
              className="flex w-full items-center gap-3 border-b border-white/[0.06] px-4 py-3.5 text-left last:border-b-0 hover:bg-white/[0.03]"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] text-[#f2f2f2]">{sessionTitle(thread)}</p>
                <p className="mt-0.5 text-[12px] text-[#c0c0c0]">
                  {thread.status} · {thread.runCount} runs · {new Date(thread.updatedAt).toLocaleString()}
                </p>
              </div>
            </button>
          ))
        )}
      </div>
    </>
  )
}


function Heatmap({ days }: { days: SettingsActivity["heatmap"] }) {
  const weeks: SettingsActivity["heatmap"][] = []
  for (let index = 0; index < days.length; index += 7) {
    weeks.push(days.slice(index, index + 7))
  }
  return (
    <div className="flex gap-1 overflow-x-auto pb-1">
      {weeks.map((week, weekIndex) => (
        <div key={weekIndex} className="flex flex-col gap-1">
          {week.map((day) => (
            <span
              key={day.date}
              title={`${day.date}: ${day.count}`}
              className={cn("size-2.5 rounded-[2px]", heatColor(day.level))}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

function heatColor(level: 0 | 1 | 2 | 3 | 4) {
  switch (level) {
    case 1: return "bg-[#0f3f3a]"
    case 2: return "bg-[#176f64]"
    case 3: return "bg-[#1f9b8a]"
    case 4: return "bg-[#2dd4bf]"
    default: return "bg-white/[0.04]"
  }
}

function MetricCard({
  label,
  value,
  delta,
  loading,
}: {
  label: string
  value: string
  delta: string
  loading?: boolean
}) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#151517] px-4 py-3.5">
      <p className="text-[12px] text-[#c0c0c0]">{label}</p>
      {loading ? (
        <div className="mt-2 space-y-1.5"><Skeleton className="h-6 w-16" /><Skeleton className="h-2.5 w-24" /></div>
      ) : (
        <>
          <p className="mt-2 text-[22px] font-medium tracking-tight">{value}</p>
          <p className="mt-1 text-[11px] text-[#a8a8a8]">{delta}</p>
        </>
      )}
    </div>
  )
}

function deltaLabel(current: number, previous: number) {
  const diff = current - previous
  if (diff === 0) return "0 vs last period"
  return `${diff > 0 ? "+" : ""}${diff} vs last period`
}

function Row({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/[0.06] px-4 py-4 last:border-b-0 sm:flex-nowrap">
      <div className="min-w-[160px] flex-1">
        <p className="text-[13px] text-[#f2f2f2]">{title}</p>
        <p className="mt-0.5 text-[12px] leading-5 text-[#c0c0c0]">{description}</p>
      </div>
      <div className="max-w-full shrink-0 break-all">{action}</div>
    </div>
  )
}

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-5 w-9 rounded-full transition",
        checked ? "bg-[#666670]" : "bg-[#333]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 size-4 rounded-full bg-white shadow transition",
          checked ? "left-[18px]" : "left-0.5",
        )}
      />
    </button>
  )
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<{ value: string; label: string }>
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" aria-label={label} className="flex h-9 min-w-32 items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-left text-[12px] text-[#e4e4e4] hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-neutral-400">{options.find((option) => option.value === value)?.label ?? value}<ChevronDown className="size-3.5 text-[#c0c0c0]" /></button></DropdownMenuTrigger>
      <DropdownMenuContent className="nova-dropdown w-40" align="end" sideOffset={6}><DropdownMenuRadioGroup value={value} onValueChange={onChange}>{options.map((option) => <DropdownMenuRadioItem key={option.value} value={option.value}>{option.label}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuContent>
    </DropdownMenu>
  )
}
