import { describe, expect, test } from "bun:test"

import {
  provisionBotWorkspace,
  type BotWorkspaceDeps,
  type BotWorkspaceRequest,
} from "./bot-workspace"

const REQUEST: BotWorkspaceRequest = {
  agentSessionId: "session-1",
  repository: "acme/widgets",
  installationId: 42,
  pullNumber: 7,
}

function deps(overrides: Partial<BotWorkspaceDeps> = {}): BotWorkspaceDeps & {
  gitCalls: string[][]
  pullFetches: Array<{ repository: string; number: number }>
  minted: number[]
} {
  const gitCalls: string[][] = []
  const pullFetches: Array<{ repository: string; number: number }> = []
  const minted: number[] = []
  return {
    gitCalls,
    pullFetches,
    minted,
    mintToken: async (installationId) => {
      minted.push(installationId)
      return { token: "ghs_test" }
    },
    fetchPullRequest: async (input) => {
      pullFetches.push({ repository: input.repository, number: input.number })
      return {
        headBranch: "feature/x",
        headSha: "abc123",
        headRepository: "acme/widgets",
      }
    },
    runGit: async (args) => { gitCalls.push(args) },
    pathExists: async () => false,
    makeDir: async () => {},
    baseDir: () => "/nova-workspaces",
    ...overrides,
  }
}

describe("provisionBotWorkspace", () => {
  test("returns null for an invalid repository", async () => {
    const d = deps()
    expect(await provisionBotWorkspace({ ...REQUEST, repository: "not a repo" }, d)).toBeNull()
    expect(d.minted).toHaveLength(0)
  })

  test("clones the PR head repo and checks out the head sha", async () => {
    const d = deps()
    const result = await provisionBotWorkspace(REQUEST, d)
    expect(result).toEqual({
      workdir: "/nova-workspaces/session-1",
      repository: "acme/widgets",
      ref: "abc123",
    })
    expect(d.minted).toEqual([42])
    expect(d.pullFetches).toEqual([{ repository: "acme/widgets", number: 7 }])

    const clone = d.gitCalls.find((args) => args[0] === "clone")
    expect(clone).toContain("https://x-access-token:ghs_test@github.com/acme/widgets.git")
    expect(clone?.at(-1)).toBe("/nova-workspaces/session-1")

    const joined = d.gitCalls.map((args) => args.join(" "))
    expect(joined.some((cmd) => cmd.includes("extraheader") && cmd.includes("bearer ghs_test"))).toBe(true)
    expect(joined.some((cmd) => cmd.includes("fetch") && cmd.includes("feature/x"))).toBe(true)
    expect(joined.some((cmd) => cmd.includes("checkout") && cmd.includes("-B feature/x"))).toBe(true)
    expect(joined.some((cmd) => cmd.includes("checkout") && cmd.includes("abc123"))).toBe(true)
    // Token must not leak into remote.origin.url.
    const setUrl = d.gitCalls.find((args) => args.includes("set-url"))
    expect(setUrl).toContain("https://github.com/acme/widgets.git")
  })

  test("reuses an existing workdir without cloning", async () => {
    const d = deps({ pathExists: async () => true })
    const result = await provisionBotWorkspace({ ...REQUEST, pullNumber: null }, d)
    expect(result?.ref).toBeNull()
    expect(d.gitCalls.some((args) => args[0] === "clone")).toBe(false)
    expect(d.pullFetches).toHaveLength(0)
    expect(d.gitCalls.some((args) => args.includes("set-url"))).toBe(true)
  })

  test("clones the fork head repo for cross-repo PRs", async () => {
    const d = deps({
      fetchPullRequest: async () => ({
        headBranch: "fix",
        headSha: "def456",
        headRepository: "contributor/widgets",
      }),
    })
    const result = await provisionBotWorkspace(REQUEST, d)
    expect(result?.repository).toBe("contributor/widgets")
    const clone = d.gitCalls.find((args) => args[0] === "clone")
    expect(clone?.join(" ")).toContain("contributor/widgets.git")
  })

  test("falls back to the base repo when the PR lookup fails", async () => {
    const d = deps({
      fetchPullRequest: async () => { throw new Error("api down") },
    })
    const result = await provisionBotWorkspace(REQUEST, d)
    expect(result?.ref).toBeNull()
    expect(d.gitCalls.some((args) => args[0] === "clone")).toBe(true)
  })

  test("checkout failure keeps the existing checkout", async () => {
    const d = deps({
      runGit: async (args) => {
        d.gitCalls.push(args)
        if (args.includes("fetch")) throw new Error("unknown revision")
      },
    })
    const result = await provisionBotWorkspace(REQUEST, d)
    expect(result?.workdir).toBe("/nova-workspaces/session-1")
    expect(d.gitCalls.some((args) => args[0] === "checkout")).toBe(false)
  })
})
