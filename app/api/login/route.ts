import { NextResponse } from 'next/server'
import crypto from 'crypto'
import { supabase, supabaseConfigured } from '@/lib/supabase'
import { COOKIE, COOKIE_OPTS, adminToken, staffToken, verifyPassword } from '@/lib/auth'

// 🔒 Two ways in:
//   { passcode }            → the owner (admin, full access)
//   { username, password }  → an approved staff member (their ticked tabs only)
// Passcode check is timing-safe (both sides hashed to fixed length first).
// Staff accounts lock for 15 minutes after 8 wrong passwords in a row.

export const runtime = 'nodejs'

const MAX_FAILS = 8
const LOCK_MINUTES = 15

export async function POST(req: Request) {
  const passcode = (process.env.APP_PASSCODE ?? '').trim()
  if (!passcode) {
    return NextResponse.json({ ok: false, reason: 'no_passcode_set' }, { status: 200 })
  }

  const body = await req.json().catch(() => ({} as Record<string, unknown>))

  // ── Owner passcode ────────────────────────────────────────────────────────
  if (typeof body.passcode === 'string') {
    const a = crypto.createHash('sha256').update(body.passcode.trim()).digest()
    const b = crypto.createHash('sha256').update(passcode).digest()
    if (!crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({ ok: false, reason: 'wrong_passcode' }, { status: 401 })
    }
    const res = NextResponse.json({ ok: true })
    res.cookies.set(COOKIE, adminToken(), COOKIE_OPTS)
    return res
  }

  // ── Staff username + password ─────────────────────────────────────────────
  const username = String(body.username ?? '').trim().toLowerCase()
  const password = String(body.password ?? '')
  if (!username || !password || !supabaseConfigured) {
    return NextResponse.json({ ok: false, reason: 'wrong_login' }, { status: 401 })
  }

  const { data: user } = await supabase
    .from('app_users')
    .select('id, password_hash, status, session_version, failed_logins, locked_until')
    .eq('username', username)
    .maybeSingle()

  if (!user) {
    // Same answer and similar time as a wrong password, so usernames can't be probed.
    verifyPassword(password, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
    return NextResponse.json({ ok: false, reason: 'wrong_login' }, { status: 401 })
  }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    return NextResponse.json({ ok: false, reason: 'locked' }, { status: 429 })
  }
  if (!verifyPassword(password, user.password_hash)) {
    const fails = (user.failed_logins ?? 0) + 1
    await supabase.from('app_users').update({
      failed_logins: fails >= MAX_FAILS ? 0 : fails,
      locked_until: fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null,
    }).eq('id', user.id)
    return NextResponse.json({ ok: false, reason: fails >= MAX_FAILS ? 'locked' : 'wrong_login' }, { status: 401 })
  }
  // Right password — but is the account allowed in yet?
  if (user.status === 'pending') return NextResponse.json({ ok: false, reason: 'pending' }, { status: 403 })
  if (user.status !== 'active') return NextResponse.json({ ok: false, reason: 'disabled' }, { status: 403 })

  await supabase.from('app_users')
    .update({ failed_logins: 0, locked_until: null, last_login_at: new Date().toISOString() })
    .eq('id', user.id)
  const res = NextResponse.json({ ok: true })
  res.cookies.set(COOKIE, staffToken(user.id, user.session_version), COOKIE_OPTS)
  return res
}
