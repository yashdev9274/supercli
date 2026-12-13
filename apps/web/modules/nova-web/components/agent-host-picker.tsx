"use client"

import { useEffect, useState } from "react"
import type { ExecutionHost } from "../../nova/agents/host-contract"
import { NovaComputerClient, type ConnectedComputer } from "../computer-client"

export function AgentHostPicker({ userId, value, onChange }: { userId: string; value: ExecutionHost; onChange: (host: ExecutionHost) => void }) {
  const [devices, setDevices] = useState<ConnectedComputer[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    void new NovaComputerClient(userId).status(controller.signal).then((result) => setDevices(result.devices)).catch(() => { if (!controller.signal.aborted) setError("Could not check computers. Connect or repair your computer in Computer use settings.") })
    return () => controller.abort()
  }, [userId])
  return <label className="block text-xs text-neutral-300">Execution host
    <select className="mt-2 h-9 w-full rounded-lg border border-white/[0.08] bg-[#151517] px-3 text-xs" value={value.kind === "cloud" ? "cloud" : value.deviceId} onChange={(event) => onChange(event.target.value === "cloud" ? { kind: "cloud" } : { kind: "desktop", deviceId: event.target.value })}>
      <option value="cloud">Cloud</option>
      {value.kind === "desktop" && !devices.some((device) => device.id === value.deviceId) ? <option value={value.deviceId}>Selected computer · unavailable</option> : null}
      {devices.map((device) => <option key={device.id} value={device.id}>{device.displayName} · {device.online && device.enabled ? "available" : "offline or disabled"}</option>)}
    </select>
    <span className="mt-1 block text-neutral-500">Desktop runs use the selected computer’s enabled controls with hosted reasoning. They never fall back to another computer. Scheduled routines currently require Cloud.</span>
    {error ? <span role="status" className="mt-1 block text-amber-200">{error}</span> : null}
  </label>
}
