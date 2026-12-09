"use client"

import { ArtifactCard } from "@/components/assistant-ui/elements/artifact-card"

import { useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Database,
  Diff,
  File as FileIcon,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  LayoutDashboard,
  Laptop,
  ListTodo,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Terminal,
  X,
} from "@/modules/nova-web/nova-icons"

import { cn } from "@/lib/utils"
import { BrowserPane } from "@/modules/nova-web/components/browser-pane"
import type { LocalProjectDto } from "@/modules/nova-web/api"
import { languageFromPath, type WorkingStep } from "@/modules/nova-web/working-steps"
import {
  getLocalWorkspace,
  readLocalWorkspaceFile,
} from "@/modules/nova-web/local-workspace"
import type { LocalAttachment } from "@/modules/nova/attachments/contracts"
import type { SessionDetail, TimelineEntry } from "@/modules/nova-web/types"
import { sessionUiLabel } from "@/modules/nova-web/types"
import { collectSubagents, type WorkspaceSubagent } from "@/modules/nova-web/subagents"
import { SubagentDetail, SubagentOverview } from "./subagent-panel"
import { AppearanceSection } from "./settings-appearance"
import { TerminalPane } from "@/modules/nova-web/components/terminal-pane"

type PanelTab =
  | { id: "overview"; kind: "overview"; title: string }
  | { id: "files"; kind: "files"; title: string }
  | { id: "diffs"; kind: "diffs"; title: string }
  | { id: "setup"; kind: "setup"; title: string }
  | { id: "browser"; kind: "browser"; title: string }
  | { id: "terminal"; kind: "terminal"; title: string }
  | { id: string; kind: "appearance"; title: string }
  | { id: string; kind: "file"; title: string; path: string }
  | { id: string; kind: "subagent"; title: string; runId: string; childId: string }

type OverviewTodo = {
  id: string
  content: string
  status: "pending" | "in_progress" | "completed"
}

type OverviewTask = {
  id: string
  title: string
  status: "working" | "done" | "failed" | "idle"
  detail?: string
}

function langTone(lang: string) {
  const l = lang.toLowerCase()
  if (l === "tsx" || l === "jsx") return "bg-[#f472b6]/15 text-[#f9a8d4]"
  if (l === "ts" || l === "js") return "bg-[#2dd4bf]/15 text-[#5eead4]"
  if (l === "css") return "bg-sky-400/15 text-sky-300"
  if (l === "json") return "bg-amber-400/15 text-amber-200"
  if (l === "prisma") return "bg-violet-400/15 text-violet-200"
  if (l === "md") return "bg-white/[0.06] text-[#b0b0b0]"
  return "bg-white/[0.06] text-[#b0b0b0]"
}

function FileBadge({ path }: { path: string }) {
  const lang = languageFromPath(path)
  const name = path.split("/").pop() || path
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span className={cn("shrink-0 rounded px-1 py-px font-mono text-[10px] font-medium leading-4", langTone(lang))}>
        {lang}
      </span>
      <span className="truncate">{name}</span>
    </span>
  )
}

const FILE_ICON_COLORS = {
  ts: "#4b8bbe",
  js: "#e8d44d",
  json: "#cbcb41",
  css: "#a074c4",
  html: "#e37933",
  md: "#519aba",
  image: "#e06c75",
  data: "#c586c0",
  config: "#d19a66",
  shell: "#98c379",
  python: "#4b8bbe",
  go: "#22d3ee",
  rust: "#e08e45",
  ruby: "#f47067",
  java: "#e8a33d",
  cpp: "#f47067",
  csharp: "#9b4f96",
  php: "#8b9bb4",
  swift: "#f0883e",
  kotlin: "#a97bff",
  dart: "#4fd1c5",
  lua: "#7aa2f7",
  elixir: "#b48ead",
  haskell: "#a074c4",
  scala: "#c22d40",
  generic: "#98c379",
  file: "#8b949e",
} as const

function fileGlyph(path: string): { icon: typeof FileText; color: string } {
  const base = path.split("/").pop() ?? path
  const ext = base.includes(".") ? base.split(".").pop()!.toLowerCase() : ""
  const color = (key: keyof typeof FILE_ICON_COLORS) => FILE_ICON_COLORS[key]
  if (["ts", "tsx", "mts", "cts"].includes(ext)) return { icon: FileCode2, color: color("ts") }
  if (["js", "jsx", "mjs", "cjs"].includes(ext)) return { icon: FileCode2, color: color("js") }
  if (ext === "json" || ext === "jsonc") return { icon: FileJson, color: color("json") }
  if (["css", "scss", "sass", "less"].includes(ext)) return { icon: FileCode2, color: color("css") }
  if (["html", "htm", "vue", "svelte", "astro"].includes(ext)) return { icon: FileCode2, color: color("html") }
  if (["md", "mdx", "rst"].includes(ext)) return { icon: FileText, color: color("md") }
  if (ext === "txt") return { icon: FileText, color: color("file") }
  if (["sql", "prisma", "graphql", "gql"].includes(ext)) return { icon: Database, color: color("data") }
  if (["yml", "yaml", "toml", "ini", "env", "xml", "lock", "cfg", "conf"].includes(ext)) {
    return { icon: Settings2, color: color("config") }
  }
  if (["sh", "bash", "zsh", "fish"].includes(ext)) return { icon: Terminal, color: color("shell") }
  if (["png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "bmp", "svg"].includes(ext)) {
    return { icon: FileImage, color: color("image") }
  }
  if (ext === "py") return { icon: FileCode2, color: color("python") }
  if (ext === "go") return { icon: FileCode2, color: color("go") }
  if (ext === "rs") return { icon: FileCode2, color: color("rust") }
  if (ext === "rb") return { icon: FileCode2, color: color("ruby") }
  if (["java", "kt", "kts"].includes(ext)) return { icon: FileCode2, color: ext === "java" ? color("java") : color("kotlin") }
  if (["c", "h"].includes(ext)) return { icon: FileCode2, color: color("cpp") }
  if (["cpp", "hpp", "cc", "cxx"].includes(ext)) return { icon: FileCode2, color: color("cpp") }
  if (ext === "cs") return { icon: FileCode2, color: color("csharp") }
  if (ext === "php") return { icon: FileCode2, color: color("php") }
  if (ext === "swift") return { icon: FileCode2, color: color("swift") }
  if (ext === "dart") return { icon: FileCode2, color: color("dart") }
  if (ext === "lua") return { icon: FileCode2, color: color("lua") }
  if (["ex", "exs"].includes(ext)) return { icon: FileCode2, color: color("elixir") }
  if (ext === "hs") return { icon: FileCode2, color: color("haskell") }
  if (ext === "scala") return { icon: FileCode2, color: color("scala") }
  if (["cjs", "mjs"].includes(ext)) return { icon: FileCode2, color: color("js") }
  if (["vue", "svelte"].includes(ext)) return { icon: FileCode2, color: color("html") }
  if (SOURCE_CODE_EXTENSIONS.has(ext)) return { icon: FileCode2, color: color("generic") }
  return { icon: FileText, color: color("file") }
}

const SOURCE_CODE_EXTENSIONS = new Set([
  "r", "jl", "m", "mm", "pl", "pm", "tcl", "awk", "sed", "vim",
  "ps1", "bat", "cmd", "asm", "s", "fs", "fsx", "clj", "cljs", "edn",
  "erl", "hrl", "pro", "sol", "vy", "cairo", "move", "cairo",
  "zig", "nim", "cr", "d", "pas", "pp", "adb", "ads", "v", "sv", "vhd",
  "groovy", "gradle", "coffee", "litcoffee", "elm", "purs", "idr", "lagda",
  "agda", "lean", "vhdl", "tex", "sty", "cls", "bib", "rst", "adoc",
  "asciidoc", "org", "typ", "nix", "dhall", "cue", "jsonnet", "hcl",
  "tf", "tfvars", "proto", "thrift", "capnp", "avsc", "csv", "tsv",
  "graphqls", "gql", "wasm", "wat", "wgsl", "glsl", "metal", "hlsl",
  "cu", "cuh", "mli", "ml", "mll", "mly", "fsi", "fs", "fsx", "vb",
  "bas", "frm", "cls", "vbs", "wsf", "ps1", "psm1", "psd1", "rake",
  "gemspec", "podspec", "cmake", "make", "mk", "just", "task",
])

function FileGlyph({ path, className }: { path: string; className?: string }) {
  const { icon: Icon, color } = fileGlyph(path)
  return <Icon className={cn("size-3.5 shrink-0", className)} color={color} />
}

const MAX_EDITABLE_CHARS = 2 * 1024 * 1024

const BINARY_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "bmp", "tiff", "heic",
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
  "zip", "gz", "tgz", "bz2", "xz", "tar", "rar", "7z",
  "mp3", "mp4", "mov", "avi", "mkv", "wav", "ogg", "flac", "m4a",
  "ttf", "otf", "woff", "woff2", "eot",
  "exe", "dll", "so", "dylib", "bin", "dat", "db", "sqlite", "sqlite3",
  "wasm", "class", "jar", "pyc", "o", "a", "iso", "dmg", "apk", "keystore",
])

