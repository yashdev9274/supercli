import { NextResponse } from "next/server"
import { routineFailure, routineUser } from "@/modules/nova/routines/http"
import { resolveRoutineRun } from "@/modules/nova/routines/service"

export async function POST(_request: Request, context: { params: Promise<{ id: string; routineId: string; runId: string }> }) {
  try {
    const { id, routineId, runId } = await context.params
    return NextResponse.json(await resolveRoutineRun(await routineUser(), id, routineId, runId))
  } catch (error) { return routineFailure(error) }
}
