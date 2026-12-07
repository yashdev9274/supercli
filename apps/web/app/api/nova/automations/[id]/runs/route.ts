import { NextResponse } from "next/server"

import { automationFailure, automationUser } from "@/modules/nova/automations/http"
import { listAutomationRuns } from "@/modules/nova/automations/service"

type Context = { params: Promise<{ id: string }> }

export async function GET(request: Request, context: Context) {
  try {
    const url = new URL(request.url)
    const limit = Number(url.searchParams.get("limit") ?? 30)
    const cursor = url.searchParams.get("cursor") ?? undefined
    return NextResponse.json(await listAutomationRuns(await automationUser(), (await context.params).id, cursor, Number.isFinite(limit) ? limit : 30))
  } catch (error) { return automationFailure(error) }
}