function isEditableTextPath(path: string): boolean {
  const base = path.split("/").pop() ?? path
  if (!base.includes(".")) return true
  return !BINARY_EXTENSIONS.has(base.split(".").pop()!.toLowerCase())
}

type FileEditState = {
  draft: string
  saved: string
  saving: boolean
  error: string | null
  savedAt: number | null
}

function fileEditDirty(edit: FileEditState | undefined): boolean {
  return Boolean(edit && edit.draft !== edit.saved)
}

function buildTodos(steps: WorkingStep[], streaming: boolean): OverviewTodo[] {
  if (steps.length === 0 && streaming) {
    return [{ id: "start", content: "Start turn", status: "in_progress" }]
  }
  return steps.map((step, index) => {
    let content = step.label
    if (step.kind === "write" && step.meta?.path) content = `Update ${step.meta.path}`
    if (step.kind === "read" && step.meta?.path) content = `Read ${step.meta.path}`
    if (step.kind === "explore") content = step.label
    if (step.kind === "thinking") content = step.status === "active" ? "Think through the approach" : "Finish reasoning"
    return {
      id: step.id || `todo-${index}`,
      content,
      status: step.status === "active" ? "in_progress" : "completed",
    }
  })
}

function buildTasks(
  steps: WorkingStep[],
  timeline: TimelineEntry[],
  streaming: boolean,
): OverviewTask[] {
  const fromSteps: OverviewTask[] = steps
    .filter((step) => step.kind === "explore" || step.kind === "tool" || step.kind === "write" || step.kind === "read")
    .map((step) => ({
      id: `step-${step.id}`,
      title: step.kind === "write"
        ? `Edit ${step.meta?.path?.split("/").pop() || "file"}`
        : step.kind === "read"
          ? `Read ${step.meta?.path?.split("/").pop() || "file"}`
          : step.label,
      status: step.status === "active" ? "working" : "done",
      detail: step.meta?.path,
    }))

  const fromTimeline: OverviewTask[] = timeline
    .flatMap((entry) => {
      if (entry.kind !== "activity") return []
      if (entry.type !== "action" && entry.type !== "result" && entry.type !== "plan") return []
      return [{
        id: `act-${entry.id}`,
        title: entry.title || entry.type,
        status: (entry.status === "failed"
          ? "failed"
          : entry.status === "working"
            ? "working"
            : "done") as OverviewTask["status"],
        detail: entry.body ?? undefined,
      }]
    })
    .slice(-8)

  const merged = [...fromTimeline, ...fromSteps]
  if (streaming && merged.every((task) => task.status !== "working")) {
    merged.push({
      id: "live-turn",
      title: "Nova turn",
      status: "working",
      detail: "In progress",
    })
  }
  return merged.slice(-12)
}

function collectTouchedPaths(
  steps: WorkingStep[],
  localFiles: LocalAttachment[],
  localProject: LocalProjectDto | null | undefined,
  fileProposals: Array<{ path: string }> = [],
): string[] {
  const paths: string[] = []
  const push = (path?: string | null) => {
    if (!path) return
    if (!paths.includes(path)) paths.push(path)
  }
  for (const step of steps) {
    push(step.meta?.path)
    for (const child of step.children ?? []) push(child.path)
  }
  for (const file of localFiles) push(file.name)
  for (const proposal of fileProposals) push(proposal.path)
  // Prefer project-relative paths that look like source files recently attached
  if (localProject?.paths) {
    for (const name of localFiles.map((f) => f.name)) {
      const match = localProject.paths.find((p) => p === name || p.endsWith(`/${name}`) || p.split("/").pop() === name)
      if (match) push(match)
    }
  }
  return paths.slice(0, 24)
}

type TreeNode = {
  name: string
  path: string
  kind: "dir" | "file"
  children?: TreeNode[]
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = []
  for (const path of paths) {
    const parts = path.split("/").filter(Boolean)
    let level = root
    let acc = ""
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!
      acc = acc ? `${acc}/${part}` : part
      const isFile = i === parts.length - 1
      let node = level.find((item) => item.name === part && item.kind === (isFile ? "file" : "dir"))
      if (!node) {
        node = { name: part, path: acc, kind: isFile ? "file" : "dir", children: isFile ? undefined : [] }
        level.push(node)
      }
      if (!isFile) level = node.children!
    }
  }
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const node of nodes) if (node.children) sortNodes(node.children)
  }
  sortNodes(root)
  return root
}

function TreeView({
  nodes,
  depth = 0,
  onOpen,
  activePath,
}: {
  nodes: TreeNode[]
  depth?: number
  onOpen: (path: string) => void
  activePath?: string | null
}) {
  return (
    <ul className={cn(depth === 0 ? "space-y-0.5" : "ml-3 space-y-0.5 border-l border-white/[0.08] pl-2")}>
      {nodes.map((node) => (
        <TreeRow key={node.path} node={node} depth={depth} onOpen={onOpen} activePath={activePath} />
      ))}
    </ul>
  )
}

