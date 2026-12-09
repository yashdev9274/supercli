"use client"

import { useEffect, useRef } from "react"
import { Command } from "cmdk"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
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
  type NovaIcon,
} from "@/modules/nova-web/nova-icons"

import { comboParts } from "@/modules/nova-web/shortcuts"
import { sessionTitle, type AgentSessionSummary } from "@/modules/nova-web/types"

type PaletteCommand = {
  id: string
  label: string
  icon: NovaIcon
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
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const openRef = useRef(open)

  useEffect(() => {
    openRef.current = open
  }, [open])

  useEffect(() => {
    function onFocusIn(event: FocusEvent) {
      const target = event.target
      if (target === document.body) {
        if (!openRef.current) restoreFocusRef.current = document.body
        return
      }
      if (target instanceof HTMLElement && !target.closest("[data-command-menu]")) {
        restoreFocusRef.current = target
      }
    }
    document.addEventListener("focusin", onFocusIn)
    return () => document.removeEventListener("focusin", onFocusIn)
  }, [])

  useEffect(() => {
    if (open) return
    const target = restoreFocusRef.current
    restoreFocusRef.current = null
    if (target?.isConnected) target.focus()
  }, [open])

  const byId = new Map(COMMANDS.map((command) => [command.id, command]))
  const commandMenuCombo = combos["command-menu"]
  const commandMenuParts = commandMenuCombo ? comboParts(commandMenuCombo) : []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTitle className="sr-only">Command menu</DialogTitle>
      <DialogDescription className="sr-only">Search commands, actions and threads</DialogDescription>
      <DialogContent
        showCloseButton={false}
        data-command-menu
        overlayClassName="z-[80] backdrop-blur-[2px]"
        className="top-[14vh] left-1/2 z-[80] flex w-[calc(100%-2rem)] max-w-[620px] translate-x-[-50%] translate-y-0 flex-col gap-0 overflow-hidden rounded-2xl border border-white/[0.09] bg-[#161618] p-0 shadow-[0_32px_80px_rgba(0,0,0,0.6)] outline-none sm:max-w-[620px]"
      >
        <Command className="flex w-full flex-col" loop>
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
            {commandMenuParts.length > 0 ? (
              <span className="flex gap-1">
                {commandMenuParts.map((part) => (
                  <Cap key={part}>{part}</Cap>
                ))}
              </span>
            ) : null}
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
                    value={thread.id}
                    keywords={["thread", sessionTitle(thread) || "Untitled thread"]}
                    onSelect={() => onOpenThread(thread.id)}
                    className="group flex h-10 cursor-default items-center gap-3 rounded-lg px-3 text-[13.5px] text-[#cfcfd4] outline-none data-[selected=true]:bg-white/[0.07] data-[selected=true]:text-[#f2f2f4]"
                  >
                    <SquarePen className="size-4 shrink-0 text-[#8f8f96] group-data-[selected=true]:text-[#e8e8ea]" />
                    <span className="min-w-0 flex-1 truncate">{sessionTitle(thread) || "Untitled thread"}</span>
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
            {commandMenuParts.length > 0 ? (
              <span className="ml-auto flex items-center gap-1.5 text-[#8f8f96]">
                Nova
                {commandMenuParts.map((part) => (
                  <Cap key={part}>{part}</Cap>
                ))}
              </span>
            ) : (
              <span className="ml-auto text-[#8f8f96]">Nova</span>
            )}
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
