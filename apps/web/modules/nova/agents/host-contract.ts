import { z } from "zod"

export const executionHostSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cloud") }).strict(),
  z.object({ kind: z.literal("desktop"), deviceId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
])
export type ExecutionHost = z.infer<typeof executionHostSchema>

export function executionHost(value: unknown): ExecutionHost {
  // Only absent pre-migration fields receive a default. Corrupt persisted
  // bindings must fail closed rather than silently change execution host.
  return executionHostSchema.parse(value === undefined ? { kind: "cloud" } : value)
}

export function hostTurnOptions<T extends { computerUse?: boolean; computerDeviceId?: string; localWorktree?: unknown }>(host: ExecutionHost, input: T, provider?: string) {
  if (host.kind === "cloud") return input
  if (input.localWorktree || provider === "local" || provider?.endsWith("-agent")) throw new Error("This agent is bound to desktop computer use. Choose a hosted chat model; local CLI and provider-session runtimes cannot substitute for that computer.")
  if (input.computerDeviceId && input.computerDeviceId !== host.deviceId) throw new Error("This agent is bound to a different computer. Update its host setting before switching computers.")
  return { ...input, computerUse: true, computerDeviceId: host.deviceId }
}
