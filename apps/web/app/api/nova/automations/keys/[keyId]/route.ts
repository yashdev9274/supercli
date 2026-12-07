import { NextResponse } from "next/server"

import { automationFailure, automationUser } from "@/modules/nova/automations/http"
import { revokeApiKey } from "@/modules/nova/automations/api-keys"

type Context = { params: Promise<{ keyId: string }> }

export async function DELETE(_request: Request, context: Context) {
  try {
    await revokeApiKey(await automationUser(), (await context.params).keyId)
    return NextResponse.json({ ok: true })
  } catch (error) { return automationFailure(error) }
}
