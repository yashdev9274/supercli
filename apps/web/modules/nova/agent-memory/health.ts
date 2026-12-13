export type AgentMemoryHealth = {
  configured: boolean
  storage: "hosted"
  queued: number
  indexed: number
  failed: number
  deleting?: number
  workerEnabled?: boolean
}
