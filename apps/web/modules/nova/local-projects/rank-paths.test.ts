import { expect, test } from "bun:test"

import { rankProjectPaths, scoreProjectPath } from "./rank-paths"

const PATHS = [
  "package.json",
  "tsconfig.json",
  "README.md",
  "apps/web/package.json",
  "apps/web/tsconfig.json",
  "apps/web/modules/nova-web/nova-app.tsx",
  "apps/web/modules/nova-web/components/sidebar.tsx",
  "apps/web/modules/nova-web/components/workspace-panel.tsx",
  "apps/web/modules/nova-web/components/thread.tsx",
  "apps/web/modules/nova-web/components/composer.tsx",
  "apps/web/modules/nova/sessions/turn.ts",
  "apps/web/app/layout.tsx",
  "packages/db/prisma/schema.prisma",
  "node_modules/react/index.js",
]

test("right sidebar UI task packs workspace-panel and related sources ahead of configs", () => {
  const objective = "fix the ui of this right sidebar of nova web and make it responsive and adjustable and improve the formatting of files."
  const ranked = rankProjectPaths(PATHS, objective, 8)
  const paths = ranked.map((item) => item.path)

  expect(paths).toContain("apps/web/modules/nova-web/components/workspace-panel.tsx")
  // Should surface nova-web UI sources, not only package.json
  expect(paths.some((path) => path.includes("nova-web") && path.endsWith(".tsx"))).toBe(true)
  expect(paths.filter((path) => path.endsWith("package.json") || path.endsWith("tsconfig.json")).length)
    .toBeLessThanOrEqual(2)

  // Top hit should be a source file for implement intents
  expect(ranked[0]?.kind).toBe("source")
  expect(scoreProjectPath("apps/web/modules/nova-web/components/workspace-panel.tsx", objective))
    .toBeGreaterThan(scoreProjectPath("package.json", objective))
})

test("left sidebar task prefers sidebar.tsx", () => {
  const objective = "polish the left sidebar navigation in nova web"
  const ranked = rankProjectPaths(PATHS, objective, 6)
  expect(ranked.map((item) => item.path)).toContain("apps/web/modules/nova-web/components/sidebar.tsx")
})

test("misspelled dashboard path still packs dashboard sources", () => {
  const paths = ["apps/web/app/dashboard/page.tsx", "apps/web/app/dashboard/settings/page.tsx", ...PATHS]
  const ranked = rankProjectPaths(paths, "fix this issue in apps/web/app/dashbaord", 6)
  expect(ranked.map((item) => item.path)).toContain("apps/web/app/dashboard/page.tsx")
})

test("nested misspelled dashboard path beats more than sixteen dashboard siblings", () => {
  const siblings = Array.from({ length: 20 }, (_, index) => `apps/web/app/dashboard/other-${index}/page.tsx`)
  const target = "apps/web/app/dashboard/settings/page.tsx"
  const ranked = rankProjectPaths([...siblings, target], "fix apps/web/app/dashbaord/settings", 16)
  expect(ranked.map((item) => item.path)).toContain(target)
})

test("unrelated dashboard routes do not outrank the requested feature", () => {
  const dashboards = Array.from({ length: 20 }, (_, index) => `apps/web/app/dashboard/other-${index}/page.tsx`)
  const feature = "apps/web/modules/checkout/route.ts"
  const ranked = rankProjectPaths([...dashboards, feature], "fix checkout", 16)
  expect(ranked.map((item) => item.path)).toContain(feature)
})

test("never selects node_modules paths when better options exist", () => {
  const ranked = rankProjectPaths(PATHS, "fix react import", 6)
  expect(ranked.every((item) => !item.path.includes("node_modules"))).toBe(true)
})

test("PR button requests include the pull views despite many unrelated Nova components", () => {
  const unrelated = Array.from({ length: 60 }, (_, index) => `apps/web/modules/nova-web/components/account-${index}.tsx`)
  const views = ["pulls", "pull-detail"].map((name) => `apps/web/modules/nova-web/components/${name}.tsx`)
  for (const objective of ["lets update this </> and file button and make it functional in nova web pull request", "fix the PR buttons in nova web"]) {
    const selected = rankProjectPaths([...unrelated, ...PATHS, ...views], objective).map((file) => file.path)
    for (const path of views) expect(selected).toContain(path)
  }
})
