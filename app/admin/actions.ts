'use server'

import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { hashPassword, logActivity, sessionFor, tempPassword } from '@/lib/auth'
import { describePerms, sanitizePerms, type Perms } from '@/lib/perms'
import { FORMS } from '@/lib/fields'

// 🔒 Every action here is owner-only, checked on the server each time.
export type AdminResult = { ok: boolean; message: string; secret?: string } | null

const NOT_ADMIN: AdminResult = { ok: false, message: 'Only the owner can do this.' }
const USERNAME_RE = /^[a-z0-9._-]{3,30}$/

function permsFrom(form: FormData): Perms {
  const raw: Record<string, unknown> = {}
  for (const [k, v] of form.entries()) if (k.startsWith('perm_')) raw[k.slice(5)] = v
  return sanitizePerms(raw)
}
async function userById(id: number) {
  const { data } = await supabase.from('app_users').select('id, username, full_name, status, session_version').eq('id', id).maybeSingle()
  return data
}
const done = (message: string, secret?: string): AdminResult => {
  revalidatePath('/admin')
  return { ok: true, message, secret }
}

export async function approveUser(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const u = await userById(Number(form.get('id')))
  if (!u || u.status !== 'pending') return { ok: false, message: 'That request was already handled.' }
  const perms = permsFrom(form)
  const { error } = await supabase.from('app_users')
    .update({ status: 'active', perms, approved_at: new Date().toISOString() }).eq('id', u.id)
  if (error) return { ok: false, message: error.message }
  await logActivity('admin', 'approved_user', `Approved ${u.username} with ${describePerms(perms)}`, null, { user_id: u.id })
  return done(`Approved ${u.username}. They can sign in now.`)
}

export async function rejectUser(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const u = await userById(Number(form.get('id')))
  if (!u || u.status !== 'pending') return { ok: false, message: 'That request was already handled.' }
  await supabase.from('app_users').update({ status: 'rejected' }).eq('id', u.id)
  await logActivity('admin', 'rejected_user', `Rejected the account request from ${u.username}`, null, { user_id: u.id })
  return done(`Rejected ${u.username}.`)
}

export async function savePerms(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const u = await userById(Number(form.get('id')))
  if (!u) return { ok: false, message: 'User not found.' }
  const perms = permsFrom(form)
  await supabase.from('app_users').update({ perms }).eq('id', u.id)
  await logActivity('admin', 'changed_access', `Changed ${u.username}'s access to ${describePerms(perms)}`, null, { user_id: u.id })
  return done(`Saved. ${u.username} now has: ${describePerms(perms)}.`)
}

export async function setUserStatus(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const u = await userById(Number(form.get('id')))
  const to = String(form.get('to'))
  if (!u || !['active', 'disabled'].includes(to)) return { ok: false, message: 'User not found.' }
  // Bumping session_version signs them out everywhere immediately.
  await supabase.from('app_users').update({ status: to, session_version: (u.session_version ?? 1) + 1 }).eq('id', u.id)
  await logActivity('admin', to === 'active' ? 'enabled_user' : 'disabled_user',
    `${to === 'active' ? 'Re-enabled' : 'Disabled'} ${u.username}`, null, { user_id: u.id })
  return done(to === 'active' ? `${u.username} can sign in again.` : `${u.username} is switched off and signed out.`)
}

export async function resetPassword(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const u = await userById(Number(form.get('id')))
  if (!u) return { ok: false, message: 'User not found.' }
  const temp = tempPassword()
  await supabase.from('app_users').update({
    password_hash: hashPassword(temp), must_change_password: true,
    session_version: (u.session_version ?? 1) + 1, failed_logins: 0, locked_until: null,
  }).eq('id', u.id)
  await logActivity('admin', 'reset_password', `Reset ${u.username}'s password`, null, { user_id: u.id })
  return done(`New temporary password for ${u.username}. Give it to them; they must choose their own when they sign in.`, temp)
}

export async function createUser(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const username = String(form.get('username') ?? '').trim().toLowerCase()
  const fullName = String(form.get('full_name') ?? '').trim().slice(0, 80)
  const phone = String(form.get('phone') ?? '').trim().slice(0, 30)
  if (!USERNAME_RE.test(username)) return { ok: false, message: 'Username: 3–30 characters, letters, numbers, dot, dash or underscore.' }
  if (!fullName) return { ok: false, message: 'Please enter their full name.' }
  const perms = permsFrom(form)
  const temp = tempPassword()
  const { error } = await supabase.from('app_users').insert({
    username, full_name: fullName, phone: phone || null, password_hash: hashPassword(temp),
    status: 'active', perms, must_change_password: true, approved_at: new Date().toISOString(),
  })
  if (error) return { ok: false, message: error.code === '23505' ? 'That username is taken.' : error.message }
  await logActivity('admin', 'created_user', `Created ${username} with ${describePerms(perms)}`)
  return done(`Created ${username}. Give them this temporary password; they must choose their own when they sign in.`, temp)
}

export async function restoreRecord(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const id = Number(form.get('id'))
  const { data: r } = await supabase.from('records').select('id, title, category').eq('id', id).maybeSingle()
  if (!r) return { ok: false, message: 'Not found.' }
  await supabase.from('records').update({ archived_at: null, archived_by: null }).eq('id', id)
  await logActivity('admin', 'restored', `Restored ${FORMS[r.category]?.noun ?? 'entry'}: ${r.title}`, id)
  revalidatePath('/', 'layout')
  return done(`Restored "${r.title}".`)
}

export async function deleteRecord(_p: AdminResult, form: FormData): Promise<AdminResult> {
  if (!(await sessionFor('admin'))) return NOT_ADMIN
  const id = Number(form.get('id'))
  const { data: r } = await supabase.from('records').select('id, title, category, archived_at').eq('id', id).maybeSingle()
  // Only archived entries can be deleted for good, so nothing live disappears by accident.
  if (!r || !r.archived_at) return { ok: false, message: 'Only archived entries can be deleted.' }
  const { error } = await supabase.from('records').delete().eq('id', id)
  if (error) return { ok: false, message: `Could not delete: ${error.message}` }
  await logActivity('admin', 'deleted', `Permanently deleted ${FORMS[r.category]?.noun ?? 'entry'}: ${r.title}`, id)
  return done(`Deleted "${r.title}" for good.`)
}

/** Pull new/changed files from the Google Drive "Sales Data" folder right now. */
export async function syncDriveNow(_p: AdminResult, form: FormData): Promise<AdminResult> {
  const s = await sessionFor('admin')
  if (!s) return NOT_ADMIN
  const { syncDrive } = await import('@/lib/sales-sync')
  const r = await syncDrive({ force: form.get('force') === '1' })
  if (r.imported.length) {
    revalidatePath('/sales'); revalidatePath('/')
    await logActivity('admin', 'drive_sync', `Drive sync: ${r.message}`)
  }
  revalidatePath('/admin')
  const detail = [...r.imported.map(f => `✅ ${f.name}`), ...r.errors.map(f => `⚠️ ${f.name}: ${f.note}`)].join(' · ')
  return { ok: r.ok, message: r.message + (detail ? ` — ${detail}` : '') }
}
