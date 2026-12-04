import { buildSchema, graphql, parse, visit } from "graphql"
import { z } from "zod"

import { createDesktopSession, listDesktopSessions, readDesktopSession } from "./desktop-sessions"
import { desktopAuth } from "./desktop-auth"
import { decideDesktopApproval, listDesktopApprovals } from "./desktop-approvals"
import { desktopTurns } from "./desktop-turns"
import { desktopWorkspaces } from "./desktop-workspaces"
import { desktopFeatures } from "./desktop-features"
import { desktopPreferences } from "./desktop-preferences"
import { desktopLocalTasks } from "./desktop-local-tasks"
import { desktopReviews } from "./desktop-reviews"
import { desktopProviders } from "./desktop-providers"
import { desktopComputer } from "./cua/desktop-computer"
import { discoverLocalAgents } from "./local-agents"

const schema = buildSchema(`
  type NovaSession {
    id: ID!
    objective: String!
    status: String!
    updatedAt: String!
    activeRunId: String
  }
  type NovaMessage {
    id: ID!
    role: String!
    content: String!
    sequence: Int!
  }
  type NovaActivity {
    id: ID!
    sequence: Int!
    type: String!
    status: String!
    title: String
    body: String
  }
  type SessionList {
    state: String!
    sessions: [NovaSession!]!
  }
  type SessionHistory {
    state: String!
    messages: [NovaMessage!]!
    activities: [NovaActivity!]!
    hasMore: Boolean!
    nextSequence: Float!
  }
  type CreateSessionResult {
    state: String!
    session: NovaSession
  }
  type DesktopLogin {
    state: String!
    userCode: String
    interval: Int!
  }
  type DesktopAccount { signedIn: Boolean!, source: String }
  type DesktopPreferences { version: Int!, defaultModel: String!, chatFontSize: Int!, sendOnEnter: Boolean!, reduceMotion: Boolean! }
  input PreferencesInput { version: Int!, defaultModel: String!, chatFontSize: Int!, sendOnEnter: Boolean!, reduceMotion: Boolean! }
  type DesktopSignOut { state: String!, revocation: String! }
  type NovaApproval {
    id: ID!
    sessionId: ID!
    runId: ID!
    toolInvocationId: ID
    normalizedArgsHash: String!
    capability: String!
    status: String!
    expiresAt: String!
    preview: String
  }
  type ApprovalList {
    state: String!
    approvals: [NovaApproval!]!
  }
  input ApprovalDecision {
    approvalId: ID!, decision: String!, sessionId: ID!, runId: ID!, toolInvocationId: ID,
    capability: String!, normalizedArgsHash: String!
  }
  type ApprovalDecisionResult { state: String!, status: String }
  type DesktopTurnStart { state: String!, runId: ID }
  type DesktopTurnEvent { id: ID!, cursor: Int!, type: String!, content: String, message: String, phase: String, reason: String }
  type DesktopObservedRun { runId: ID!, prompt: String!, model: String!, execution: String!, status: String!, done: Boolean! }
  type LocalModel { id: String!, label: String! }
  type LocalAgent { id: String!, label: String! }
  type DesktopTurnPage { state: String!, events: [DesktopTurnEvent!]!, next: Int!, done: Boolean!, status: String, canCancelHosted: Boolean }
  type HostedCancellation { state: String!, status: String }
  type DesktopProject { id: ID!, name: String!, path: String!, isGit: Boolean! }
  type DesktopAutomationSchedule { index: Int!, day: Int!, hour: Int!, minute: Int!, timezone: String! }
  input DesktopAutomationScheduleInput { index: Int!, day: Int!, hour: Int!, minute: Int!, timezone: String! }
  type DesktopFeatureItem { id: ID!, title: String!, description: String!, instructions: String, version: Int, status: String!, detail: String, canManage: Boolean!, schedules: [DesktopAutomationSchedule!] }
  type DesktopProvider { id: String!, label: String! }
  type DesktopProviderModel { id: String!, label: String!, efforts: [String!]!, defaultEffort: String }
  type DesktopProviderCatalog { state: String!, provider: String, message: String, providers: [DesktopProvider!]!, models: [DesktopProviderModel!]! }
  input DesktopUserAttachment { id: String!, kind: String!, name: String!, mediaType: String!, size: Int!, text: String, dataBase64: String }
  type DesktopFeatureResult { state: String!, items: [DesktopFeatureItem!]!, message: String }
  type DesktopReview { id: ID!, prNumber: Int!, prTitle: String!, status: String!, review: String!, body: String, prState: String!, baseRef: String!, headRef: String!, additions: Int!, deletions: Int!, changedFiles: Int! }
  type DesktopReviewFile { filename: String!, previousFilename: String, status: String!, additions: Int!, deletions: Int!, changes: Int!, patch: String }
  type DesktopReviewFiles { files: [DesktopReviewFile!]!, limit: Int!, limitReached: Boolean! }
  input DesktopAgentInput { name: String!, description: String!, instructions: String!, provider: String!, model: String! }
  input DesktopAgentEditInput { id: ID!, name: String!, description: String!, instructions: String! }
  input DesktopAutomationEditInput { id: ID!, name: String!, instructions: String!, version: Int!, schedules: [DesktopAutomationScheduleInput!] }
  input DesktopAutomationTriggerInput { id: ID!, text: String!, deliveryId: String! }
  input WeeklyAutomationInput { name: String!, instructions: String!, day: Int!, hour: Int!, minute: Int!, timezone: String! }
  input FeatureChangeInput { id: ID!, status: String! }
  type DesktopBranch { name: String!, ref: String!, sha: String!, remote: Boolean!, checkedOut: Boolean!, current: Boolean! }
  type DesktopFile { path: String!, content: String! }
  type EditPreview { id: ID!, path: String!, before: String!, after: String!, expiresAt: String! }
  type PatchFile { action: String!, path: String!, before: String, after: String }
  type PatchPreview { id: ID!, expiresAt: String!, diff: String!, files: [PatchFile!]! }
  type PatchRecovery { id: ID!, state: String!, paths: [String!]! }
  input PatchChange { action: String!, path: String!, content: String }
  input PatchInput { sessionId: ID!, changes: [PatchChange!]! }
  type PublishPreview { id: ID!, branch: String!, action: String!, diff: String!, expiresAt: String! }
  type PublishResult { commitSha: String!, branch: String!, prUrl: String }
  input EditInput { sessionId: ID!, path: String!, content: String! }
  input PublishInput { sessionId: ID!, action: String!, branch: String!, baseBranch: String!, remote: String!, message: String!, files: [String!]!, title: String, body: String }
  type WorkspaceFile { path: String!, status: String! }
  type DesktopWorkspace {
    workspaceId: ID!, projectId: ID!, threadId: ID!, path: String!, branch: String,
    sourceRef: String!, baseSha: String!, mode: String!, paths: [String!], diff: String, diffTruncated: Boolean, files: [WorkspaceFile!], pendingPatch: PatchRecovery
  }
  type Query {
    account: DesktopAccount!
    preferences: DesktopPreferences!
    feature(name: String!): DesktopFeatureResult!
    review(id: ID!): DesktopReview!
    reviewFiles(id: ID!): DesktopReviewFiles!
    providers(provider: String): DesktopProviderCatalog!
    projects: [DesktopProject!]!
    branches(projectId: ID!): [DesktopBranch!]!
    workspaceFile(sessionId: ID!, path: String!): DesktopFile!
    workspace(sessionId: ID!): DesktopWorkspace
    sessions: SessionList!
    sessionHistory(id: ID!, after: Float = 0): SessionHistory!
    approvals: ApprovalList!
    turnEvents(runId: ID!, after: Int!): DesktopTurnPage!
    agentForEdit(id: ID!): DesktopFeatureItem!
    automationForEdit(id: ID!): DesktopFeatureItem!
    sessionRun(sessionId: ID!): DesktopObservedRun
    localModels(sessionId: ID!): [LocalModel!]!
    localAgents: [LocalAgent!]!
  }
  type Mutation {
    signOut: DesktopSignOut!
    savePreferences(input: PreferencesInput!): DesktopPreferences!
    applyPreferenceImport(previewId: ID!): DesktopPreferences!
    rollbackPreferenceImport: DesktopPreferences!
    createAgent(input: DesktopAgentInput!): Boolean!
    editAgent(input: DesktopAgentEditInput!): Boolean!
    editAutomation(input: DesktopAutomationEditInput!): Boolean!
    triggerAutomation(input: DesktopAutomationTriggerInput!): Boolean!
    createWeeklyAutomation(input: WeeklyAutomationInput!): Boolean!
    changeFeature(name: String!, input: FeatureChangeInput!): Boolean!
    importCliLogin: Boolean!
    decideApproval(input: ApprovalDecision!): ApprovalDecisionResult!
    bindWorkspace(sessionId: ID!, projectId: ID!, mode: String, sourceRef: String, newBranch: String): DesktopWorkspace
    initializeProject(projectId: ID!): DesktopProject!
    revokeProject(projectId: ID!): Boolean!
    previewEdit(input: EditInput!): EditPreview!
    applyEdit(sessionId: ID!, previewId: ID!): Boolean!
    previewPatch(input: PatchInput!): PatchPreview!
    applyPatch(sessionId: ID!, previewId: ID!): Boolean!
    acknowledgePatch(sessionId: ID!, previewId: ID!): Boolean!
    previewPublish(input: PublishInput!): PublishPreview!
    publish(sessionId: ID!, previewId: ID!): PublishResult!
    createSession(objective: String!): CreateSessionResult!
    startLogin: DesktopLogin!
    pollLogin: DesktopLogin!
    cancelLogin: DesktopLogin!
    startTurn(sessionId: ID!, content: String!, model: String!, mode: String, provider: String, effort: String, userAttachments: [DesktopUserAttachment!]): DesktopTurnStart!
    stopTurn(runId: ID!): Boolean!
    cancelHostedTurn(runId: ID!): HostedCancellation!
  }
`)

