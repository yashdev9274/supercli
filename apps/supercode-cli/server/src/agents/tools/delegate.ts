import { randomUUID } from "node:crypto"
import { z } from "zod"
import type { LanguageModel, ToolSet } from "ai"
import { executeTaskGraph } from "@super/agent-runtime/task-graph"
import { agentService } from "src/agents/service.ts"
import type { GenerateOptions, GenerateResult } from "src/agents/lib/types.ts"
import { writeScratch } from "src/lib/scratch.ts"
import { getCurrentAgent } from "src/agents/lib/approval.ts"
import { defineTool, type ToolExecuteContext } from "../lib/define.ts"

const delegateSchema = z.object({
  task: z
    .string()
    .describe(
      "Self-contained subtask for the subagent. Must include all context " +
        "the subagent needs (file paths, expected output, constraints).",
    ),
  agent: z
    .enum(["explore", "general"])
    .optional()
    .default("explore")
    .describe(
      "Which subagent to spawn. 'explore' is read-only and fastest; " +
        "'general' can write files but uses more tokens.",
    ),
  tools: z
    .array(z.string())
    .optional()
    .describe(
      "Whitelist of tool names the subagent may use. The subagent's own " +
        "permission ruleset still applies (e.g. explore denies write_file " +
        "even if you list it). Default for explore: read-only tools. " +
        "Default for general: all tools.",
    ),
  budget: z
    .number()
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe("Override the subagent's step budget (default: agent.info.steps)."),
})

export type DelegateArgs = z.infer<typeof delegateSchema>

const READ_ONLY_TOOLS = new Set([
  "read_file",
  "search_files",
  "read_instructions",
  "url_fetch",
  "web_search",
  "firecrawl_search",
  "firecrawl_scrape",
  "firecrawl_map",
  "exa_search",
  "keenable_search",
  "specstream_search",
  "exa_fetch",
])

//
// Module-scoped context, set by the chat loop before each turn.
// Keeps the tool signature simple (`execute(args)`) without forcing every
// provider to thread a context object through the AI SDK.
//
interface DelegateRuntime {
  model: LanguageModel | null
  allTools: Record<string, unknown>
  onChunk?: (chunk: string) => void
  onToolCall?: GenerateOptions["onToolCall"]
  onToolResult?: GenerateOptions["onToolResult"]
  onReasoning?: (chunk: string) => void
}

let runtime: DelegateRuntime = {
  model: null,
  allTools: {},
}

export function setDelegateRuntime(rt: Partial<DelegateRuntime>): () => void {
  const prev = runtime
  runtime = { ...runtime, ...rt }
  // Returns a restore function so callers can scope the runtime to a single
  // turn and avoid leaking model/tools/callbacks into the next turn.
  return () => {
    runtime = prev
  }
}

// Namespace SDK IDs per child so concurrent tasks cannot overwrite parent/sibling blocks.
export function delegateActivityCallbacks(rt: Pick<DelegateRuntime, "onToolCall" | "onToolResult">) {
  const prefix = `delegate-${randomUUID()}`
  return {
    onToolCall: (params: Parameters<NonNullable<GenerateOptions["onToolCall"]>>[0]) =>
      rt.onToolCall?.({ ...params, id: params.id ? `${prefix}-${params.id}` : undefined }),
    onToolResult: (params: Parameters<NonNullable<GenerateOptions["onToolResult"]>>[0]) =>
      rt.onToolResult?.({ ...params, id: params.id ? `${prefix}-${params.id}` : undefined }),
  }
}

function filterTools(
  requested: string[] | undefined,
  agentName: string,
  rt: DelegateRuntime,
): ToolSet | undefined {
  const defaults =
    agentName === "general"
      ? undefined // use everything
      : Array.from(READ_ONLY_TOOLS)

  const wanted = new Set(requested ?? defaults ?? Object.keys(rt.allTools))
  const tools: ToolSet = {}
  for (const name of wanted) {
    if (name === "task" || name === "delegate") continue
    if (rt.allTools[name]) {
      tools[name] = rt.allTools[name] as any
    }
  }
  return Object.keys(tools).length > 0 ? tools : undefined
}

function childResultError(result: GenerateResult): string | undefined {
  if (result.error) return result.error
  if (result.finishReason === "tool-calls" || result.finishReason === "tool_calls") {
    return "Subagent exhausted its tool-step budget before completing the task"
  }
  if (result.finishReason === "length") return "Subagent reached its output limit before completing the task"
  if (result.finishReason === "error" || result.finishReason === "cancelled") {
    return `Subagent ended with ${result.finishReason} before completing the task`
  }
  if (!result.text.trim()) return "Subagent returned an empty summary"
  return undefined
}

