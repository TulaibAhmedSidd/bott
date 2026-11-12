export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { SESSION_COOKIE, sessionToken, safeEqual } from '@/app/lib/authToken'

const fails: Record<string, { count: number; until: number }> = {}

export async function POST(req: Request) {
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim()
  const f = fails[ip]
  if (f && f.until > Date.now() && f.count >= 5) {
    return NextResponse.json({ error: 'Too many attempts. Try again in 15 minutes.' }, { status: 429 })
  }

  const password = process.env.DASHBOARD_PASSWORD || ''
  if (!password) return NextResponse.json({ error: 'DASHBOARD_PASSWORD is not set on the server' }, { status: 503 })

  const body = await req.json().catch(() => ({}))
  const given = String(body.password || '')
  const secret = process.env.AUTH_SECRET || ''
  const ok = safeEqual(await sessionToken(given, secret), await sessionToken(password, secret))

  if (!ok) {
    const cur = fails[ip] && fails[ip].until > Date.now() ? fails[ip] : { count: 0, until: 0 }
    fails[ip] = { count: cur.count + 1, until: Date.now() + 15 * 60_000 }
    await new Promise((r) => setTimeout(r, 600))
    return NextResponse.json({ error: 'Wrong password' }, { status: 401 })
  }

  delete fails[ip]
  const res = NextResponse.json({ ok: true })
  res.cookies.set(SESSION_COOKIE, await sessionToken(password, secret), {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 30 * 24 * 3600,
  })
  return res
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.set(SESSION_COOKIE, '', { path: '/', maxAge: 0 })
  return res
}