const requestSchema = z.object({
  query: z.string().min(1).max(16_384),
  operationName: z.string().max(128).optional(),
  variables: z.record(z.string(), z.unknown()).optional(),
}).strict()

export async function executeDesktopGraphql(input: unknown, options: {
  listSessions?: typeof listDesktopSessions
  readSession?: typeof readDesktopSession
  createSession?: typeof createDesktopSession
  listApprovals?: typeof listDesktopApprovals
  decideApproval?: typeof decideDesktopApproval
  workspaces?: Partial<typeof desktopWorkspaces>
} = {}) {
  const parsed = requestSchema.safeParse(input)
  if (!parsed.success) return { errors: [{ message: "Invalid GraphQL request" }] }
  try {
    const document = parse(parsed.data.query)
    let fields = 0
    visit(document, { Field() { fields++ } })
    if (fields > 50) return { errors: [{ message: "GraphQL query is too complex" }] }
  } catch {
    return { errors: [{ message: "Invalid GraphQL query" }] }
  }
  let calls = 0
  const workspaces = { ...desktopWorkspaces, ...options.workspaces }
  const limit = () => { if (++calls > 2) throw new Error("Too many data requests") }
  return graphql({
    schema,
    source: parsed.data.query,
    operationName: parsed.data.operationName,
    variableValues: parsed.data.variables,
    rootValue: {
      account: () => { limit(); return desktopAuth.status() },
      preferences: () => { limit(); return desktopPreferences.read() },
      savePreferences: ({ input }: { input: unknown }) => { limit(); return desktopPreferences.save(input) },
      applyPreferenceImport: ({ previewId }: { previewId: string }) => { limit(); return desktopPreferences.applyImport(previewId) },
      rollbackPreferenceImport: () => { limit(); return desktopPreferences.rollbackImport() },
      feature: ({ name }: { name: string }) => { limit(); return desktopFeatures.read(name) },
      review: ({ id }: { id: string }) => { limit(); return desktopReviews.read(id) },
      reviewFiles: ({ id }: { id: string }) => { limit(); return desktopReviews.files(id) },
      providers: ({ provider }: { provider?: string }) => { limit(); return desktopProviders.read(provider) },
      createAgent: ({ input }: { input: unknown }) => { limit(); return desktopFeatures.createAgent(input) },
      editAgent: ({ input }: { input: unknown }) => { limit(); return desktopFeatures.editAgent(input) },
      editAutomation: ({ input }: { input: unknown }) => { limit(); return desktopFeatures.editAutomation(input) },
      triggerAutomation: ({ input }: { input: unknown }) => { limit(); return desktopFeatures.triggerAutomation(input) },
      createWeeklyAutomation: ({ input }: { input: unknown }) => { limit(); return desktopFeatures.createWeekly(input) },
      changeFeature: ({ name, input }: { name: string; input: unknown }) => { limit(); return desktopFeatures.change(name, input) },
      signOut: () => { limit(); void desktopComputer.disconnect(); desktopTurns.disconnect(); desktopLocalTasks.close(); desktopWorkspaces.clear(); return desktopAuth.signOut() },
      importCliLogin: () => { limit(); return desktopAuth.importCli() },
      decideApproval: ({ input }: { input: unknown }) => { limit(); return (options.decideApproval ?? decideDesktopApproval)(input) },
      projects: () => { limit(); return workspaces.projects() },
      branches: ({ projectId }: { projectId: string }) => { limit(); return workspaces.branches(projectId) },
      workspaceFile: ({ sessionId, path }: { sessionId: string; path: string }) => { limit(); return workspaces.read(sessionId, path) },
      workspace: ({ sessionId }: { sessionId: string }) => { limit(); return workspaces.inspect(sessionId) },
      bindWorkspace: (input: unknown) => { limit(); return workspaces.bind(input) },
      initializeProject: ({ projectId }: { projectId: string }) => { limit(); return workspaces.initialize(projectId) },
      revokeProject: ({ projectId }: { projectId: string }) => { limit(); desktopTurns.disconnect(); desktopLocalTasks.close(); return workspaces.revoke(projectId) },
      previewEdit: ({ input }: { input: unknown }) => { limit(); return workspaces.previewEdit(input) },
      previewPatch: ({ input }: { input: { sessionId: string; changes: unknown } }) => { limit(); return workspaces.previewPatch(input) },
      applyPatch: ({ sessionId, previewId }: { sessionId: string; previewId: string }) => { limit(); return workspaces.applyPatch(sessionId, previewId) },
      acknowledgePatch: ({ sessionId, previewId }: { sessionId: string; previewId: string }) => { limit(); return workspaces.acknowledgePatch(sessionId, previewId) },
      applyEdit: ({ sessionId, previewId }: { sessionId: string; previewId: string }) => { limit(); return workspaces.applyEdit(sessionId, previewId) },
      previewPublish: ({ input }: { input: unknown }) => { limit(); return workspaces.previewPublish(input) },
      publish: ({ sessionId, previewId }: { sessionId: string; previewId: string }) => { limit(); return workspaces.publish(sessionId, previewId) },
      sessions: () => { limit(); return (options.listSessions ?? listDesktopSessions)() },
      approvals: () => { limit(); return (options.listApprovals ?? listDesktopApprovals)() },
      turnEvents: ({ runId, after }: { runId: string; after: number }) => { limit(); return desktopTurns.read(runId, after) },
      agentForEdit: ({ id }: { id: string }) => { limit(); return desktopFeatures.readAgent(id) },
      automationForEdit: ({ id }: { id: string }) => { limit(); return desktopFeatures.readAutomation(id) },
      sessionRun: ({ sessionId }: { sessionId: string }) => { limit(); return desktopTurns.latest(sessionId) },
      localModels: ({ sessionId }: { sessionId: string }) => { limit(); return desktopLocalTasks.models(sessionId) },
      localAgents: () => { limit(); return discoverLocalAgents() },
      sessionHistory: ({ id, after }: { id: string; after: number }) => { limit(); return (options.readSession ?? readDesktopSession)(id, { after }) },
      createSession: ({ objective }: { objective: string }) => { limit(); return (options.createSession ?? createDesktopSession)(objective) },
      startLogin: () => { limit(); return desktopAuth.start() },
      pollLogin: () => { limit(); return desktopAuth.poll() },
      cancelLogin: () => { limit(); return desktopAuth.cancel() },
      startTurn: (args: unknown) => { limit(); return desktopTurns.start(args) },
      stopTurn: ({ runId }: { runId: string }) => { limit(); return desktopTurns.stop(runId) },
      cancelHostedTurn: ({ runId }: { runId: string }) => { limit(); return desktopTurns.cancelHosted(runId) },
    },
  })
}