const _delegateDef = {
  description:
    "Delegate a self-contained subtask to a focused subagent. " +
    "The subagent runs with its own context and tool budget, then returns a concise structured summary. " +
    "Prefer delegating over chaining many tool calls in the parent — keeps the parent's context clean. " +
    "IMPORTANT: Use `agent: 'general'` when the subtask requires writing, editing, or changing files. " +
    "Use `agent: 'explore'` (default) for read-only investigation (searching, reading, summarizing). " +
    "Examples: for refactoring, bug fixing, or feature work use general; for file lookup or summarization use explore. " +
    "The general agent is write-capable (it still asks for permission on destructive operations). " +
    "The explore agent is strictly read-only (it cannot modify files or system state).",
  inputSchema: delegateSchema,
  execute: async (args: DelegateArgs, ctx?: ToolExecuteContext) => {
    const rt = { ...runtime, allTools: { ...runtime.allTools } }
    const parentAgent = ctx?.agentName ?? getCurrentAgent()
    ctx?.signal?.throwIfAborted()
    if (!rt.model) {
      return JSON.stringify({
        success: false,
        error: "delegate: no model available in this session",
      })
    }

    const agent = agentService.get(args.agent)
    if (!agent) {
      return JSON.stringify({
        success: false,
        error: `delegate: agent '${args.agent}' not registered`,
      })
    }

    const tools = filterTools(args.tools, args.agent, rt)

    const generateOpts: GenerateOptions = {
      model: rt.model,
      tools,
      prompt: args.task,
      budget: args.budget ?? agent.info.steps,
      onChunk: rt.onChunk,
      ...delegateActivityCallbacks(rt),
      parentAgent,
      signal: ctx?.signal,
    }

    try {
      const result: GenerateResult = await agent.generate!(generateOpts)
      ctx?.signal?.throwIfAborted()
      const error = childResultError(result)

      // Persist structured artifacts for the parent's follow-up
      const scratchName = `delegate-${args.agent}-${randomUUID()}`
      const scratchPath = await writeScratch(scratchName, {
        task: args.task,
        agent: args.agent,
        result,
      })
      ctx?.signal?.throwIfAborted()

      return JSON.stringify({
        success: !error,
        agent: args.agent,
        summary: result.text,
        scratchPath,
        artifacts: {
          filesRead: result.filesRead ?? [],
          filesChanged: result.filesChanged ?? [],
          tokens: result.tokens,
          finishReason: result.finishReason,
        },
        error,
      })
    } catch (error: any) {
      ctx?.signal?.throwIfAborted()
      if (error?.name === "AbortError") throw error
      return JSON.stringify({
        success: false,
        error: error?.message ?? String(error),
      })
    }
  },
}

const taskItemSchema = z.object({
  task: z.string().describe("Self-contained subtask"),
  agent: z.enum(["explore", "general"]).optional().default("explore"),
  tools: z.array(z.string()).optional(),
  budget: z.number().int().min(1).max(30).optional(),
})

const taskSchema = z.object({
  items: z
    .array(taskItemSchema)
    .min(1)
    .max(8)
    .describe("Up to eight subtasks to run in order, with optional read-only parallelism."),
  parallel: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Set true to run up to three explore items concurrently; general items run exclusively. Default: " +
        "false (sequential, in order).",
    ),
})

export type TaskArgs = z.infer<typeof taskSchema>

const _taskDef = {
  description:
    "Run one or more focused subtasks against subagents. When `parallel: true`, " +
    "up to three explore items run concurrently, general items run exclusively, and you get a combined summary. Use this for " +
    "investigation/research tasks where you'd otherwise have to call `delegate` " +
    "3+ times in a row. Default is sequential (in order) so callers can rely on " +
    "deterministic ordering when they need it.",
  inputSchema: taskSchema,
  execute: async (args: TaskArgs, ctx?: ToolExecuteContext) => {
    const rt = { ...runtime, allTools: { ...runtime.allTools } }
    const parentAgent = ctx?.agentName ?? getCurrentAgent()
    ctx?.signal?.throwIfAborted()
    if (!rt.model) {
      return JSON.stringify({
        success: false,
        error: "task: no model available in this session",
      })
    }

    const items = args.items
    const isParallel = args.parallel && items.length > 1

    const runOne = async (item: z.infer<typeof taskItemSchema>, idx: number, signal: AbortSignal) => {
      signal.throwIfAborted()
      const agent = agentService.get(item.agent)
      if (!agent) {
        return {
          index: idx,
          agent: item.agent,
          success: false,
          error: `task: agent '${item.agent}' not registered`,
        }
      }
      const tools = filterTools(item.tools, item.agent, rt)
      try {
        const result = await agent.generate!({
          model: rt.model!,
          tools,
          prompt: item.task,
          budget: item.budget ?? agent.info.steps,
          onChunk: rt.onChunk,
          ...delegateActivityCallbacks(rt),
          parentAgent,
          signal,
        })
        signal.throwIfAborted()
        const error = childResultError(result)
        return {
          index: idx,
          agent: item.agent,
          success: !error,
          summary: result.text,
          filesRead: result.filesRead ?? [],
          filesChanged: result.filesChanged ?? [],
          tokens: result.tokens,
          error,
        }
      } catch (error: any) {
        signal.throwIfAborted()
        if (error?.name === "AbortError") throw error
        return {
          index: idx,
          agent: item.agent,
          success: false,
          error: error?.message ?? String(error),
        }
      }
    }

    const results = await executeTaskGraph(items.map((item, index) => ({
      readOnly: item.agent === "explore",
      run: (signal: AbortSignal) => runOne(item, index, signal),
    })), isParallel, ctx?.signal)

    const scratchName = `task-${randomUUID()}`
    const scratchPath = await writeScratch(scratchName, {
      parallel: isParallel,
      results,
    })
    ctx?.signal?.throwIfAborted()

    // Compose a summary string the parent can read directly
    const lines = results.map(
      (r) =>
        `[${r.index}] (${r.agent}) ${r.success ? "✓" : "✗"} ${
          r.summary ?? r.error ?? "(no output)"
        }`,
    )

    return JSON.stringify({
      success: results.every((r) => r.success),
      parallel: isParallel,
      summaries: lines.join("\n"),
      scratchPath,
      results,
    })
  },
}

export const delegateTool = defineTool(_delegateDef)
export const taskTool = defineTool(_taskDef)
export default delegateTool
