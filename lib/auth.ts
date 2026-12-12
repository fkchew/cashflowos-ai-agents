import 'server-only'
import crypto from 'crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { supabase, supabaseConfigured } from './supabase'
import { can, type Access, type Level, type Perms, type TabKey } from './perms'

// 🔒 Sessions for two kinds of people:
//   • the OWNER — logs in with APP_PASSCODE, always admin, full access;
//   • STAFF — log in with username + password, only after the owner approves them,
//     and only see the tabs the owner ticked.
//
// The cookie is an opaque, HMAC-signed token. Staff tokens carry the user id and a
// session_version: bumping that number in the database (disable, password reset)
// logs the person out everywhere on their very next click.

export const COOKIE = 'cfo_session'
export const COOKIE_OPTS = {
  httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/', maxAge: 60 * 60 * 24 * 30,
}

const passcode = () => (process.env.APP_PASSCODE ?? '').trim()

// Signing key. Derived from the passcode AND the service key, so changing either
// one invalidates every outstanding session (handy if a phone is lost).
function secret(): Buffer {
  return crypto.createHash('sha256')
    .update(`cfo-session-v2|${passcode()}|${(process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()}`)
    .digest()
}
const sign = (payload: string) => crypto.createHmac('sha256', secret()).update(payload).digest('hex')
const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

export function adminToken(): string {
  const p = `a.${crypto.randomUUID()}`
  return `${p}.${sign(p)}`
}
export function staffToken(userId: number, version: number): string {
  const p = `u.${userId}.${version}.${crypto.randomUUID()}`
  return `${p}.${sign(p)}`
}

// ── Passwords: scrypt with a random salt. Only the hash is ever stored. ─────────
export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16)
  const hash = crypto.scryptSync(pw, salt, 32)
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [kind, s, h] = (stored || '').split('$')
  if (kind !== 'scrypt' || !s || !h) return false
  const hash = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 32)
  const want = Buffer.from(h, 'base64')
  return want.length === hash.length && crypto.timingSafeEqual(want, hash)
}
/** A readable one-time password like "kite-4821-moss". */
export function tempPassword(): string {
  const words = ['oak', 'teak', 'sofa', 'lamp', 'desk', 'moss', 'kite', 'reef', 'palm', 'jade', 'sand', 'wave', 'pine', 'rose', 'mint', 'sage']
  const pick = () => words[crypto.randomInt(words.length)]
  return `${pick()}-${crypto.randomInt(1000, 10000)}-${pick()}`
}

// ── Who is signed in? ──────────────────────────────────────────────────────────
export type StaffUser = {
  id: number
  username: string
  full_name: string | null
  phone: string | null
  status: string
  perms: Perms
  must_change_password: boolean
  session_version: number
}
export type Session =
  | { kind: 'admin'; name: string; access: Access }
  | { kind: 'staff'; name: string; access: Access; user: StaffUser }

export async function readSession(token: string | undefined): Promise<Session | null> {
  if (!token || !passcode()) return null
  const parts = token.split('.')

  // Admin (new format): a.<nonce>.<sig>
  if (parts[0] === 'a' && parts.length === 3) {
    return safeEq(sign(`a.${parts[1]}`), parts[2]) ? adminSession() : null
  }
  // Admin (cookie from before staff accounts existed): <nonce>.<hmac(passcode, nonce)>
  if (parts.length === 2) {
    const want = crypto.createHmac('sha256', passcode()).update(parts[0]).digest('hex')
    return safeEq(want, parts[1]) ? adminSession() : null
  }
  // Staff: u.<id>.<version>.<nonce>.<sig>
  if (parts[0] === 'u' && parts.length === 5) {
    const payload = parts.slice(0, 4).join('.')
    if (!safeEq(sign(payload), parts[4]) || !supabaseConfigured) return null
    const { data } = await supabase
      .from('app_users')
      .select('id, username, full_name, phone, status, perms, must_change_password, session_version')
      .eq('id', Number(parts[1]))
      .maybeSingle()
    if (!data || data.status !== 'active' || data.session_version !== Number(parts[2])) return null
    const user = { ...data, perms: (data.perms ?? {}) as Perms } as StaffUser
    return { kind: 'staff', name: user.full_name || user.username, access: { admin: false, perms: user.perms }, user }
  }
  return null
}
const adminSession = (): Session => ({ kind: 'admin', name: 'Owner', access: { admin: true, perms: {} } })

export async function getSession(): Promise<Session | null> {
  const jar = await cookies()
  return readSession(jar.get(COOKIE)?.value)
}

// ── Page / action guards ───────────────────────────────────────────────────────
/**
 * Call at the top of every page. No session → login. A staff member who must
 * pick a new password is sent to /account first. Missing permission for `tab`
 * → back to the dashboard (which only shows what they're allowed).
 */
export async function requirePage(tab?: TabKey, need: Exclude<Level, 'none'> = 'view'): Promise<Session> {
  const s = await getSession()
  if (!s) redirect('/login')
  if (s.kind === 'staff' && s.user.must_change_password) redirect('/account')
  if (tab && !can(s.access, tab, need)) redirect('/?denied=1')
  return s
}

export async function requireAdmin(): Promise<Session> {
  const s = await getSession()
  if (!s) redirect('/login')
  if (s.kind !== 'admin') redirect('/?denied=1')
  return s
}

/** For server actions: returns the session or null (never redirects mid-action). */
export async function sessionFor(tab: TabKey | 'admin', need: Exclude<Level, 'none'> = 'view'): Promise<Session | null> {
  const s = await getSession()
  if (!s) return null
  if (tab === 'admin') return s.kind === 'admin' ? s : null
  if (s.kind === 'staff' && s.user.must_change_password) return null
  return can(s.access, tab, need) ? s : null
}

export const actorName = (s: Session) => (s.kind === 'admin' ? 'admin' : s.user.username)

// ── Activity log ───────────────────────────────────────────────────────────────
export async function logActivity(actor: string, action: string, summary: string, recordId?: number | null, detail: Record<string, unknown> = {}) {
  if (!supabaseConfigured) return
  const { error } = await supabase.from('activity_log').insert({ actor, action, summary, record_id: recordId ?? null, detail })
  if (error) console.warn('[CFO] activity log write failed:', error.message)
}
