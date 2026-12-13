import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"

import { MemoryHealthStatus } from "./agent-memory-health"

test("unconfigured and failed memory writes are visible instead of claiming successful saves", () => {
  const html = renderToStaticMarkup(<MemoryHealthStatus health={{ configured: false, storage: "hosted", indexed: 2, queued: 1, failed: 3 }} />)
  expect(html).toContain("Memory storage is not configured")
  expect(html).toContain("3 failed")
  expect(html).toContain("not confirmed saved")
  expect(html).toContain("hosted memory service")
  expect(html).toContain("Some history indexing jobs need retry")
  expect(html).toContain("curated facts can still be saved")
})
