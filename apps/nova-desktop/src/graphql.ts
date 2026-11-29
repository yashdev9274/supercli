import { invoke } from "@tauri-apps/api/core"

type GraphqlResult<T> = { data?: T; errors?: Array<{ message: string }> }

export async function graphqlRequest<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const result = await invoke<GraphqlResult<T>>("graphql_request", { query, variables })
  if (result.errors?.length || !result.data) throw new Error(result.errors?.[0]?.message ?? "Nova request failed")
  return result.data
}

export const SESSIONS_QUERY = `query DesktopSessions {
  sessions { state sessions { id objective status updatedAt activeRunId } }
}`

export const SESSION_HISTORY_QUERY = `query DesktopSessionHistory($id: ID!, $after: Float = 0) {
  sessionHistory(id: $id, after: $after) { state hasMore nextSequence messages { id role content sequence } activities { id sequence type status title body } }
}`

export const CREATE_SESSION_MUTATION = `mutation CreateDesktopSession($objective: String!) {
  createSession(objective: $objective) { state session { id objective status updatedAt activeRunId } }
}`

export const START_LOGIN_MUTATION = `mutation { startLogin { state userCode interval } }`
export const POLL_LOGIN_MUTATION = `mutation { pollLogin { state userCode interval } }`
export const CANCEL_LOGIN_MUTATION = `mutation { cancelLogin { state userCode interval } }`
export const START_TURN_MUTATION = `mutation StartTurn($sessionId: ID!, $content: String!, $model: String!, $mode: String!, $provider: String!, $effort: String, $userAttachments: [DesktopUserAttachment!]) { startTurn(sessionId: $sessionId, content: $content, model: $model, mode: $mode, provider: $provider, effort: $effort, userAttachments: $userAttachments) { state runId } }`
export const TURN_EVENTS_QUERY = `query TurnEvents($runId: ID!, $after: Int!) { turnEvents(runId: $runId, after: $after) { state next done status canCancelHosted events { type content message phase reason } } }`
export const STOP_TURN_MUTATION = `mutation StopTurn($runId: ID!) { stopTurn(runId: $runId) }`
export const SESSION_RUN_QUERY = `query($sessionId: ID!) { sessionRun(sessionId: $sessionId) { runId prompt model execution status done } }`
