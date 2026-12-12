import { NextResponse } from 'next/server'
import { COOKIE } from '@/lib/auth'

// Sign out: clear the session cookie and go back to the lock screen.
export async function POST(req: Request) {
  const res = NextResponse.redirect(new URL('/login', req.url), { status: 303 })
  res.cookies.set(COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 })
  return res
}
