import { z } from "zod"
import { computerLinkCode, enrollComputerLink, previewComputerLink } from "@/modules/nova/desktop-control/computer-link"

export const runtime = "nodejs"
export async function POST(request: Request) {
  try {
    const text = await request.text()
    if (text.length > 8192) throw new Error("Request too large")
    const input: unknown = JSON.parse(text)
    const preview = z.object({ code: computerLinkCode }).strict().safeParse(input)
    const result = preview.success ? await previewComputerLink(preview.data.code) : await enrollComputerLink(input)
    return Response.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch { return Response.json({ error: "Computer connection request expired or was denied" }, { status: 409 }) }
}
