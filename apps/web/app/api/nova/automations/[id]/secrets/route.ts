import { NextResponse } from "next/server"

import { automationBody, automationFailure, automationUser } from "@/modules/nova/automations/http"
import { deleteAutomationSecret, listAutomationSecrets, putAutomationSecret } from "@/modules/nova/automations/secrets"

export const runtime = "nodejs"

type Context = { params: Promise<{ id: string }> }

export async function GET(_request: Request, context: Context) {
  try { return NextResponse.json(await listAutomationSecrets(await automationUser(), (await context.params).id)) } catch (error) { return automationFailure(error) }
}

export async function PUT(request: Request, context: Context) {
  try {
    const body = await automationBody(request) as { name?: unknown; value?: unknown }
    return NextResponse.json(await putAutomationSecret(await automationUser(), (await context.params).id, body?.name, body?.value))
  } catch (error) { return automationFailure(error) }
}

export async function DELETE(request: Request, context: Context) {
  try {
    const name = new URL(request.url).searchParams.get("name")
    return NextResponse.json(await deleteAutomationSecret(await automationUser(), (await context.params).id, name))
  } catch (error) { return automationFailure(error) }
}
