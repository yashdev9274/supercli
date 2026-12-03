import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"

import type { ApprovalRequest, TimelineActivity, TimelineEntry } from "../types"
import { ApprovalCard, HarnessQuestionCard, StreamingBubble, TimelineItem } from "./timeline"
import { WorkingProcess } from "./working-process"

const question: TimelineActivity = {
  kind: "activity", id: "question", sessionId: "session", runId: "run", sequence: 1,
  type: "harness_interaction", title: "Question", body: null, status: "pending", createdAt: "2026-12-02T10:00:00Z",
  data: { invocationId: "invocation", kind: "question", payload: { toolName: "question", args: { questions: [{ question: "What should we build?" }] } }, expiresAt: "2026-12-02T11:00:00Z" },
}

test("free-text questions offer an answer field and require an answer before submitting", () => {
  const html = renderToStaticMarkup(<HarnessQuestionCard activity={question} deciding={false} onSubmit={() => {}} />)
  expect(html).toContain('aria-label="Your answer: What should we build?"')
  expect(html).toMatch(/disabled=""[^>]*>Done/)
  expect(html).toContain(">Skip</button>")
})

test("approval decisions stay disabled while saving and do not offer unsupported persistent grants", () => {
  const approval: ApprovalRequest = {
    contractVersion: "1", id: "approval", sessionId: "session", runId: "run", toolInvocationId: null,
    capability: "github.comment", normalizedArgsHash: "hash", status: "pending",
    mutation: { tool: "github.comment", target: { repository: "nova/web", issueNumber: 1 }, text: "Update the app" },
    expiresAt: "2026-12-02T11:00:00Z", decidedAt: null, createdAt: "2026-12-02T10:00:00Z",
  }
  const html = renderToStaticMarkup(<ApprovalCard approval={approval} deciding onDecision={() => {}} />)
  expect(html).toContain('data-slot="approval-card"')
  expect(html.match(/disabled=""/g)).toHaveLength(2)
  expect(html).not.toContain("Always allow")
  expect(html).toContain("Saving decision")
})

test("assistant messages render real links, code controls, and only supported actions", () => {
  const entry = { kind: "message", id: "message", role: "assistant", content: 'See [Docs](https://example.com/docs).\n\n```ts\nconst unsafe = "<script>"\n```', createdAt: "2026-12-02T10:00:00Z" } as TimelineEntry
  const html = renderToStaticMarkup(<TimelineItem entry={entry} />)
  expect(html).toContain('data-slot="sources"')
  expect(html).toContain("Copy response")
  expect(html).toContain("Wrap")
  expect(html).toContain("&lt;script&gt;")
  expect(html).not.toContain("Regenerate response")
  expect(html).not.toContain("Mark response helpful")
})

test("code examples do not become source links and errors have no inert retry button", () => {
  const entry = { kind: "message", id: "message", role: "assistant", content: '```md\n[Example](https://example.com)\n```', createdAt: "2026-12-02T10:00:00Z" } as TimelineEntry
  expect(renderToStaticMarkup(<TimelineItem entry={entry} />)).not.toContain('data-slot="sources"')
  const html = renderToStaticMarkup(<TimelineItem entry={{ ...question, type: "error", title: "Run failed", body: "Try a new message" }} />)
  expect(html).toContain('role="alert"')
  expect(html).not.toContain("Retry")
})

test("working activity uses persisted duration and exposes an accessible live disclosure", () => {
  const html = renderToStaticMarkup(<WorkingProcess steps={[{ id: "read", kind: "read", label: "Read app.ts", status: "done", startedAt: 1000 }]} workingSince={1000} workingUntil={5000} streaming={false} />)
  expect(html).toContain('data-slot="run-activity"')
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain("4s")
  expect(html).not.toContain('data-slot="thinking-indicator"')
})

test("completed progress updates remain readable without a streaming cursor", () => {
  const html = renderToStaticMarkup(<StreamingBubble text="I’ll check the repository." complete />)
  expect(html).toContain("Nova progress update")
  expect(html).toContain("I’ll check the repository.")
  expect(html).not.toContain("animate-pulse")
})