function TreeRow({
  node,
  depth,
  onOpen,
  activePath,
}: {
  node: TreeNode
  depth: number
  onOpen: (path: string) => void
  activePath?: string | null
}) {
  const [open, setOpen] = useState(depth < 1)
  if (node.kind === "dir") {
    return (
      <li>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] text-[#a8a8a8] transition hover:bg-white/[0.04] hover:text-[#ededf0]"
        >
          {open ? <ChevronDown className="size-3 opacity-70" /> : <ChevronRight className="size-3 opacity-70" />}
          {open
            ? <FolderOpen className="size-3.5" style={{ color: "#8ab4ff" }} />
            : <Folder className="size-3.5" style={{ color: "#8ab4ff" }} />}
          <span className="truncate">{node.name}</span>
        </button>
        {open && node.children?.length ? (
          <TreeView nodes={node.children} depth={depth + 1} onOpen={onOpen} activePath={activePath} />
        ) : null}
      </li>
    )
  }
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(node.path)}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] transition",
          activePath === node.path
            ? "bg-white/[0.06] text-[#ededf0]"
            : "text-[#9a9a9a] hover:bg-white/[0.04] hover:text-[#e0e0e0]",
        )}
      >
        <span className="w-3" />
        <FileGlyph path={node.path} />
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
      </button>
    </li>
  )
}

