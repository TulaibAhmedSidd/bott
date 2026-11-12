import { NextRequest, NextResponse } from 'next/server'
import { SESSION_COOKIE, sessionToken, safeEqual } from '@/app/lib/authToken'

const PUBLIC = ['/login', '/api/login', '/api/health', '/manifest.webmanifest', '/icon.png', '/icon.svg', '/favicon.ico']

/**
 * Every page and API needs the dashboard password (DASHBOARD_PASSWORD).
 * In production the app refuses to run without one, so a public URL can never control the bot.
 */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (PUBLIC.includes(pathname)) return NextResponse.next()

  const password = process.env.DASHBOARD_PASSWORD || ''
  const isApi = pathname.startsWith('/api/')

  if (!password) {
    if (process.env.NODE_ENV !== 'production') return NextResponse.next() // local dev without a password
    const msg = 'DASHBOARD_PASSWORD is not set on the server. Set it in the environment to use this app.'
    return isApi ? NextResponse.json({ error: msg }, { status: 503 }) : new NextResponse(msg, { status: 503 })
  }

  // Block cross-site requests that change things
  if (isApi && req.method !== 'GET') {
    const origin = req.headers.get('origin')
    if (origin && new URL(origin).host !== req.headers.get('host')) {
      return NextResponse.json({ error: 'Cross-site request blocked' }, { status: 403 })
    }
  }

  const expected = await sessionToken(password, process.env.AUTH_SECRET || '')
  const cookie = req.cookies.get(SESSION_COOKIE)?.value || ''
  if (cookie && safeEqual(cookie, expected)) return NextResponse.next()

  if (isApi) return NextResponse.json({ error: 'Login required' }, { status: 401 })
  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.search = ''
  return NextResponse.redirect(url)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
}
