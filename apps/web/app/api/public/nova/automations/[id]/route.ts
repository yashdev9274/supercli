import { NextResponse } from "next/server"

import { automationApiUser } from "@/modules/nova/automations/api-keys"
import { automationBody, automationFailure } from "@/modules/nova/automations/http"
import { deleteAutomation, getAutomation, saveAutomation } from "@/modules/nova/automations/service"

type Context = { params: Promise<{ id: string }> }

export async function GET(request: Request, context: Context) {
  try {
    return NextResponse.json({ automation: (await getAutomation(await automationApiUser(request, "automations:read"), (await context.params).id)).dto })
  } catch (error) { return automationFailure(error) }
}

export async function PUT(request: Request, context: Context) {
  try {
    const userId = await automationApiUser(request, "automations:write")
    return NextResponse.json({ automation: await saveAutomation(userId, await automationBody(request), (await context.params).id) })
  } catch (error) { return automationFailure(error) }
}

export async function DELETE(request: Request, context: Context) {
  try {
    await deleteAutomation(await automationApiUser(request, "automations:write"), (await context.params).id)
    return NextResponse.json({ ok: true })
  } catch (error) { return automationFailure(error) }
}
