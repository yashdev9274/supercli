"use client"

import { useState } from "react"

import {
  Archive,
  ChevronRight,
  CircleCheck,
  Folder,
  GitBranch,
  Mail,
  MoreHorizontal,
  Pencil,
  Pin,
  RefreshCcw,
  Sparkles,
  Trash2,
  VolumeX,
} from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import {
  NovaMenuCheck,
  NovaMenuPopup,
  NovaMenuRow,
  NovaMenuSeparator,
  novaThreadMenuClass,
  novaMenuPanelClass,
  novaMenuRowClass,
  useNovaMenu,
} from "@/modules/nova-web/components/nova-menu"
import { toggleThreadFlag, type SidebarPreferences } from "@/modules/nova-web/sidebar-state"

export function ThreadActionsMenu({
  sessionId,
  latestSequence,
  unread,
  busy = false,
  deleteDisabled = false,
  preferences,
  onPreferencesChange,
  onAssignFolder,
  onRename,
  onRegenerateTitle,
  onFork,
  onDelete,
  onRefresh,
  compact = false,
  label = "Thread actions",
}: {
  sessionId: string
  latestSequence: number
  unread: boolean
  busy?: boolean
  deleteDisabled?: boolean
  preferences?: SidebarPreferences
  onPreferencesChange?: (update: (current: SidebarPreferences) => SidebarPreferences) => void
  onAssignFolder: (folderId: string | null) => void
  onRename?: () => void
  onRegenerateTitle?: () => void
  onFork?: () => void
  onDelete?: () => void
  onRefresh: () => void
  /** Sidebar row trigger: small, hover-revealed ⋯ button. */
  compact?: boolean
  label?: string
}) {
  const { open, hide, toggle: toggleMenu, anchor, rootRef } = useNovaMenu()
  const [subOpen, setSubOpen] = useState(false)

  function close() {
    hide()
    setSubOpen(false)
  }

  function select(action: () => void) {
    close()
    action()
  }

  function toggle(flag: "pinned" | "muted" | "settled" | "archived") {
    onPreferencesChange?.((current) => toggleThreadFlag(current, flag, sessionId))
  }

  const pinned = preferences?.pinned.includes(sessionId) ?? false
  const muted = preferences?.muted.includes(sessionId) ?? false
  const settled = preferences?.settled.includes(sessionId) ?? false
  const archived = preferences?.archived.includes(sessionId) ?? false
  const assignedFolderId = preferences?.assignments[sessionId] ?? null
  // anchor.right is the gap between the trigger and the viewport's right edge;
  // when the menu sits on the left half (sidebar), the folder submenu must open rightward.
  const submenuOpensRight = anchor != null && anchor.right > 240

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-state={compact ? (open ? "open" : "closed") : undefined}
        onClick={(event) => {
          if (compact) event.stopPropagation()
          toggleMenu()
          setSubOpen(false)
        }}
        className={cn(
          compact
            ? "mr-1 mt-1.5 shrink-0 rounded p-1 text-[#f2f2f2] opacity-0 transition hover:text-white focus:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100"
            : "flex size-7 items-center justify-center rounded-md text-[#f2f2f2] transition",
          !compact && (open ? "bg-white/[0.06]" : "hover:bg-white/[0.04] hover:text-[#f2f2f2]"),
        )}
      >
        <MoreHorizontal className={compact ? "size-3" : "size-3.5"} />
      </button>

      {open ? (
        <NovaMenuPopup anchor={anchor} className={novaThreadMenuClass}>
          {preferences && onPreferencesChange ? (
            <>
              <NovaMenuRow
                icon={<Pin />}
                label={pinned ? "Unpin" : "Pin"}
                onSelect={() => select(() => toggle("pinned"))}
              />

              <div
                className="relative"
                onMouseEnter={() => setSubOpen(true)}
                onMouseLeave={() => setSubOpen(false)}
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={subOpen}
                  onClick={() => setSubOpen((value) => !value)}
                  className={cn(novaMenuRowClass, subOpen && "bg-white/[0.07]")}
                >
                  <Folder />
                  <span className="min-w-0 flex-1 truncate">Move to</span>
                  <ChevronRight className="size-3 text-[#8f8f96]" />
                </button>

                {subOpen ? (
                  <div role="menu" data-nova-menu="" className={cn(novaMenuPanelClass, "absolute -top-1 z-50 w-56", submenuOpensRight ? "left-[calc(100%-4px)]" : "right-[calc(100%-4px)]")}>
                    <NovaMenuRow
                      icon={<span className="inline-block w-3.5 shrink-0" />}
                      label="No folder"
                      onSelect={() => select(() => onAssignFolder(null))}
                      trailing={!assignedFolderId ? <NovaMenuCheck /> : null}
                    />
                    {preferences.folders.length === 0 ? (
                      <div className="flex h-8 items-center px-2 text-[13px] text-[#8f8f96]">No folders yet</div>
                    ) : null}
                    {preferences.folders.map((folder) => (
                      <NovaMenuRow
                        key={folder.id}
                        icon={<Folder />}
                        label={folder.name}
                        onSelect={() => select(() => onAssignFolder(folder.id))}
                        selected={assignedFolderId === folder.id}
                        trailing={assignedFolderId === folder.id ? <NovaMenuCheck /> : null}
                      />
                    ))}
                  </div>
                ) : null}
              </div>

              <NovaMenuRow
                icon={<Pencil />}
                label="Rename"
                disabled={!onRename || busy}
                onSelect={() => select(() => onRename?.())}
              />
              <NovaMenuRow
                icon={<Sparkles />}
                label="Regenerate title"
                disabled={!onRegenerateTitle || busy}
                onSelect={() => select(() => onRegenerateTitle?.())}
              />
              <NovaMenuRow
                icon={<GitBranch />}
                label="Fork"
                disabled={!onFork || busy}
                onSelect={() => select(() => onFork?.())}
              />

              <NovaMenuSeparator />

              <NovaMenuRow
                icon={<VolumeX />}
                label={muted ? "Unmute" : "Mute"}
                onSelect={() => select(() => toggle("muted"))}
              />
              <NovaMenuRow
                icon={<Mail />}
                label={unread ? "Mark as read" : "Mark as unread"}
                onSelect={() =>
                  select(() =>
                    onPreferencesChange?.((current) => ({
                      ...current,
                      read: { ...current.read, [sessionId]: unread ? latestSequence : 0 },
                    })),
                  )
                }
              />
              <NovaMenuRow
                icon={<CircleCheck />}
                label={settled ? "Mark as unsettled" : "Settled"}
                onSelect={() => select(() => toggle("settled"))}
              />
              <NovaMenuRow
                icon={<Archive />}
                label={archived ? "Unarchive" : "Archive"}
                onSelect={() => select(() => toggle("archived"))}
              />

              <NovaMenuSeparator />

              <NovaMenuRow
                icon={<Trash2 />}
                label="Delete"
                danger
                disabled={!onDelete || busy || deleteDisabled}
                onSelect={() => select(() => onDelete?.())}
              />
            </>
          ) : null}

          <NovaMenuRow icon={<RefreshCcw />} label="Refresh" onSelect={() => select(onRefresh)} />
        </NovaMenuPopup>
      ) : null}
    </div>
  )
}
