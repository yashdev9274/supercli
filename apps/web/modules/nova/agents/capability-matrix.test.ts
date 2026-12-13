import { expect, test } from "bun:test"
import { agentCapabilityMatrix } from "./capability-matrix"
const flags = { background: true, skills: true, discovery: true }
test("hosted features respect runtime flags and desktop host limits", () => {
  const cloud = agentCapabilityMatrix({ provider: "supercode" }, flags)
  expect(cloud.find((item) => item.capability === "Background")?.support).toBe("supported")
  const desktop = agentCapabilityMatrix({ provider: "codex", executionHost: { kind: "desktop", deviceId: "mac" } }, flags)
  expect(desktop.find((item) => item.capability === "Background")?.support).toBe("unavailable")
  expect(desktop.find((item) => item.capability === "Computer")?.support).toBe("limited")
  expect(agentCapabilityMatrix({ provider: "supercode" }, { ...flags, skills: false }).find((item) => item.capability === "Pinned skills")?.support).toBe("unavailable")
})
test("unsupported, restricted native and local storage combinations never advertise parity", () => {
  for (const provider of ["chatgpt", "unknown", "unknown-agent", "claude-code-agent", "local"]) {
    const matrix = agentCapabilityMatrix({ provider, capabilities: { memory: "read" } }, flags)
    expect(matrix.every((item) => item.support === "unavailable")).toBe(true)
  }
  expect(agentCapabilityMatrix({ provider: "supercode" }, flags).find((item) => item.capability === "Device-local memory")?.support).toBe("unavailable")
})