function OverviewPane({
  session,
  todos,
  tasks,
  touchedPaths,
  localProject,
  streaming,
  onOpenPath,
  onOpenPanel,
  proposalCount,
  subagents,
  onOpenSubagent,
}: {
  subagents: WorkspaceSubagent[]
  onOpenSubagent: (child: WorkspaceSubagent) => void
  onOpenPanel: (kind: "files" | "diffs" | "browser") => void
  proposalCount: number
  session: SessionDetail
  todos: OverviewTodo[]
  tasks: OverviewTask[]
  touchedPaths: string[]
  localProject?: LocalProjectDto | null
  streaming: boolean
  onOpenPath: (path: string) => void
}) {
  const done = todos.filter((t) => t.status === "completed").length
  const total = todos.length
  const [todosOpen, setTodosOpen] = useState(true)
  const [tasksOpen, setTasksOpen] = useState(true)

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-5 pb-8 pt-7">
      <SubagentOverview onOpen={onOpenSubagent}>{subagents}</SubagentOverview>
      <div className="flex flex-col items-center px-5 py-8 text-center">
        <div className="relative mb-5 flex h-16 w-20 -rotate-6 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.025] shadow-[8px_8px_0_0_#ffffff04]">
          <FolderOpen strokeWidth={1} className="size-8 text-[#92929b]" />
          <span className="absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-full border border-[#292929] bg-[#151517]">
            {streaming ? <Loader2 className="size-3 animate-spin text-emerald-300" /> : <Check className="size-3 text-[#a1a1aa]" />}
          </span>
        </div>
        <h2 className="text-[13px] font-medium text-[#d7d7d7]">{streaming ? "Your workspace is in motion" : "Everything in one place"}</h2>
        <p className="mt-2 max-w-64 text-xs leading-5 text-[#858585]">Files, changes, and your shared browser stay here as you work with Nova.</p>
        <span className="mt-3 text-[10px] uppercase tracking-widest text-[#92929b]">{streaming ? "Working" : sessionUiLabel(session.activeRunId ? "working" : session.status)}</span>
      </div>
      <div className="space-y-2">
        {([
          { kind: "diffs", icon: Diff, title: "Diffs", detail: proposalCount ? `${proposalCount} proposed file${proposalCount === 1 ? "" : "s"}` : "No changes yet" },
          { kind: "files", icon: FolderOpen, title: "Files", detail: localProject ? `${localProject.displayName} · ${localProject.fileCount} files` : "Link a project to explore files" },
          { kind: "browser", icon: Globe, title: "Browser", detail: "A shared browser for you and Nova" },
        ] as const).map(({ kind, icon: Icon, title, detail }) => (
          <button key={kind} type="button" onClick={() => onOpenPanel(kind)} className="group flex w-full items-center gap-3 rounded-lg border border-white/[0.08] bg-white/[0.015] px-3.5 py-3 text-left transition hover:border-white/[0.14] hover:bg-white/[0.035] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/40">
            <Icon className="size-4 shrink-0 text-[#a1a1aa]" strokeWidth={1.5} />
            <span className="min-w-0 flex-1"><span className="block text-xs font-medium text-[#d0d0d0]">{title}</span><span className="mt-1 block truncate text-[11px] text-[#858585]">{detail}</span></span>
            <ChevronRight className="size-3.5 text-[#666] group-hover:text-[#bbb]" />
          </button>
        ))}
      </div>

      <section>
        <button
          type="button"
          onClick={() => setTodosOpen((v) => !v)}
          className="flex w-full items-center gap-1.5 text-left text-[12.5px] font-medium text-[#c8c8c8]"
        >
          {todosOpen ? <ChevronDown className="size-3.5 opacity-70" /> : <ChevronRight className="size-3.5 opacity-70" />}
          <ListTodo className="size-3.5 text-[#a1a1aa]" />
          Todos
          <span className="ml-auto text-[11px] font-normal text-[#85858e]">
            {total > 0 ? `${done}/${total}` : "—"}
          </span>
        </button>
        {todosOpen ? (
          <ul className="mt-2 space-y-1">
            {todos.length === 0 ? (
              <li className="px-1 py-2 text-[12px] text-[#777780]">No todos yet for this turn.</li>
            ) : (
              todos.map((todo) => (
                <li
                  key={todo.id}
                  className="flex items-start gap-2 rounded-md px-1 py-1 text-[12.5px] leading-5 text-[#a8a8a8]"
                >
                  {todo.status === "completed" ? (
                    <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-400/90" />
                  ) : todo.status === "in_progress" ? (
                    <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-[#2dd4bf]" />
                  ) : (
                    <Circle className="mt-0.5 size-3.5 shrink-0 text-[#66666e]" />
                  )}
                  <span className={cn(todo.status === "completed" && "text-[#92929b] line-through decoration-[#3d3d3d]")}>
                    {todo.content}
                  </span>
                </li>
              ))
            )}
          </ul>
        ) : null}
      </section>

      <section>
        <button
          type="button"
          onClick={() => setTasksOpen((v) => !v)}
          className="flex w-full items-center gap-1.5 text-left text-[12.5px] font-medium text-[#c8c8c8]"
        >
          {tasksOpen ? <ChevronDown className="size-3.5 opacity-70" /> : <ChevronRight className="size-3.5 opacity-70" />}
          Tasks
          <span className="ml-auto text-[11px] font-normal text-[#85858e]">{tasks.length || "—"}</span>
        </button>
        {tasksOpen ? (
          <ul className="mt-2 space-y-1">
            {tasks.length === 0 ? (
              <li className="px-1 py-2 text-[12px] text-[#777780]">No tasks yet.</li>
            ) : (
              tasks.map((task) => (
                <li key={task.id} className="rounded-md px-1.5 py-1.5 hover:bg-white/[0.03]">
                  <div className="flex items-center gap-2 text-[12.5px] text-[#c8c8c8]">
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        task.status === "working" && "bg-emerald-400",
                        task.status === "done" && "bg-[#3d3d3d]",
                        task.status === "failed" && "bg-red-400",
                        task.status === "idle" && "bg-[#202023]",
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate">{task.title}</span>
                    <span className="text-[10px] uppercase tracking-[0.06em] text-[#777780]">{task.status}</span>
                  </div>
                  {task.detail ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (task.detail && (task.detail.includes("/") || task.detail.includes("."))) {
                          onOpenPath(task.detail)
                        }
                      }}
                      className="mt-0.5 block max-w-full truncate pl-3.5 text-left font-mono text-[11px] text-[#85858e] hover:text-[#2dd4bf]"
                    >
                      {task.detail}
                    </button>
                  ) : null}
                </li>
              ))
            )}
          </ul>
        ) : null}
      </section>

      <section>
        <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium text-[#c8c8c8]">
          <FileIcon className="size-3.5 text-[#a1a1aa]" />
          Files in play
        </p>
        {touchedPaths.length === 0 ? (
          <p className="px-1 text-[12px] text-[#777780]">No files touched this turn yet.</p>
        ) : (
          <ul className="space-y-0.5">
            {touchedPaths.map((path) => (
              <li key={path}>
                <button
                  type="button"
                  onClick={() => onOpenPath(path)}
                  className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-[12.5px] text-[#a8a8a8] transition hover:bg-white/[0.04] hover:text-[#ededf0]"
                >
                  <FileBadge path={path} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function FilesPane({
  localProject,
  onOpenPath,
  activePath,
}: {
  localProject?: LocalProjectDto | null
  onOpenPath: (path: string) => void
  activePath?: string | null
}) {
  const [query, setQuery] = useState("")
  const allPaths = useMemo(() => {
    const merged = new Set<string>()
    for (const path of localProject?.paths ?? []) merged.add(path)
    for (const entry of getLocalWorkspace()?.entries ?? []) merged.add(entry.path)
    return [...merged]
  }, [localProject])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allPaths
    return allPaths.filter((path) => path.toLowerCase().includes(q))
  }, [allPaths, query])
  const tree = useMemo(() => buildTree(filtered.slice(0, 4000)), [filtered])
  const hiddenCount = Math.max(0, filtered.length - 4000)
  const title = localProject?.displayName || getLocalWorkspace()?.displayName || "Explorer"
  const fileCount = allPaths.length

  if (fileCount === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <FolderOpen className="size-8 text-[#66666e]" />
        <p className="text-[13px] text-[#a1a1aa]">No local project linked</p>
        <p className="text-[12px] leading-5 text-[#777780]">
          Open a folder from @ Files to browse and open project files here.
        </p>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-white/[0.08] px-3 pb-2.5 pt-3">
        <div className="flex items-center gap-2 px-0.5">
          <p className="min-w-0 flex-1 truncate text-[12px] font-medium text-[#c8c8c8]">{title}</p>
          <span className="shrink-0 text-[10.5px] tabular-nums text-[#777780]">
            {fileCount.toLocaleString()} file{fileCount === 1 ? "" : "s"}
            {localProject?.truncated ? " · partial" : ""}
          </span>
        </div>
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-[#66666e]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search files."
            className="w-full rounded-md border border-white/[0.08] bg-[#0e0e10] py-1.5 pl-8 pr-2.5 text-[12.5px] text-[#ededf0] outline-none placeholder:text-[#777780] focus:border-white/30"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {tree.length === 0 ? (
          <p className="px-2 py-6 text-center text-[12px] text-[#777780]">No files match.</p>
        ) : (
          <>
            <TreeView nodes={tree} onOpen={onOpenPath} activePath={activePath} />
            {hiddenCount > 0 ? (
              <p className="px-2 py-3 text-center text-[11px] text-[#66666e]">
                Showing first 4,000 of {filtered.length.toLocaleString()} matches — refine your search to narrow the list.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

function FileViewerPane({
  path,
  content,
  loading,
  error,
  edit,
  writable,
  onDraftChange,
  onSave,
  onRevert,
}: {
  path: string
  content: string | null
  loading: boolean
  error: string | null
  edit?: FileEditState
  writable: boolean
  onDraftChange: (value: string) => void
  onSave: () => void
  onRevert: () => void
}) {
  const gutterRef = useRef<HTMLPreElement>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const editable =
    writable &&
    !loading &&
    !error &&
    content != null &&
    content.length <= MAX_EDITABLE_CHARS &&
    isEditableTextPath(path)
  const draft = edit?.draft ?? content ?? ""
  const dirty = fileEditDirty(edit)
  const lineCount = useMemo(() => (draft ? draft.split("\n").length : 1), [draft])
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"),
    [lineCount],
  )

  function syncGutter() {
    const editor = editorRef.current
    const gutter = gutterRef.current
    if (editor && gutter) gutter.scrollTop = editor.scrollTop
  }

  function insertTab() {
    const editor = editorRef.current
    if (!editor) return
    const start = editor.selectionStart
    const end = editor.selectionEnd
    const next = `${draft.slice(0, start)}  ${draft.slice(end)}`
    onDraftChange(next)
    requestAnimationFrame(() => {
      editor.focus()
      editor.selectionStart = editor.selectionEnd = start + 2
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-white/[0.08] px-3 py-2">
        <FileGlyph path={path} className="size-3.5" />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#85858e]">{path}</span>
        {editable ? (
          <div className="flex shrink-0 items-center gap-2">
            {edit?.saving ? (
              <span className="flex items-center gap-1 text-[10.5px] text-[#85858e]">
                <Loader2 className="size-3 animate-spin" /> Saving…
              </span>
            ) : dirty ? (
              <>
                <span className="flex items-center gap-1.5 text-[10.5px] text-amber-300/90">
                  <span className="size-1.5 rounded-full bg-amber-300" /> Unsaved changes
                </span>
                <button
                  type="button"
                  onClick={onRevert}
                  title="Revert changes"
                  className="flex size-6 items-center justify-center rounded-md text-[#85858e] transition hover:bg-white/[0.06] hover:text-[#d0d0d0]"
                >
                  <RotateCcw className="size-3" />
                </button>
                <button
                  type="button"
                  onClick={onSave}
                  className="flex items-center gap-1 rounded-md bg-white/[0.08] px-2 py-1 text-[10.5px] font-medium text-[#e8e8ea] transition hover:bg-white/[0.14]"
                >
                  <Save className="size-3" /> Save
                </button>
              </>
            ) : (
              <span className="flex items-center gap-1 text-[10.5px] text-[#66666e]">
                <Check className="size-3" /> Saved
              </span>
            )}
          </div>
        ) : content != null && !loading && !error ? (
          <span className="shrink-0 text-[10.5px] text-[#66666e]">Read-only</span>
        ) : null}
      </div>
      {edit?.error ? (
        <p className="border-b border-white/[0.08] bg-amber-400/[0.06] px-3 py-1.5 text-[11px] text-amber-200/90">{edit.error}</p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <p className="flex items-center gap-2 px-4 py-6 text-[12.5px] text-[#92929b]">
            <Loader2 className="size-3.5 animate-spin" /> Reading…
          </p>
        ) : error ? (
          <p className="px-4 py-6 text-[12.5px] leading-5 text-amber-200/90">{error}</p>
        ) : content == null ? (
          <p className="px-4 py-6 text-[12.5px] text-[#777780]">No content</p>
        ) : editable ? (
          <div className="flex h-full min-h-0 bg-[#1a1a1d]">
            <div className="w-12 shrink-0 overflow-hidden border-r border-white/[0.06] bg-[#161618]">
              <pre
                ref={gutterRef}
                className="py-3 pl-3 pr-2 text-right font-mono text-[11.5px] leading-5 text-[#6e7681] select-none"
              >
                {lineNumbers}
              </pre>
            </div>
            <textarea
              ref={editorRef}
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              onScroll={syncGutter}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault()
                  onSave()
                } else if (event.key === "Tab") {
                  event.preventDefault()
                  insertTab()
                }
              }}
              spellCheck={false}
              wrap="off"
              aria-label={`Edit ${path}`}
              className="min-h-0 min-w-0 flex-1 resize-none overflow-auto whitespace-pre bg-transparent p-3 font-mono text-[11.5px] leading-5 text-[#d4d4d4] caret-[#7dd3fc] outline-none selection:bg-[#264f78]"
            />
          </div>
        ) : (
          <pre className="h-full overflow-auto whitespace-pre bg-[#1a1a1d] p-3 font-mono text-[11.5px] leading-5 text-[#d4d4d4]">
            {content.split("\n").map((line, index) => (
              <div key={index} className="flex gap-3">
                <span className="w-8 shrink-0 select-none text-right text-[#6e7681]">{index + 1}</span>
                <span className="min-w-0 flex-1">{line || " "}</span>
              </div>
            ))}
          </pre>
        )}
      </div>
    </div>
  )
}

function PlaceholderPane({
  title,
  body,
}: {
  title: string
  body: string
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="text-[13px] font-medium text-[#a0a0a0]">{title}</p>
      <p className="max-w-[240px] text-[12px] leading-5 text-[#777780]">{body}</p>
    </div>
  )
}

export function HomeWorkspacePanel({
  localProject,
  localFiles = [],
  readWorkspaceFile,
  browserSessionId,
  className,
  expanded = false,
  onToggleExpanded,
  onClose,
}: {
  localProject?: LocalProjectDto | null
  localFiles?: LocalAttachment[]
  readWorkspaceFile?: (path: string) => Promise<string>
  browserSessionId?: string | null
  className?: string
  expanded?: boolean
  onToggleExpanded?: () => void
  onClose?: () => void
}) {
  const [tabs, setTabs] = useState<PanelTab[]>([
    { id: "files", kind: "files", title: "Files" },
  ])
  const [activeId, setActiveId] = useState("files")
  const [menuOpen, setMenuOpen] = useState(false)
  const [fileBodies, setFileBodies] = useState<Record<string, { content: string | null; loading: boolean; error: string | null }>>({})
  const [lastFilePath, setLastFilePath] = useState<string | null>(null)

  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0] ?? null

  function ensureTab(tab: PanelTab, activate = true) {
    setTabs((current) => (current.some((item) => item.id === tab.id) ? current : [...current, tab]))
    if (activate) setActiveId(tab.id)
    setMenuOpen(false)
  }

  function openFileTab(path: string, activate = true) {
    const id = `file:${path}`
    setLastFilePath(path)
    ensureTab({ id, kind: "file", title: path.split("/").pop() || path, path }, activate)
    void loadFileBody(path)
  }

  async function loadFileBody(path: string) {
    setFileBodies((current) => ({
      ...current,
      [path]: { content: current[path]?.content ?? null, loading: true, error: null },
    }))

    if (readWorkspaceFile) {
      try {
        const content = await readWorkspaceFile(path)
        setFileBodies((current) => ({ ...current, [path]: { content, loading: false, error: null } }))
      } catch (cause) {
        setFileBodies((current) => ({ ...current, [path]: { content: null, loading: false, error: cause instanceof Error ? cause.message : "File unavailable" } }))
      }
      return
    }

    const attached = localFiles.find((file) => file.name === path || file.name.endsWith(`/${path}`) || path.endsWith(file.name))
    if (attached?.text) {
      setFileBodies((current) => ({
        ...current,
        [path]: { content: attached.text!, loading: false, error: null },
      }))
      return
    }

    if (getLocalWorkspace()) {
      const read = await readLocalWorkspaceFile(path)
      if (read.ok) {
        setFileBodies((current) => ({
          ...current,
          [path]: {
            content: read.attachment.text ?? (read.attachment.dataBase64 ? `[binary ${read.attachment.mediaType}]` : ""),
            loading: false,
            error: null,
          },
        }))
        return
      }
      setFileBodies((current) => ({
        ...current,
        [path]: { content: null, loading: false, error: read.error },
      }))
      return
    }

    setFileBodies((current) => ({
      ...current,
      [path]: { content: null, loading: false, error: "Open a local project folder to view this file." },
    }))
  }

  function closeTab(id: string) {
    setTabs((current) => {
      const next = current.filter((tab) => tab.id !== id)
      return next
    })
    setActiveId((current) => (current === id ? tabs.find((tab) => tab.id !== id)?.id ?? "" : current))
  }

  const menuItems: Array<{ id: "files" | "setup" | "browser" | "appearance" | "terminal"; label: string; icon: typeof Terminal; description: string }> = [
    { id: "files", label: "Files", icon: FolderOpen, description: "Browse the local project" },
    { id: "setup", label: "Setup", icon: Settings2, description: "Project and harness settings" },
    { id: "browser", label: "Browser", icon: Globe, description: "Shared browser preview" },
    { id: "appearance", label: "Appearance", icon: Palette, description: "Chat theme and background" },
    { id: "terminal", label: "Terminal", icon: Terminal, description: "Open in your system terminal" },
  ]

  return (
    <aside aria-label="Workspace panel" className={cn("flex h-full min-h-0 w-full min-w-0 flex-col bg-[#151517] text-[#d0d0d0] [&_button]:focus-visible:outline [&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-white/40", className)}>
      {/* Tab strip */}
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-white/[0.08] px-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeId
            return (
              <div
                key={tab.id}
                className={cn(
                  "group flex max-w-[140px] shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] transition",
                  active ? "bg-white/[0.07] text-[#ededf0]" : "text-[#92929b] hover:bg-white/[0.04] hover:text-[#c8c8c8]",
                )}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(tab.id)}
                  className="flex min-w-0 items-center gap-1.5"
                  title={tab.kind === "file" ? tab.path : tab.title}
                  aria-pressed={active}
                >
                  {tab.kind === "files" ? <FolderOpen className="size-3 shrink-0" /> : null}
                  {tab.kind === "file" ? (
                    <span className={cn("rounded px-0.5 font-mono text-[9px]", langTone(languageFromPath(tab.path)))}>
                      {languageFromPath(tab.path)}
                    </span>
                  ) : null}
                  {tab.kind === "browser" ? <Globe className="size-3 shrink-0" /> : null}
                  {tab.kind === "setup" ? <Settings2 className="size-3 shrink-0" /> : null}
                  {tab.kind === "appearance" ? <Palette className="size-3 shrink-0" /> : null}
                  {tab.kind === "terminal" ? <Terminal className="size-3 shrink-0" /> : null}
                  <span className="truncate">{tab.title}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={() => closeTab(tab.id)}
                  className="rounded p-0.5 opacity-60 transition hover:bg-white/[0.08] group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </div>
            )
          })}
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="Add panel"
            onClick={() => setMenuOpen((open) => !open)}
            className={cn(
              "flex size-7 items-center justify-center rounded-md text-[#92929b] transition hover:bg-white/[0.05] hover:text-[#ededf0]",
              menuOpen && "bg-white/[0.06] text-[#ededf0]",
            )}
          >
            <Plus className="size-3.5" />
          </button>
          {menuOpen ? (
            <>
              <button type="button" className="fixed inset-0 z-20 cursor-default" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-[calc(100%+4px)] z-30 min-w-[220px] overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517] p-1 shadow-2xl">
                {menuItems.map((item) => {
                  const Icon = item.icon
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.id === "files") ensureTab({ id: "files", kind: "files", title: "Files" })
                        else if (item.id === "setup") ensureTab({ id: "setup", kind: "setup", title: "Setup" })
                        else if (item.id === "appearance") ensureTab({ id: "appearance", kind: "appearance", title: "Appearance" })
                        else if (item.id === "terminal") ensureTab({ id: "terminal", kind: "terminal", title: "Terminal" })
                        else ensureTab({ id: "browser", kind: "browser", title: "Browser" })
                      }}
                      className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/[0.05]"
                    >
                      <Icon className="mt-0.5 size-3.5 shrink-0 text-[#a1a1aa]" />
                      <span className="min-w-0">
                        <span className="block text-[12.5px] text-[#e0e0e0]">{item.label}</span>
                        <span className="block text-[11px] text-[#92929b]">{item.description}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          ) : null}
        </div>
        <button type="button" aria-label={expanded ? "Restore workspace size" : "Expand workspace"} onClick={onToggleExpanded} className="hidden size-7 shrink-0 items-center justify-center rounded-md text-[#92929b] hover:bg-white/[0.05] hover:text-white lg:flex">
          {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </button>
        <button type="button" aria-label="Close workspace" onClick={onClose} className="flex size-7 shrink-0 items-center justify-center rounded-md text-[#92929b] hover:bg-white/[0.05] hover:text-white">
          <PanelRightClose className="size-3.5" />
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab?.kind === "files" ? (
          <FilesPane
            localProject={localProject}
            activePath={lastFilePath}
            onOpenPath={(path) => openFileTab(path)}
          />
        ) : null}
        {activeTab?.kind === "file" ? (
          <FileViewerPane
            path={activeTab.path}
            content={fileBodies[activeTab.path]?.content ?? null}
            loading={Boolean(fileBodies[activeTab.path]?.loading)}
            error={fileBodies[activeTab.path]?.error ?? null}
            writable={false}
            onDraftChange={() => {}}
            onSave={() => {}}
            onRevert={() => {}}
          />
        ) : null}
        {activeTab?.kind === "setup" ? (
          <PlaceholderPane
            title="Setup"
            body="Project and harness settings will live here."
          />
        ) : null}
        {activeTab?.kind === "browser" ? (
          browserSessionId ? (
            <BrowserPane key={browserSessionId} sessionId={browserSessionId} />
          ) : (
            <PlaceholderPane
              title="Browser"
              body="The shared browser runs inside a thread. Open a thread to browse with Nova."
            />
          )
        ) : null}
        {activeTab?.kind === "appearance" ? (
          <div className="h-full overflow-y-auto p-4">
            <AppearanceSection />
          </div>
        ) : null}
        {activeTab?.kind === "terminal" ? (
          <TerminalPane projectName={localProject?.displayName ?? localProject?.rootName ?? null} />
        ) : null}
        {!activeTab ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6">
            <p className="mb-3 text-[12px] text-[#777780]">Open a panel</p>
            <div className="flex w-full max-w-[220px] flex-col gap-1">
              {menuItems.map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === "files") ensureTab({ id: "files", kind: "files", title: "Files" })
                      else if (item.id === "setup") ensureTab({ id: "setup", kind: "setup", title: "Setup" })
                      else if (item.id === "appearance") ensureTab({ id: "appearance", kind: "appearance", title: "Appearance" })
                      else if (item.id === "terminal") ensureTab({ id: "terminal", kind: "terminal", title: "Terminal" })
                      else ensureTab({ id: "browser", kind: "browser", title: "Browser" })
                    }}
                    className="flex items-center gap-2.5 rounded-lg border border-white/[0.08] px-3 py-2.5 text-left transition hover:bg-white/[0.05]"
                  >
                    <Icon className="size-4 shrink-0 text-[#a1a1aa]" />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] text-[#e0e0e0]">{item.label}</span>
                      <span className="block text-[11px] text-[#92929b]">{item.description}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  )
}

export function WorkspacePanel({
  session,
  timeline,
  workingSteps,
  streaming,
  localProject,
  terminalWorkspaceId,
  readWorkspaceFile,
  writeWorkspaceFile,
  localFiles = [],
  fileProposals = [],
  className,
  expanded = false,
  onToggleExpanded,
  onClose,
}: {
  expanded?: boolean
  onToggleExpanded?: () => void
  onClose?: () => void
  session: SessionDetail
  timeline: TimelineEntry[]
  workingSteps: WorkingStep[]
  streaming: boolean
  localProject?: LocalProjectDto | null
  terminalWorkspaceId?: string | null
  readWorkspaceFile?: (path: string) => Promise<string>
  writeWorkspaceFile?: (path: string, content: string) => Promise<void>
  localFiles?: LocalAttachment[]
  fileProposals?: Array<{ path: string; content: string; language?: string }>
  className?: string
}) {
  const [tabs, setTabs] = useState<PanelTab[]>([
    { id: "overview", kind: "overview", title: "Overview" },
  ])
  const [activeId, setActiveId] = useState("overview")
  const [menuOpen, setMenuOpen] = useState(false)
  const [fileBodies, setFileBodies] = useState<Record<string, { content: string | null; loading: boolean; error: string | null }>>({})
  const [fileEdits, setFileEdits] = useState<Record<string, FileEditState>>({})
  const [lastFilePath, setLastFilePath] = useState<string | null>(null)

  const todos = useMemo(() => buildTodos(workingSteps, streaming), [workingSteps, streaming])
  const tasks = useMemo(() => buildTasks(workingSteps, timeline, streaming), [workingSteps, timeline, streaming])
  const subagents = useMemo(() => collectSubagents(timeline, session.runs), [timeline, session.runs])
  const touchedPaths = useMemo(
    () => collectTouchedPaths(workingSteps, localFiles, localProject, fileProposals),
    [workingSteps, localFiles, localProject, fileProposals],
  )

  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0]!

  // Auto-open files Nova is actively writing/reading.
  useEffect(() => {
    const hot = workingSteps
      .filter((step) => step.status === "active" && step.meta?.path && (step.kind === "write" || step.kind === "read"))
      .map((step) => step.meta!.path!)
    for (const path of hot.slice(0, 3)) {
      openFileTab(path, false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workingSteps])

  function ensureTab(tab: PanelTab, activate = true) {
    setTabs((current) => (current.some((item) => item.id === tab.id) ? current : [...current, tab]))
    if (activate) setActiveId(tab.id)
    setMenuOpen(false)
  }

  function openFileTab(path: string, activate = true) {
    const id = `file:${path}`
    setLastFilePath(path)
    ensureTab({ id, kind: "file", title: path.split("/").pop() || path, path }, activate)
    void loadFileBody(path)
  }

  async function loadFileBody(path: string) {
    setFileBodies((current) => ({
      ...current,
      [path]: { content: current[path]?.content ?? null, loading: true, error: null },
    }))

    // 1) Agent proposals win — show what Nova wants to write even without a folder handle.
    const proposal = fileProposals.find(
      (file) => file.path === path || file.path.endsWith(`/${path}`) || path.endsWith(file.path),
    )
    if (proposal?.content) {
      setFileBodies((current) => ({
        ...current,
        [path]: { content: proposal.content, loading: false, error: null },
      }))
      return
    }

    if (readWorkspaceFile) {
      try {
        const content = await readWorkspaceFile(path)
        setFileBodies(current => ({ ...current, [path]: { content, loading: false, error: null } }))
      } catch (cause) {
        setFileBodies(current => ({ ...current, [path]: { content: null, loading: false, error: cause instanceof Error ? cause.message : "Worktree file unavailable" } }))
      }
      return
    }

    // 2) Prefer attached local file content already in memory.
    const attached = localFiles.find((file) => file.name === path || file.name.endsWith(`/${path}`) || path.endsWith(file.name))
    if (attached?.text) {
      setFileBodies((current) => ({
        ...current,
        [path]: { content: attached.text!, loading: false, error: null },
      }))
      return
    }
    if (attached?.dataBase64 && attached.kind === "image") {
      setFileBodies((current) => ({
        ...current,
        [path]: { content: `[image ${attached.mediaType} · ${attached.size} bytes]`, loading: false, error: null },
      }))
      return
    }

    // 3) Local workspace handle
    if (getLocalWorkspace()) {
      const read = await readLocalWorkspaceFile(path)
      if (read.ok) {
        setFileBodies((current) => ({
          ...current,
          [path]: {
            content: read.attachment.text ?? (read.attachment.dataBase64 ? `[binary ${read.attachment.mediaType}]` : ""),
            loading: false,
            error: null,
          },
        }))
        return
      }
      // Fall through with a softer error if we still have no body.
      setFileBodies((current) => ({
        ...current,
        [path]: {
          content: null,
          loading: false,
          error: `${read.error} If Nova proposed this file, open the Changes tab or re-run Agent mode with the folder linked.`,
        },
      }))
      return
    }

    setFileBodies((current) => ({
      ...current,
      [path]: {
        content: null,
        loading: false,
        error: "Re-open the local project folder to view this file, or attach it from @ Files.",
      },
    }))
  }

  // Keep file tabs in sync when new proposals arrive.
  useEffect(() => {
    for (const proposal of fileProposals.slice(0, 8)) {
      openFileTab(proposal.path, false)
      setFileBodies((current) => ({
        ...current,
        [proposal.path]: { content: proposal.content, loading: false, error: null },
      }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileProposals])

  // Seed editor drafts from loaded file bodies; refresh clean drafts when the
  // underlying content changes (new proposal, external write) but never clobber
  // in-progress edits.
  useEffect(() => {
    setFileEdits((current) => {
      let changed = false
      const next = { ...current }
      for (const [path, body] of Object.entries(fileBodies)) {
        if (body.loading || body.content == null) continue
        const existing = next[path]
        if (!existing) {
          next[path] = { draft: body.content, saved: body.content, saving: false, error: null, savedAt: null }
          changed = true
        } else if (!fileEditDirty(existing) && existing.saved !== body.content) {
          next[path] = { ...existing, draft: body.content, saved: body.content, error: null }
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [fileBodies])

  function updateFileDraft(path: string, draft: string) {
    setFileEdits((current) => {
      const existing = current[path]
      if (existing) {
        return { ...current, [path]: { ...existing, draft, error: null } }
      }
      const base = fileBodies[path]?.content ?? draft
      return {
        ...current,
        [path]: { draft, saved: base, saving: false, error: null, savedAt: null },
      }
    })
  }

  function revertFile(path: string) {
    setFileEdits((current) => {
      const existing = current[path]
      if (!existing) return current
      return { ...current, [path]: { ...existing, draft: existing.saved, error: null } }
    })
  }

  async function saveFile(path: string) {
    const edit = fileEdits[path]
    if (!edit || !writeWorkspaceFile || edit.saving || edit.draft === edit.saved) return
    const draft = edit.draft
    setFileEdits((current) => ({
      ...current,
      [path]: { ...current[path]!, saving: true, error: null },
    }))
    try {
      await writeWorkspaceFile(path, draft)
      setFileEdits((current) => ({
        ...current,
        [path]: { ...current[path]!, saved: draft, saving: false, savedAt: Date.now(), error: null },
      }))
      setFileBodies((current) => ({
        ...current,
        [path]: { content: draft, loading: false, error: null },
      }))
    } catch (cause) {
      setFileEdits((current) => ({
        ...current,
        [path]: {
          ...current[path]!,
          saving: false,
          error: cause instanceof Error ? cause.message : "Could not save file",
        },
      }))
    }
  }

  // Cmd/Ctrl+S saves the active file tab even when focus isn't in the editor.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return
      const tab = tabs.find((item) => item.id === activeId)
      if (!tab || tab.kind !== "file" || !writeWorkspaceFile) return
      if (!fileEditDirty(fileEdits[tab.path])) return
      event.preventDefault()
      void saveFile(tab.path)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, activeId, fileEdits, writeWorkspaceFile])

  function closeTab(id: string) {
    if (id === "overview") return
    setTabs((current) => {
      const next = current.filter((tab) => tab.id !== id)
      if (activeId === id) {
        const index = current.findIndex((tab) => tab.id === id)
        const fallback = next[Math.max(0, index - 1)] ?? next[0]
        if (fallback) setActiveId(fallback.id)
      }
      return next.length ? next : [{ id: "overview", kind: "overview", title: "Overview" }]
    })
  }

  const menuItems: Array<{ id: PanelTab["kind"]; label: string; icon: typeof LayoutDashboard; description: string }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard, description: "Todos, tasks, files in play" },
    { id: "files", label: "Files", icon: FolderOpen, description: "Browse the local project" },
    { id: "diffs", label: "Diffs", icon: Diff, description: "Changes this turn" },
    { id: "setup", label: "Setup", icon: Settings2, description: "Thread harness settings" },
    { id: "browser", label: "Browser", icon: Globe, description: "Preview surface" },
    { id: "appearance", label: "Appearance", icon: Palette, description: "Chat theme and background" },
    { id: "terminal", label: "Terminal", icon: Terminal, description: "Open in your system terminal" },
  ]

  return (
    <aside aria-label="Workspace panel" className={cn("flex h-full min-h-0 w-full min-w-0 flex-col bg-[#151517] text-[#d0d0d0] [&_button]:focus-visible:outline [&_button]:focus-visible:outline-2 [&_button]:focus-visible:outline-white/40", className)}>
      {/* Tab strip */}
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-white/[0.08] px-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeId
            return (
              <div
                key={tab.id}
                className={cn(
                  "group flex max-w-[140px] shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] transition",
                  active ? "bg-white/[0.07] text-[#ededf0]" : "text-[#92929b] hover:bg-white/[0.04] hover:text-[#c8c8c8]",
                )}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(tab.id)}
                  className="flex min-w-0 items-center gap-1.5"
                  title={tab.kind === "file" ? tab.path : tab.title}
                  aria-pressed={active}
                  aria-label={tab.kind === "subagent" ? `${tab.title}: ${subagents.find((child) => child.key === tab.id)?.title ?? "Subagent details"}` : tab.title}
                >
                  {tab.kind === "overview" ? <LayoutDashboard className="size-3 shrink-0" /> : null}
                  {tab.kind === "subagent" ? <Laptop aria-hidden="true" className="size-3 shrink-0" /> : null}
                  {tab.kind === "files" ? <FolderOpen className="size-3 shrink-0" /> : null}
                  {tab.kind === "file" ? (
                    <>
                      {fileEditDirty(fileEdits[tab.path]) ? (
                        <span className="size-1.5 shrink-0 rounded-full bg-amber-300" />
                      ) : null}
                      <span className={cn("rounded px-0.5 font-mono text-[9px]", langTone(languageFromPath(tab.path)))}>
                        {languageFromPath(tab.path)}
                      </span>
                    </>
                  ) : null}
                  {tab.kind === "appearance" ? <Palette className="size-3 shrink-0" /> : null}
                  {tab.kind === "terminal" ? <Terminal className="size-3 shrink-0" /> : null}
                  <span className="truncate">{tab.title}</span>
                </button>
                {tab.kind !== "overview" ? (
                  <button
                    type="button"
                    aria-label={`Close ${tab.title}`}
                    onClick={() => closeTab(tab.id)}
                    className="rounded p-0.5 opacity-60 transition hover:bg-white/[0.08] group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>
            )
          })}
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="Add panel"
            onClick={() => setMenuOpen((open) => !open)}
            className={cn(
              "flex size-7 items-center justify-center rounded-md text-[#92929b] transition hover:bg-white/[0.05] hover:text-[#ededf0]",
              menuOpen && "bg-white/[0.06] text-[#ededf0]",
            )}
          >
            <Plus className="size-3.5" />
          </button>
          {menuOpen ? (
            <>
              <button type="button" className="fixed inset-0 z-20 cursor-default" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-[calc(100%+4px)] z-30 min-w-[220px] overflow-hidden rounded-xl border border-white/[0.08] bg-[#151517] p-1 shadow-2xl">
                {menuItems.map((item) => {
                  const Icon = item.icon
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.id === "overview") ensureTab({ id: "overview", kind: "overview", title: "Overview" })
                        else if (item.id === "files") ensureTab({ id: "files", kind: "files", title: "Files" })
                        else if (item.id === "diffs") ensureTab({ id: "diffs", kind: "diffs", title: "Diffs" })
                        else if (item.id === "setup") ensureTab({ id: "setup", kind: "setup", title: "Setup" })
                        else if (item.id === "browser") ensureTab({ id: "browser", kind: "browser", title: "Browser" })
                        else if (item.id === "appearance") ensureTab({ id: "appearance", kind: "appearance", title: "Appearance" })
                        else if (item.id === "terminal") ensureTab({ id: "terminal", kind: "terminal", title: "Terminal" })
                      }}
                      className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/[0.05]"
                    >
                      <Icon className="mt-0.5 size-3.5 shrink-0 text-[#a1a1aa]" />
                      <span className="min-w-0">
                        <span className="block text-[12.5px] text-[#e0e0e0]">{item.label}</span>
                        <span className="block text-[11px] text-[#92929b]">{item.description}</span>
                      </span>
                    </button>
                  )
                })}
                {touchedPaths.length > 0 ? (
                  <div className="mt-1 border-t border-white/[0.08] pt-1">
                    <p className="px-2.5 py-1 text-[10px] uppercase tracking-[0.08em] text-[#777780]">Open file</p>
                    {touchedPaths.slice(0, 6).map((path) => (
                      <button
                        key={path}
                        type="button"
                        onClick={() => openFileTab(path)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[#b8b8b8] transition hover:bg-white/[0.05]"
                      >
                        <FileBadge path={path} />
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
        <button type="button" aria-label={expanded ? "Restore workspace size" : "Expand workspace"} onClick={onToggleExpanded} className="hidden size-7 shrink-0 items-center justify-center rounded-md text-[#92929b] hover:bg-white/[0.05] hover:text-white lg:flex">
          {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </button>
        <button type="button" aria-label="Close workspace" onClick={onClose} className="flex size-7 shrink-0 items-center justify-center rounded-md text-[#92929b] hover:bg-white/[0.05] hover:text-white">
          <PanelRightClose className="size-3.5" />
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab.kind === "overview" ? (
          <div className="h-full overflow-y-auto">
            <OverviewPane
              session={session}
              todos={todos}
              tasks={tasks}
              subagents={subagents}
              onOpenSubagent={(child) => ensureTab({ id: child.key, kind: "subagent", title: `Subagent ${child.index}`, runId: child.runId, childId: child.childId })}
              touchedPaths={touchedPaths}
              localProject={localProject}
              streaming={streaming}
              onOpenPath={(path) => openFileTab(path)}
              proposalCount={fileProposals.length}
              onOpenPanel={(kind) => {
                if (kind === "files") ensureTab({ id: "files", kind: "files", title: "Files" })
                else if (kind === "diffs") ensureTab({ id: "diffs", kind: "diffs", title: "Diffs" })
                else ensureTab({ id: "browser", kind: "browser", title: "Browser" })
              }}
            />
          </div>
        ) : null}
        {activeTab.kind === "subagent" ? <SubagentDetail child={subagents.find((child) => child.key === activeTab.id)} /> : null}
        {activeTab.kind === "files" ? (
          <FilesPane
            localProject={localProject}
            activePath={lastFilePath}
            onOpenPath={(path) => openFileTab(path)}
          />
        ) : null}
        {activeTab.kind === "file" ? (
          <FileViewerPane
            path={activeTab.path}
            content={fileBodies[activeTab.path]?.content ?? null}
            loading={Boolean(fileBodies[activeTab.path]?.loading)}
            error={fileBodies[activeTab.path]?.error ?? null}
            edit={fileEdits[activeTab.path]}
            writable={Boolean(writeWorkspaceFile)}
            onDraftChange={(value) => updateFileDraft(activeTab.path, value)}
            onSave={() => void saveFile(activeTab.path)}
            onRevert={() => revertFile(activeTab.path)}
          />
        ) : null}
        {activeTab.kind === "diffs" ? (
          <div className="h-full overflow-y-auto p-4">
            <h2 className="mb-1 text-xs font-medium">Proposed changes</h2>
            <p className="mb-4 text-[11px] leading-5 text-[#92929b]">Proposed file bodies, not a baseline diff. Apply changes from the conversation.</p>
            {fileProposals.length ? fileProposals.map((file) => (
              <button key={file.path} type="button" onClick={() => openFileTab(file.path)} className="mb-2 flex w-full items-center gap-2 rounded-lg border border-white/[0.08] px-3 py-2 text-left text-xs hover:bg-white/[0.04]">
                <ArtifactCard className="nova-ai max-w-none border-0 bg-transparent p-0" title={file.path.split("/").pop() || file.path} meta={`${file.language || "file"} · ${file.content.split("\n").length} lines · proposed`} />
              </button>
            )) : <p className="py-12 text-center text-xs text-[#92929b]">No changes yet</p>}
          </div>
        ) : null}
        {activeTab.kind === "setup" ? (
          <PlaceholderPane
            title="Setup"
            body="Thread harness, model, and project binding controls will live here."
          />
        ) : null}
        {activeTab.kind === "browser" ? (
          <BrowserPane key={session.id} sessionId={session.id} />
        ) : null}
        {activeTab.kind === "appearance" ? (
          <div className="h-full overflow-y-auto p-4">
            <AppearanceSection />
          </div>
        ) : null}
        {activeTab.kind === "terminal" ? (
          <TerminalPane
            workspaceId={terminalWorkspaceId}
            projectName={localProject?.displayName ?? localProject?.rootName ?? null}
          />
        ) : null}
      </div>
    </aside>
  )
}
