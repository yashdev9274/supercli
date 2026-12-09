"use client"

import { useEffect, useRef, useState } from "react"
import { ExternalLink, Loader2, RefreshCw, Terminal } from "@/modules/nova-web/nova-icons"
import { cn } from "@/lib/utils"
import { novaClientPlatform } from "@super/nova/client-platform"
import { getLocalWorkspaceFolderId } from "@/modules/nova-web/local-workspace"
import { Terminal as XTerm } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import "@xterm/xterm/css/xterm.css"

type EmbeddedStatus = "connecting" | "ready" | "error" | "exited"

function EmbeddedTerminal({
  workspaceId,
  folderId,
  projectName,
  onRetry,
  onOpenExternal,
  externalDisabled,
}: {
  workspaceId?: string | null
  folderId?: string | null
  projectName?: string | null
  onRetry: () => void
  onOpenExternal: () => void
  externalDisabled: boolean
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<EmbeddedStatus>("connecting")
  const [detail, setDetail] = useState<string | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
      scrollback: 10000,
      theme: {
        background: "#151517",
        foreground: "#d0d0d0",
        cursor: "#e4e4e7",
        cursorAccent: "#151517",
        selectionBackground: "rgba(255, 255, 255, 0.22)",
      },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(container)
    try { fit.fit() } catch { /* hidden container */ }

    const protocol = window.location.protocol === "https:" ? "wss" : "ws"
    const ws = new WebSocket(`${protocol}://${window.location.host}/desktop/terminal/session`)
    ws.binaryType = "arraybuffer"
    const encoder = new TextEncoder()
    let spawned = false
    let disposed = false

    const sendControl = (value: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value))
    }
    const sendSize = () => {
      if (spawned && term.cols > 0 && term.rows > 0) {
        sendControl({ type: "resize", cols: term.cols, rows: term.rows })
      }
    }

    ws.onopen = () => {
      sendControl({
        type: "spawn",
        cols: term.cols,
        rows: term.rows,
        ...(workspaceId ? { workspaceId } : folderId ? { folderId } : {}),
      })
    }
    ws.onmessage = (event) => {
      if (typeof event.data === "string") {
        let message: { type?: string; message?: string; code?: number | null }
        try { message = JSON.parse(event.data) } catch { return }
        if (message.type === "ready") {
          spawned = true
          setStatus("ready")
          sendSize()
        } else if (message.type === "exit") {
          spawned = false
          setStatus("exited")
          term.write(`\r\n\x1b[90m— shell exited${message.code != null ? ` (code ${message.code})` : ""} —\x1b[0m\r\n`)
        } else if (message.type === "error") {
          setStatus("error")
          setDetail(message.message ?? "Terminal failed")
          term.write(`\r\n\x1b[31m${message.message ?? "Terminal failed"}\x1b[0m\r\n`)
        }
        return
      }
      term.write(new Uint8Array(event.data as ArrayBuffer))
    }
    ws.onclose = () => {
      if (!disposed && spawned) {
        spawned = false
        setStatus("exited")
        term.write("\r\n\x1b[90m— terminal disconnected —\x1b[0m\r\n")
      }
    }
    ws.onerror = () => {
      if (!disposed) {
        setStatus("error")
        setDetail("Could not reach the Nova desktop service")
      }
    }

    const dataSub = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(encoder.encode(data))
    })
    const observer = new ResizeObserver(() => {
      try { fit.fit() } catch { /* ignore */ }
      sendSize()
    })
    observer.observe(container)

    return () => {
      disposed = true
      observer.disconnect()
      dataSub.dispose()
      try { ws.close() } catch { /* ignore */ }
      term.dispose()
    }
  }, [workspaceId, folderId])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3">
        <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-[#8b8b93]">
          <Terminal className="size-3.5 shrink-0" />
          <span className="truncate">{projectName ?? "Terminal"}</span>
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {status === "error" || status === "exited" ? (
            <button
              type="button"
              onClick={onRetry}
              title="Restart terminal"
              className="flex size-6 items-center justify-center rounded-md text-[#8b8b93] transition hover:bg-white/[0.07] hover:text-[#d0d0d0]"
            >
              <RefreshCw className="size-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenExternal}
            disabled={externalDisabled}
            title="Open in external terminal"
            className={cn(
              "flex size-6 items-center justify-center rounded-md transition",
              externalDisabled
                ? "cursor-not-allowed text-[#55555c]"
                : "text-[#8b8b93] hover:bg-white/[0.07] hover:text-[#d0d0d0]",
            )}
          >
            <ExternalLink className="size-3.5" />
          </button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="absolute inset-0 px-2 py-1.5" />
        {status === "connecting" ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Loader2 className="size-4 animate-spin text-[#55555c]" />
          </div>
        ) : null}
        {status === "error" && detail ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
            <span className="rounded-md border border-amber-200/20 bg-[#1c1a12]/90 px-2.5 py-1 text-[11px] text-amber-200/90">
              {detail}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function TerminalPane({
  workspaceId,
  projectName,
  className,
}: {
  workspaceId?: string | null
  projectName?: string | null
  className?: string
}) {
  const platform = novaClientPlatform()
  const [status, setStatus] = useState<"idle" | "opening" | "opened" | "error">("idle")
  const [detail, setDetail] = useState<string | null>(null)
  const [app, setApp] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const supported = Boolean(platform?.openTerminal)
  const folderId = workspaceId ? null : getLocalWorkspaceFolderId()
  const canOpen = supported && Boolean(workspaceId || folderId)
  const embedded = Boolean(platform?.embeddedTerminal) && Boolean(workspaceId || folderId)

  async function open() {
    const openTerminal = platform?.openTerminal
    if (!openTerminal) return
    const input = workspaceId ? { workspaceId } : folderId ? { folderId } : null
    if (!input) return
    setStatus("opening")
    setDetail(null)
    try {
      const result = await openTerminal(input)
      setApp(result.app || null)
      setStatus("opened")
      setDetail(`Opened ${result.app || "terminal"} in the project folder`)
    } catch (cause) {
      setStatus("error")
      setDetail(cause instanceof Error ? cause.message : "Could not open the system terminal")
    }
  }

  if (embedded) {
    return (
      <EmbeddedTerminal
        key={`${workspaceId ?? ""}:${folderId ?? ""}:${attempt}`}
        workspaceId={workspaceId}
        folderId={folderId}
        projectName={projectName}
        onRetry={() => setAttempt((value) => value + 1)}
        onOpenExternal={() => void open()}
        externalDisabled={!canOpen || status === "opening"}
      />
    )
  }

  return (
    <div className={cn("flex h-full flex-col items-center justify-center gap-4 px-6 text-center", className)}>
      <div className="flex size-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03]">
        <Terminal className="size-5 text-[#a1a1aa]" />
      </div>
      <div className="space-y-1">
        <p className="text-[13px] font-medium text-[#d7d7d7]">Terminal</p>
        <p className="max-w-[300px] text-[12px] leading-5 text-[#858585]">
          Opens this project in your computer&apos;s terminal app — Terminal on macOS,
          Windows Terminal or Command Prompt on Windows, and your default terminal on Linux.
        </p>
        {projectName ? <p className="pt-1 text-[11px] text-[#777780]">{projectName}</p> : null}
      </div>
      <button
        type="button"
        onClick={() => void open()}
        disabled={!canOpen || status === "opening"}
        className={cn(
          "flex items-center gap-2 rounded-lg px-3.5 py-2 text-[12.5px] font-medium transition",
          canOpen && status !== "opening"
            ? "bg-white/[0.08] text-[#e8e8ea] hover:bg-white/[0.14]"
            : "cursor-not-allowed bg-white/[0.04] text-[#66666e]",
        )}
      >
        {status === "opening" ? <Loader2 className="size-3.5 animate-spin" /> : <Terminal className="size-3.5" />}
        {status === "opening" ? "Opening…" : status === "opened" ? "Open again" : "Open in Terminal"}
      </button>
      {!supported ? (
        <p className="text-[11px] text-[#777780]">Available in Nova Desktop.</p>
      ) : !canOpen ? (
        <p className="text-[11px] text-[#777780]">Open a local project folder or start a workspace thread first.</p>
      ) : null}
      {detail ? (
        <p className={cn("max-w-[320px] text-[11px] leading-5", status === "error" ? "text-amber-200/90" : "text-[#858585]")}>
          {app && status === "opened" ? `${app} · ` : ""}{detail}
        </p>
      ) : null}
    </div>
  )
}
