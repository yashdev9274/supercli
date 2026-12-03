/** Computer execution receipts must come from the signed-in, signed desktop device. */
export function GET() {
  return Response.json({ error: "Computer calls are handled by Nova desktop automatically" }, { status: 410, headers: { "Cache-Control": "no-store" } })
}
export const POST = GET
