"use client"

import { Monitor } from "lucide-react"

export function ComputerUseSection({ userId: _userId }: { userId: string }) {
  return (
    <div className="max-w-[640px] text-foreground">
      <p className="text-xs text-muted-foreground">Browser access</p>
      <h1 className="mt-5 text-[22px] font-medium tracking-tight">Screen and files</h1>
      <div className="mt-7 rounded-xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <Monitor className="mt-0.5 size-5 text-muted-foreground" />
          <div>
            <h2 className="text-sm font-medium">Share what Nova can see</h2>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">In a chat, open the attachment menu and choose “Capture screen”. Your browser will ask you to select a screen, window, or tab. Nova attaches one image to your message for you to review before sending.</p>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">Choose “Files, photos, documents” to attach selected files, or connect a folder for local file references.</p>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">Screen captures are snapshots. Browser access does not let Nova click or type in other Mac apps.</p>
          </div>
        </div>
      </div>
    </div>
  )
}
