'use server'

import { supabase, supabaseConfigured } from '@/lib/supabase'
import { hashPassword, logActivity } from '@/lib/auth'
import { sendMessage } from '@/lib/telegram'

export type SignupResult = { ok: boolean; message: string } | null

const USERNAME_RE = /^[a-z0-9._-]{3,30}$/
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Anyone with the link can REQUEST an account. It starts as 'pending' and can't
// sign in until the owner approves it in the Admin tab (and ticks its tabs).
export async function requestAccount(_prev: SignupResult, form: FormData): Promise<SignupResult> {
  if (!supabaseConfigured) return { ok: false, message: 'The app is not connected to its database yet.' }

  const username = String(form.get('username') ?? '').trim().toLowerCase()
  const password = String(form.get('password') ?? '')
  const confirm = String(form.get('confirm') ?? '')
  const fullName = String(form.get('full_name') ?? '').trim().slice(0, 80)
  const phone = String(form.get('phone') ?? '').trim().slice(0, 30)

  if (!USERNAME_RE.test(username)) {
    return { ok: false, message: 'Username must be 3–30 characters: letters, numbers, dot, dash or underscore. No spaces.' }
  }
  if (password.length < 8) return { ok: false, message: 'Password must be at least 8 characters.' }
  if (password !== confirm) return { ok: false, message: "The two passwords don't match." }
  if (!fullName) return { ok: false, message: 'Please enter your full name.' }
  if (!/^[0-9+\-\s()]{7,30}$/.test(phone)) return { ok: false, message: 'Please enter a valid phone number.' }

  const { error } = await supabase.from('app_users').insert({
    username, password_hash: hashPassword(password), full_name: fullName, phone, status: 'pending',
  })
  if (error) {
    if (error.code === '23505') return { ok: false, message: 'That username is taken. Pick another one.' }
    console.error('[CFO] signup failed:', error.message)
    return { ok: false, message: 'Could not save your request. Try again in a minute.' }
  }

  await logActivity(username, 'signup', `${fullName} (${username}) requested an account`)
  const owner = process.env.OWNER_CHAT_ID
  if (owner) {
    await sendMessage(owner,
      `🙋 <b>New account request</b>\n${esc(fullName)} (<code>${esc(username)}</code>) · ${esc(phone)}\n` +
      `Approve and choose their tabs in the Admin tab of the app.`)
  }
  return { ok: true, message: "Request sent! You'll be able to sign in once the owner approves it." }
}
