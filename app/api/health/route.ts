export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Public, cheap endpoint for Render health checks and keep-alive pings. No secrets, no DB. */
export async function GET() {
  return Response.json({ ok: true, at: new Date().toISOString() })
}
