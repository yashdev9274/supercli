/**
 * Deterministic turn guards shared by agent loops.
 *
 * These replace reactive prompt nudges with explicit state machines:
 * each guard observes step outcomes and returns a one-shot notice (or a
 * hard stop) instead of injecting text every round.
 */

const ACTION_CLAIM_RE =
  /\b(wrote|updated|added|created|ran|executed|fixed|refactored|removed|deleted|installed|modified|edited|applied|saved|generated|wired|hooked)\b/i

export const EXPLORATION_TOOLS = new Set([
  "list_files",
  "read_file",
  "search_files",
  "read_instructions",
])

/** Detects "I wrote/updated X" claims made without any tool call. */
export function claimsActionWithoutTools(text: string | undefined | null): boolean {
  return !!text && ACTION_CLAIM_RE.test(text)
}

export function actionClaimNotice(): string {
  return (
    "SYSTEM NOTICE: Your previous response claimed to have made changes " +
    "(e.g., wrote, edited, refactored) but you did not call any tools. " +
    "Do not describe changes — actually execute them by calling the appropriate " +
    "tool (edit_file, write_file, run_command, etc.). Then summarize what you did."
  )
}

/** Tracks consecutive exploration-only rounds and emits a throttled nudge. */
export class ExplorationGuard {
  private rounds = 0
  private lastReminder = 0
  private readonly remindEvery = 2

  observe(toolCalls: ReadonlyArray<{ toolName: string }> | undefined): void {
    if (toolCalls?.length && toolCalls.every((c) => EXPLORATION_TOOLS.has(c.toolName))) {
      this.rounds++
    } else {
      this.rounds = 0
      this.lastReminder = 0
    }
  }

  /** Returns a checkpoint notice when due, otherwise undefined. */
  notice(): string | undefined {
    if (this.rounds < 2 || this.rounds - this.lastReminder < this.remindEvery) {
      return undefined
    }
    this.lastReminder = this.rounds
    return (
      "Execution checkpoint: several consecutive rounds only inspected files. " +
      "Reuse the evidence already collected. If sufficient, implement the requested " +
      "change now, or answer if this is an investigation. Otherwise identify the " +
      "specific missing fact and retrieve it with a targeted search. Batch " +
      "independent file reads in one response; avoid walking directories one at a " +
      "time. Keep tools available for necessary investigation and verification; " +
      "do not claim unfinished work is complete."
    )
  }
}
