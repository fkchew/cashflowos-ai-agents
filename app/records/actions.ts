'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { actorName, logActivity, sessionFor } from '@/lib/auth'
import { FORMS, type Field } from '@/lib/fields'
import { tabForCategory } from '@/lib/perms'

export type SaveResult = { ok: boolean; message: string } | null

function readField(form: FormData, f: Field): string | number | null {
  const raw = String(form.get(f.key) ?? '').trim()
  if (f.type === 'number') {
    if (raw === '') return null
    const n = Number(raw.replace(/,/g, ''))
    return Number.isFinite(n) ? n : NaN
  }
  if (f.type === 'select' && f.options && raw && !f.options.includes(raw)) {
    // Allow keeping an existing non-standard value (sent back as-is), but cap length.
    return raw.slice(0, 40)
  }
  return raw === '' ? null : raw.slice(0, f.type === 'textarea' ? 2000 : 200)
}

// Add a new entry or save changes to an existing one. Needs EDIT on that tab.
export async function saveRecord(_prev: SaveResult, form: FormData): Promise<SaveResult> {
  const category = String(form.get('_category') ?? '')
  const spec = FORMS[category]
  const tab = tabForCategory(category)
  if (!spec || !tab) return { ok: false, message: 'Unknown tab.' }

  const session = await sessionFor(tab, 'edit')
  if (!session) return { ok: false, message: "You don't have permission to change this tab." }

  const idRaw = String(form.get('_id') ?? '')
  const id = idRaw ? Number(idRaw) : null

  let existing: any = null
  if (id) {
    const { data } = await supabase.from('records').select('*').eq('id', id).maybeSingle()
    if (!data || data.category !== category || data.archived_at) return { ok: false, message: 'That entry no longer exists.' }
    existing = data
  }

  const cols: Record<string, any> = {}
  const meta: Record<string, any> = { ...(existing?.meta ?? {}) }
  for (const f of spec.fields) {
    const v = readField(form, f)
    if (typeof v === 'number' && Number.isNaN(v)) return { ok: false, message: `"${f.label}" must be a number.` }
    if (f.required && (v === null || v === '')) return { ok: false, message: `Please fill in "${f.label}".` }
    const targets = [{ store: f.store, key: f.key }, ...(f.mirror ?? [])]
    for (const t of targets) {
      if (t.store === 'col') cols[t.key] = t.key === 'amount' ? (v ?? 0) : v
      else if (v === null) delete meta[t.key]
      else meta[t.key] = v
    }
  }
  if (cols.status === null) cols.status = spec.fields.find(f => f.key === 'status')?.options?.[0] ?? 'open'

  const who = actorName(session)
  const stamp = { updated_at: new Date().toISOString(), updated_by: who }
  let recordId = id
  if (id) {
    const { error } = await supabase.from('records').update({ ...cols, meta, ...stamp }).eq('id', id)
    if (error) return { ok: false, message: `Could not save: ${error.message}` }
    await logActivity(who, 'edited', `${who} edited ${spec.noun}: ${cols.title}`, id, { category })
  } else {
    const { data, error } = await supabase.from('records')
      .insert({ ...cols, meta, category, ...stamp }).select('id').single()
    if (error) return { ok: false, message: `Could not save: ${error.message}` }
    recordId = data.id
    await logActivity(who, 'created', `${who} added ${spec.noun}: ${cols.title}`, recordId, { category })
  }

  revalidatePath(spec.href)
  revalidatePath('/')
  redirect(`${spec.href}?saved=1`)
}

// Archive = hide everywhere (tabs, bot, morning brief). Admin can restore it.
export async function archiveRecord(_prev: SaveResult, form: FormData): Promise<SaveResult> {
  const id = Number(form.get('_id'))
  const { data: rec } = await supabase.from('records').select('id, title, category, archived_at').eq('id', id).maybeSingle()
  const tab = tabForCategory(rec?.category)
  const spec = rec ? FORMS[rec.category] : null
  if (!rec || !tab || !spec || rec.archived_at) return { ok: false, message: 'That entry no longer exists.' }

  const session = await sessionFor(tab, 'edit')
  if (!session) return { ok: false, message: "You don't have permission to change this tab." }

  const who = actorName(session)
  const { error } = await supabase.from('records')
    .update({ archived_at: new Date().toISOString(), archived_by: who }).eq('id', id)
  if (error) return { ok: false, message: `Could not archive: ${error.message}` }
  await logActivity(who, 'archived', `${who} archived ${spec.noun}: ${rec.title}`, id, { category: rec.category })

  revalidatePath(spec.href)
  revalidatePath('/')
  redirect(`${spec.href}?archived=1`)
}
