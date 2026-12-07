import { NextResponse } from "next/server"
import { z } from "zod"

import { automationBody, automationFailure, automationUser } from "@/modules/nova/automations/http"
import { runAutomationNow } from "@/modules/nova/automations/runner"

const schema = z.object({ text: z.string().trim().max(24_000).optional() })

type Context = { params: Promise<{ id: string }> }

export async function POST(request: Request, context: Context) {
  try {
    const userId = await automationUser()
    const input = request.headers.get("content-length") === "0" ? {} : schema.parse(await automationBody(request))
    return NextResponse.json({ run: await runAutomationNow(userId, (await context.params).id, input.text) }, { status: 202 })
  } catch (error) { return automationFailure(error) }
}
