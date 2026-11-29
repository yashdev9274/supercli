import { expect, test } from "bun:test"
import { findWorkspacePatchProposal, parseWorkspacePatchProposal, type WorkspacePatchChange } from "./workspace-patch"

test("agent proposals accept bounded structured changes and reject unsafe or malformed input", () => {
  const changes: WorkspacePatchChange[] = [{ action: "update", path: "src/a.ts", content: "new content" }, { action: "delete", path: "old.ts" }]
  expect(parseWorkspacePatchProposal(JSON.stringify({ changes }))).toEqual(changes)
  for (const proposal of ["not json", JSON.stringify({ changes: [{ action: "create", path: "../outside", content: "x" }] }), JSON.stringify({ changes, command: "run" }), JSON.stringify({ changes: [{ action: "delete", path: ".git/config" }] }), "x".repeat(64_001)]) {
    expect(() => parseWorkspacePatchProposal(proposal)).toThrow()
  }
})

test("recognizes a complete or single fenced proposal without guessing between blocks", () => {
  const proposal = JSON.stringify({ changes: [{ action: "create", path: "a.txt", content: "hello" }] })
  expect(findWorkspacePatchProposal(proposal)).toBe(proposal)
  expect(findWorkspacePatchProposal(`Suggested changes:\n\`\`\`json\n${proposal}\n\`\`\``)).toBe(proposal)
  expect(findWorkspacePatchProposal(`\`\`json\n${proposal}\n\`\`\`\n\`\`\`json\n${proposal}\n\`\`\``)).toBeNull()
  expect(findWorkspacePatchProposal(`Explanation ${proposal}`)).toBeNull()
  expect(findWorkspacePatchProposal(JSON.stringify({ changes: [{ action: "delete", path: "../secret" }] }))).toBeNull()
})
