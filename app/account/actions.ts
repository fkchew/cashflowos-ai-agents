'use server'

import { cookies } from 'next/headers'
import { supabase } from '@/lib/supabase'
import { COOKIE, COOKIE_OPTS, getSession, hashPassword, logActivity, staffToken, verifyPassword } from '@/lib/auth'

export type PwResult = { ok: boolean; message: string } | null

// Change your own password. Signs out your other devices (session_version bump)
// and keeps THIS device signed in with a fresh cookie.
export async function changePassword(_prev: PwResult, form: FormData): Promise<PwResult> {
  const s = await getSession()
  if (!s || s.kind !== 'staff') return { ok: false, message: 'Only staff accounts have a password here.' }

  const current = String(form.get('current') ?? '')
  const next = String(form.get('next') ?? '')
  const confirm = String(form.get('confirm') ?? '')
  if (next.length < 8) return { ok: false, message: 'New password must be at least 8 characters.' }
  if (next !== confirm) return { ok: false, message: "The two new passwords don't match." }
  if (next === current) return { ok: false, message: 'Pick a password different from the current one.' }

  const { data: u } = await supabase.from('app_users').select('password_hash, session_version').eq('id', s.user.id).single()
  if (!u || !verifyPassword(current, u.password_hash)) return { ok: false, message: 'Your current password is not right.' }

  const version = (u.session_version ?? 1) + 1
  const { error } = await supabase.from('app_users')
    .update({ password_hash: hashPassword(next), must_change_password: false, session_version: version })
    .eq('id', s.user.id)
  if (error) return { ok: false, message: 'Could not save. Try again.' }

  ;(await cookies()).set(COOKIE, staffToken(s.user.id, version), COOKIE_OPTS)
  await logActivity(s.user.username, 'password_changed', `${s.user.username} changed their password`)
  return { ok: true, message: 'Password changed ✓' }
}
