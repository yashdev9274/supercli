import { NextResponse } from "next/server"

import { automationApiUser } from "@/modules/nova/automations/api-keys"
import { automationBody, automationFailure } from "@/modules/nova/automations/http"
import { listAutomations, saveAutomation } from "@/modules/nova/automations/service"

export async function GET(request: Request) {
  try {
    return NextResponse.json({ automations: await listAutomations(await automationApiUser(request, "automations:read")) })
  } catch (error) { return automationFailure(error) }
}

export async function POST(request: Request) {
  try {
    const userId = await automationApiUser(request, "automations:write")
    return NextResponse.json({ automation: await saveAutomation(userId, await automationBody(request)) }, { status: 201 })
  } catch (error) { return automationFailure(error) }
}
