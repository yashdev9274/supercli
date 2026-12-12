import { expect, test } from "bun:test"
import { executionHost, hostTurnOptions } from "./host-contract"

test("desktop binding chooses one explicit computer and rejects runtime substitution", () => {
  const host = executionHost({ kind: "desktop", deviceId: "mac-1" })
  expect(hostTurnOptions(host, {}, "supercode")).toEqual({ computerUse: true, computerDeviceId: "mac-1" })
  expect(() => hostTurnOptions(host, { computerDeviceId: "mac-2" }, "supercode")).toThrow("different computer")
  expect(() => hostTurnOptions(host, {}, "codex-agent")).toThrow("cannot substitute")
  expect(() => hostTurnOptions(host, {}, "local")).toThrow("cannot substitute")
})

test("unknown or corrupt host bindings fail closed", () => {
  expect(executionHost(undefined)).toEqual({ kind: "cloud" })
  expect(() => executionHost({ kind: "desktop" })).toThrow()
  expect(() => executionHost({ kind: "unknown" })).toThrow()
})
