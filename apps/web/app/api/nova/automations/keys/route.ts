import { NextResponse } from "next/server"

import { automationBody, automationFailure, automationUser } from "@/modules/nova/automations/http"
import { createApiKey, listApiKeys } from "@/modules/nova/automations/api-keys"

export async function GET() {
  try {
    return NextResponse.json({ keys: await listApiKeys(await automationUser()) })
  } catch (error) { return automationFailure(error) }
}

export async function POST(request: Request) {
  try {
    const result = await createApiKey(await automationUser(), await automationBody(request))
    return NextResponse.json(result, { status: 201 })
  } catch (error) { return automationFailure(error) }
}
