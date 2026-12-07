"use client"

import { Command } from "cmdk"
import {
  GitBranch,
  GitPullRequest,
  House,
  Keyboard,
  Link2,
  PanelLeft,
  PanelRight,
  Search,
  Settings2,
  Sparkles,
  SquarePen,
  Zap,
  type LucideIcon,
} from "@/modules/nova-web/nova-icons"

import { comboParts } from "@/modules/nova-web/shortcuts"
import type { AgentSessionSummary } from "@/modules/nova-web/types"

type PaletteCommand = {
  id: string
  label: string
  icon: LucideIcon
  group: "actions" | "go"
  keywords?: string[]
}

const COMMANDS: PaletteCommand[] = [
  { id: "new-thread", label: "New thread", icon: SquarePen, group: "actions", keywords: ["new", "chat", "conversation"] },
  { id: "new-branch-thread", label: "New branch thread", icon: GitBranch, group: "actions", keywords: ["side", "branch"] },
  { id: "toggle-sidebar", label: "Toggle sidebar", icon: PanelLeft, group: "actions" },
  { id: "toggle-workspace", label: "Toggle workspace panel", icon: PanelRight, group: "actions" },
  { id: "automations", label: "Automations", icon: Zap, group: "go", keywords: ["scheduled", "agents"] },
  { id: "pulls", label: "Pull requests", icon: GitPullRequest, group: "go", keywords: ["prs", "reviews"] },
  { id: "connections", label: "Connections", icon: Link2, group: "go", keywords: ["integrations", "apps"] },
  { id: "home", label: "Home", icon: House, group: "go", keywords: ["home", "composer"] },
  { id: "keyboard-shortcuts", label: "Keyboard shortcuts", icon: Keyboard, group: "go" },
  { id: "settings", label: "Settings", icon: Settings2, group: "go" },
  { id: "models", label: "Model providers", icon: Sparkles, group: "go", keywords: ["models", "providers"] },
]

const GROUPS = [
  { id: "actions" as const, heading: "Actions", ids: ["new-thread", "new-branch-thread", "toggle-sidebar", "toggle-workspace"] },
  { id: "go" as const, heading: "Go to", ids: ["home", "automations", "pulls", "connections", "keyboard-shortcuts", "settings", "models"] },
]

function Cap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-[5px] border border-white/[0.09] border-b-2 border-b-white/[0.16] bg-[#26262b] px-1 font-mono text-[11px] text-[#cfcfd4]">
      {children}
    </kbd>
  )
}

export function CommandMenu({
  open,
  onOpenChange,
  threads,
  combos,
  onCommand,
  onOpenThread,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  threads: AgentSessionSummary[]
  combos: Partial<Record<string, string | null>>
  onCommand: (id: string) => void
  onOpenThread: (id: string) => void
}) {
  if (!open) return null
  const byId = new Map(COMMANDS.map((command) => [command.id, command]))
  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[14vh]">
      <button
        type="button"
        aria-label="Close command menu"
        className="absolute inset-0 cursor-default bg-black/50 backdrop-blur-[2px]"
        onClick={() => onOpenChange(false)}
      />
      <Command className="relative w-full max-w-[620px] overflow-hidden rounded-2xl border border-white/[0.09] bg-[#161618] shadow-[0_32px_80px_rgba(0,0,0,0.6)]" loop>
        <div className="flex h-[54px] items-center gap-3 border-b border-white/[0.06] px-4">
          <Search className="size-4 shrink-0 text-[#8f8f96]" />
          <Command.Input
            autoFocus
            placeholder="Type a command or search…"
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-[#ececf0] outline-none placeholder:text-[#6d6d75]"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                onOpenChange(false)
              }
            }}
          />
          <span className="flex gap-1">
            <Cap>⌘</Cap>
            <Cap>K</Cap>
          </span>
        </div>
        <Command.List className="max-h-[420px] overflow-y-auto p-1.5">
          <Command.Empty className="px-3 py-8 text-center text-[13px] text-[#6d6d75]">
            No results found
          </Command.Empty>
          {GROUPS.map((group) => (
            <Command.Group
              key={group.id}
              heading={group.heading}
              className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.07em] [&_[cmdk-group-heading]]:text-[#6d6d75]"
            >
              {group.ids.map((id) => {
                const command = byId.get(id)
                if (!command) return null
                const Icon = command.icon
                const combo = combos[command.id]
                return (
                  <Command.Item
                    key={command.id}
                    value={command.id}
                    keywords={[command.label, ...(command.keywords ?? [])]}
                    onSelect={() => onCommand(command.id)}
                    className="group flex h-10 cursor-default items-center gap-3 rounded-lg px-3 text-[13.5px] text-[#cfcfd4] outline-none data-[selected=true]:bg-white/[0.07] data-[selected=true]:text-[#f2f2f4] [&[data-selected=true]_.cmd-icon]:text-[#e8e8ea]"
                  >
                    <span className="cmd-icon flex size-4 shrink-0 items-center justify-center text-[#8f8f96]">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{command.label}</span>
                    {combo ? (
                      <span className="flex shrink-0 gap-1">
                        {comboParts(combo).map((part) => (
                          <Cap key={part}>{part}</Cap>
                        ))}
                      </span>
                    ) : null}
                  </Command.Item>
                )
              })}
            </Command.Group>
          ))}
          {threads.length > 0 ? (
            <Command.Group
              heading="Threads"
              className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.07em] [&_[cmdk-group-heading]]:text-[#6d6d75]"
            >
              {threads.map((thread) => (
                <Command.Item
                  key={thread.id}
                  value={thread.objective || "Untitled thread"}
                  keywords={["thread", thread.objective || ""]}
                  onSelect={() => onOpenThread(thread.id)}
                  className="group flex h-10 cursor-default items-center gap-3 rounded-lg px-3 text-[13.5px] text-[#cfcfd4] outline-none data-[selected=true]:bg-white/[0.07] data-[selected=true]:text-[#f2f2f4]"
                >
                  <SquarePen className="size-4 shrink-0 text-[#8f8f96] group-data-[selected=true]:text-[#e8e8ea]" />
                  <span className="min-w-0 flex-1 truncate">{thread.objective || "Untitled thread"}</span>
                </Command.Item>
              ))}
            </Command.Group>
          ) : null}
        </Command.List>
        <div className="flex h-[42px] items-center gap-4 border-t border-white/[0.06] px-4 text-[12px] text-[#77777f]">
          <span className="flex items-center gap-1.5">
            <Cap>↑</Cap>
            <Cap>↓</Cap>
            Navigate
          </span>
          <span className="flex items-center gap-1.5">
            <Cap>↵</Cap>
            Select
          </span>
          <span className="flex items-center gap-1.5">
            <Cap>esc</Cap>
            Dismiss
          </span>
          <span className="ml-auto flex items-center gap-1.5 text-[#8f8f96]">
            Nova
            <Cap>⌘</Cap>
            <Cap>K</Cap>
          </span>
        </div>
      </Command>
    </div>
  )
}
