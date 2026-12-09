"use client"

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

import { cn } from "@/lib/utils"

export const novaMenuPanelClass =
  "rounded-[10px] border border-white/[0.09] bg-[#17171b] p-1 text-[#f2f2f2] shadow-[0_12px_32px_rgba(0,0,0,0.5),0_2px_8px_rgba(0,0,0,0.4)]"

export const novaMenuRowClass =
  "flex h-8 w-full cursor-default items-center gap-2 rounded-md px-2 text-left text-[13px] text-[#f2f2f2] outline-none select-none hover:bg-white/[0.07] focus-visible:bg-white/[0.07] data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-[#f2f2f2] [&_[data-nova-icon]]:size-3.5"

// Thread actions menu (Paper "Delightful zephyr"): 224px panel built on
// novaMenuPanelClass with compact 32px rows from novaMenuRowClass.
export const novaThreadMenuClass = "w-56"

export function NovaMenuRow({
  icon,
  label,
  onSelect,
  disabled,
  danger,
  trailing,
  selected,
}: {
  icon?: ReactNode
  label: string
  onSelect: () => void
  disabled?: boolean
  danger?: boolean
  trailing?: ReactNode
  selected?: boolean
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      data-disabled={disabled || undefined}
      onClick={onSelect}
      className={cn(novaMenuRowClass, selected && "bg-white/[0.07]", danger && "text-[#f87171] [&_svg]:stroke-[#f87171] hover:bg-[rgba(248,113,113,0.1)] focus-visible:bg-[rgba(248,113,113,0.1)]")}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  )
}

export function NovaMenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-white/[0.08]" />
}

export function NovaMenuCheck() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#2dd4bf"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="ml-auto shrink-0"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

type MenuAnchor = { top: number; right: number; triggerTop: number }

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

/** Open state + viewport-anchored portal for bespoke Nova menus. */
export function useNovaMenu() {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  function show() {
    const rect = rootRef.current?.getBoundingClientRect()
    if (rect) setAnchor({ top: rect.bottom + 6, right: window.innerWidth - rect.right, triggerTop: rect.top })
    setOpen(true)
  }
  function hide() {
    setOpen(false)
  }
  function toggle() {
    if (open) hide()
    else show()
  }

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node
      if (rootRef.current?.contains(target)) return
      if (target instanceof Element && target.closest("[data-nova-menu]")) return
      hide()
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") hide()
    }
    function onScrollOrResize() {
      hide()
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    window.addEventListener("scroll", onScrollOrResize, true)
    window.addEventListener("resize", onScrollOrResize)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("scroll", onScrollOrResize, true)
      window.removeEventListener("resize", onScrollOrResize)
    }
  }, [open])

  return { open, show, hide, toggle, anchor, rootRef }
}

export function NovaMenuPopup({
  anchor,
  className,
  children,
}: {
  anchor: MenuAnchor | null
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [flipped, setFlipped] = useState(false)

  useClientLayoutEffect(() => {
    const el = ref.current
    if (!anchor || !el) {
      setFlipped(false)
      return
    }
    const rect = el.getBoundingClientRect()
    setFlipped(rect.bottom > window.innerHeight - 8 && anchor.triggerTop - 6 > rect.height)
  }, [anchor])

  if (!anchor || typeof document === "undefined") return null
  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-nova-menu=""
      style={
        flipped
          ? { position: "fixed", bottom: window.innerHeight - anchor.triggerTop + 6, right: anchor.right }
          : { position: "fixed", top: anchor.top, right: anchor.right }
      }
      className={cn(novaMenuPanelClass, "z-50", className)}
    >
      {children}
    </div>,
    document.body,
  )
}
