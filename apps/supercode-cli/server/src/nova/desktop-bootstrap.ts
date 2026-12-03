import { z } from "zod"

import { startDesktopService } from "./desktop-service"
import { desktopAuth } from "./desktop-auth"
import { desktopComputer } from "./cua/desktop-computer"

/** Read one bounded bootstrap message from the native parent's private stdin pipe. */
async function readBootstrap(): Promise<string> {
  if (process.stdin.isTTY) throw new Error("Desktop service requires a private stdin pipe")
  return await new Promise((resolve, reject) => {
    let pending = Buffer.alloc(0)
    const timeout = setTimeout(() => finish(new Error("Desktop bootstrap timed out")), 10_000)
    const finish = (error?: Error, value?: string) => {
      clearTimeout(timeout)
      process.stdin.off("data", onData)
      process.stdin.off("end", onEnd)
      process.stdin.off("error", onError)
      process.stdin.pause()
      if (error) reject(error)
      else resolve(value ?? "")
    }
    const onData = (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk])
      if (pending.length > 16_384) return finish(new Error("Desktop bootstrap too large"))
      const newline = pending.indexOf(10)
      if (newline !== -1) finish(undefined, pending.subarray(0, newline).toString("utf8"))
    }
    const onEnd = () => finish(new Error("Desktop bootstrap incomplete"))
    const onError = () => finish(new Error("Desktop bootstrap failed"))
    process.stdin.on("data", onData)
    process.stdin.once("end", onEnd)
    process.stdin.once("error", onError)
    process.stdin.resume()
  })
}

export async function runDesktopService(): Promise<void> {
  let secret: string
  try {
    const input = z.object({ secret: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/), credential: z.unknown().optional() }).strict().parse(JSON.parse(await readBootstrap()))
    secret = input.secret
    if (input.credential !== undefined) desktopAuth.restore(input.credential)
  } catch {
    throw new Error("Invalid desktop bootstrap")
  }
  const service = await startDesktopService(secret)
  desktopComputer.start()
  process.stdout.write(`${JSON.stringify({ type: "ready", port: service.port, protocolVersion: service.protocolVersion })}\n`)
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    void service.close().catch(() => { process.exitCode = 1 })
  }
  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)
  // The native parent keeps this private pipe open. EOF prevents orphan services.
  process.stdin.once("end", stop)
  process.stdin.once("error", stop)
  process.stdin.resume()
}
