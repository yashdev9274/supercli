import { expect, test } from "bun:test"
import { agentCapabilities, assertWorkspaceCapability, capabilityAllows, restrictedCapabilities } from "./capabilities"
import { toolCapability } from "./tool-capability"
import { agentUpdateSchema } from "./contracts"

test("invalid policies fail closed and omitted nested edits do not inject defaults", () => {
  expect(() => agentCapabilities({ workspace: "admin" })).toThrow()
  expect(agentUpdateSchema.parse({ capabilities: { web: false } }).capabilities).toEqual({ web: false })
  expect(restrictedCapabilities({})).toBe(false)
  expect(restrictedCapabilities({ memory: "none" })).toBe(true)
})
test("research policy allows reads and blocks shell, edits and integrations outside its catalog", () => {
  const policy = agentCapabilities({ workspace: "read", integrations: "read", toolkits: ["linear"], computer: "none", memory: "read", browser: false })
  for (const name of ["read_file", "skill", "nova_memory_list", "nova_history_search"]) expect(capabilityAllows(policy, toolCapability(name))).toBe(true)
  for (const name of ["write_file", "run_command", "code_exec", "nova_memory_save", "computer_run_steps", "nova_github_get_viewer", "nova_browser_inspect"]) expect(capabilityAllows(policy, toolCapability(name))).toBe(false)
  expect(capabilityAllows(policy, toolCapability("LINEAR_GET_WORKSPACE", { toolkit: "linear", requiresApproval: false }))).toBe(true)
  expect(capabilityAllows(policy, toolCapability("LINEAR_UPDATE_ISSUE", { toolkit: "linear", requiresApproval: true }))).toBe(false)
})
test("workspace identity must match an allowed binding", () => {
  const policy = agentCapabilities({ workspaceIds: ["workspace-a"] })
  expect(() => assertWorkspaceCapability(policy, ["workspace-a", "project-a"])).not.toThrow()
  expect(() => assertWorkspaceCapability(policy, ["workspace-b"])).toThrow("outside")
  expect(() => assertWorkspaceCapability(agentCapabilities({ workspace: "none" }), ["workspace-a"])).toThrow()
})
