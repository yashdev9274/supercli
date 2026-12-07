import { NextResponse } from "next/server"

import { automationFailure, automationUser } from "@/modules/nova/automations/http"
import { restoreAutomation } from "@/modules/nova/automations/service"

type Context = { params: Promise<{ id: string }> }

export async function POST(_request: Request, context: Context) {
  try {
    await restoreAutomation(await automationUser(), (await context.params).id)
    return NextResponse.json({ ok: true })
  } catch (error) { return automationFailure(error) }
}
