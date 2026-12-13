// The agent registry — the ONE place the app learns which robots exist.
//
// Two exports:
//   • AGENTS    — metadata for the "AI Employees" tab (label, emoji, autonomy note).
//   • EXECUTORS — the deterministic run() for each agent. 🔒 These are what
//                 actually write rows / file docs. The HITL engine (lib/actions.ts)
//                 calls EXECUTORS[agent_key] AFTER a proposal is approved (or on
//                 the 🟢 autopilot path). Right now they are safe stubs — Phase B
//                 (HITL) and Phase C (Vault/Expense) fill in the real bodies.
//
// 👉 To add YOUR OWN agent: copy agents/_template into agents/<name>, fill the 4
//    knobs, then add ONE line to AGENTS below (and one to EXECUTORS if it acts).

export type AgentMeta = {
  key: string
  label: string
  emoji: string
  autonomyNote: string   // one line describing where its 🟢/🟡 dial sits
}

// Order here = order shown on the AI Employees tab.
export const AGENTS: AgentMeta[] = [
  // ---- Ships wired ----
  {
    key: 'vault',
    label: 'The Vault',
    emoji: '📸',
    autonomyNote: 'Photo in → files the receipt/doc. 🟢 auto-files small ones, 🟡 asks on big or unclear ones.',
  },
  {
    key: 'expense',
    label: 'Expense Filer',
    emoji: '🧾',
    autonomyNote: '🟢 auto-files spend at or under the threshold, 🟡 asks first above it (the autonomy dial).',
  },
  {
    key: 'jarvis',
    label: 'Jarvis',
    emoji: '🤖',
    autonomyNote: 'Read-only Q&A over your numbers on Telegram. Answers only — never acts on money.',
  },
  {
    key: 'quotation',
    label: 'Quotation Agent',
    emoji: '📄',
    autonomyNote:
      '🟢 Drafts quotes from your pasted WhatsApp/email + your prices. 🟡 Every quote, discount and follow-up waits for your ✅. PDF goes to YOU, never the customer.',
  },
  // ---- Gallery placeholders (fill from agents/gallery/*.md; all DRAFT-only) ----
  {
    key: 'overdue-invoice',
    label: 'Overdue-Invoice Chaser',
    emoji: '💸',
    autonomyNote: '🟡 Daily: drafts a chase for invoices unpaid > 7 days. You send it.',
  },
  {
    key: 'cold-lead',
    label: 'Cold-Lead Follow-up',
    emoji: '🎯',
    autonomyNote: '🟡 Daily: drafts a nudge for leads quiet > 3 days. You send it.',
  },
  {
    key: 'content',
    label: 'Content Agent',
    emoji: '📣',
    autonomyNote:
      '🟢 Drafts XHS (中文) + FB/IG (中文 + BM) posts from your photo/idea; Monday 7-post plan. 🟡 Every post waits for your ✅. Never posts, never mentions prices.',
  },
  {
    key: 'leave-claim',
    label: 'Leave / Claim Approval',
    emoji: '🗂️',
    autonomyNote: '🟡 On submit: always asks — HR sign-off never runs on its own.',
  },
  {
    key: 'renewal-nudge',
    label: 'Renewal Nudge',
    emoji: '🔁',
    autonomyNote: '🟡 Daily: drafts a reminder for policies/subscriptions expiring within 30 days.',
  },
  {
    key: 'viewing-followup',
    label: 'Viewing Follow-up',
    emoji: '🏠',
    autonomyNote: '🟡 After a viewing: drafts the follow-up. You send it.',
  },
]

// ------------------------------------------------------------
// EXECUTORS — deterministic, idempotent action runners.
//
// 🔒 Don't edit the CALL SHAPE — the HITL engine depends on it:
//    (payload) => Promise<any>   (the returned value is stored as the audit result)
//
// An executor is the ONLY thing that can actually "do" the action. It runs exactly
// ONCE, AFTER a YES or the 🟢 autopilot claim (the CAS in lib/actions.ts guarantees
// once-only). It is deterministic: same payload in → same rows out. Nothing in here
// sends to a customer, moves money, or deletes a row — the 🔴 NEVER-zone code
// simply does not live here. That's the whole safety guarantee.
//
// Two executor shapes ship:
//   • fileReceipt — writes a records row (+ a vault_files row when a photo was
//     uploaded) for the Vault/Expense agents.
//   • draftOnly   — hands back a DRAFT for a human to send (the gallery agents).
//     Note: no network call, nothing leaves the building.
// ------------------------------------------------------------
import { supabase, supabaseConfigured } from '@/lib/supabase'
import { logRun } from '@/lib/runs'
import { sendDocument } from '@/lib/telegram'
import {
  type QuoteData,
  quoteNo,
  renderQuotePdf,
  rm2,
  todayMYT,
  addDays,
  QUOTE_VALID_DAYS,
  QUOTE_DEPOSIT_PCT,
  QUOTE_FOLLOWUP_DAYS,
} from '@/lib/quotes'
import { jarvisName } from '@/jarvis/config'
import { sendMessage } from '@/lib/telegram'
import { type PostCaptions, captionsFull, writeWeeklyPlan, WEEKLY_POSTS } from '@/lib/content-agent'

export type Executor = (payload: any) => Promise<any>

// ---- fileReceipt: the Vault/Expense write ----------------------------------
// Files a receipt/doc into the ONE `records` table. A receipt with a real amount
// becomes a `cash_out` row (money going out); anything else becomes a `doc`. If the
// payload carries a photo's sha256, we also write the `vault_files` row and link it
// back — the sha256 UNIQUE constraint makes that write idempotent (same photo twice
// = same hash = no duplicate). The returned result includes `record_id` so /undo
// can post a reversal later.
async function fileReceipt(agentKey: string, payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured — cannot file this yet.')

  const kind = String(payload?.kind || 'receipt').toLowerCase()
  const rawAmount = Number(payload?.amount)
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 0
  const isExpense = kind !== 'doc' && amount > 0
  const merchant = (payload?.merchant || '').toString().trim()
  const catCol = isExpense ? 'cash_out' : 'doc'
  const label = payload?.category || (isExpense ? 'expense' : 'document')
  const title = isExpense
    ? `${merchant || 'Receipt'} — ${label}`
    : `${merchant || payload?.title || 'Document'}`

  // 1) The business-spine row.
  const { data: recRows, error: recErr } = await supabase
    .from('records')
    .insert({
      title,
      status: 'filed',
      amount: isExpense ? amount : 0,
      category: catCol,
      due_date: payload?.date || null,
      notes: payload?.note || (payload?.auto ? 'Auto-filed by the Vault 🤖' : 'Filed by the Vault 🤖'),
      meta: {
        merchant: merchant || undefined,
        category: payload?.category || undefined,
        auto_filed: !!payload?.auto,
        source: 'vault',
        sha256: payload?.sha256 || undefined,
      },
    })
    .select()
  if (recErr) throw new Error(`could not file the record: ${recErr.message}`)
  const recordId = recRows?.[0]?.id ?? null

  // 2) The vault_files row (only when a photo/document was actually uploaded).
  //    Idempotent via the sha256 UNIQUE constraint — a replayed file is ignored.
  let vaultFiled = false
  if (payload?.sha256) {
    const { data: vfRows, error: vfErr } = await supabase
      .from('vault_files')
      .upsert(
        {
          sha256: payload.sha256,
          storage_path: payload.storage_path || null,
          mime: payload.mime || null,
          size_bytes: payload.size_bytes ?? null,
          uploaded_by_chat_id: payload.uploaded_by_chat_id ?? null,
          record_id: recordId,
        },
        { onConflict: 'sha256', ignoreDuplicates: true },
      )
      .select()
    if (vfErr) console.error('[CFO] vault_files write failed:', vfErr.message)
    vaultFiled = !!(vfRows && vfRows.length)
  }

  const result = {
    kind: catCol === 'cash_out' ? 'expense' : 'doc',
    record_id: recordId,
    title,
    amount: isExpense ? amount : 0,
    category: label,
    vault_filed: vaultFiled,
    filed_at: new Date().toISOString(),
  }
  await logRun(agentKey, 'ok', result)
  return result
}

// ---- writeRecord: the bot ACTION-tool write (V2) ---------------------------
// The Jarvis action tools (add task / add lead / log cash-in / mark invoice paid /
// update lead stage) all funnel through here — AFTER a 🟡 approval or a 🟢 autopilot
// claim (the CAS in lib/actions.ts guarantees once-only). Two shapes:
//   • op:'insert' → writes a new `records` row and returns record_id (so /undo can
//     post a reversal exactly like a filed receipt).
//   • op:'update' → flips a status (+ optional meta) on an existing row (mark paid,
//     move a lead stage). Idempotent: setting an already-'paid' row to 'paid' is a
//     no-op net change.
// Nothing here sends a message, moves money, or deletes — the 🔴 NEVER zone does not
// live here, same guarantee as fileReceipt/draftOnly.
async function writeRecord(agentKey: string, payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured — cannot write this yet.')
  const op = String(payload?.op || 'insert')

  if (op === 'update') {
    const recordId = Number(payload?.record_id)
    if (!Number.isFinite(recordId)) throw new Error('update needs a numeric record_id')
    const patch: Record<string, any> = {}
    if (payload?.status != null) patch.status = String(payload.status)
    if (payload?.meta && typeof payload.meta === 'object') patch.meta = payload.meta
    if (Object.keys(patch).length === 0) throw new Error('nothing to update')
    const { data, error } = await supabase.from('records').update(patch).eq('id', recordId).select()
    if (error) throw new Error(`could not update the record: ${error.message}`)
    const row = data?.[0]
    if (!row) throw new Error(`no record #${recordId} to update`)
    const result = {
      kind: 'record_updated',
      record_id: recordId,
      title: row.title,
      status: row.status,
      category: row.category,
    }
    await logRun(agentKey, 'ok', result)
    return result
  }

  // op:'insert' — a new business row (task / lead / cash_in).
  const title = String(payload?.title || '').trim() || 'Untitled'
  const category = String(payload?.category || 'task')
  const rawAmount = Number(payload?.amount)
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 0
  const { data, error } = await supabase
    .from('records')
    .insert({
      title,
      status: String(payload?.status || 'open'),
      amount,
      category,
      due_date: payload?.due_date || null,
      notes: payload?.note || 'Added via Jarvis 🤖',
      meta: { ...(payload?.meta || {}), source: 'jarvis' },
    })
    .select()
  if (error) throw new Error(`could not add the ${category}: ${error.message}`)
  const recordId = data?.[0]?.id ?? null
  const result = { kind: 'record_created', record_id: recordId, title, category, amount }
  await logRun(agentKey, 'ok', result)
  return result
}

// ---- draftOnly: the gallery agents ----------------------------------------
// Produces a DRAFT the human reads and sends. There is deliberately no send here —
// customer-facing messages are 🔴 NEVER-zone. Returns the draft; logs the run.
async function draftOnly(agentKey: string, payload: any): Promise<any> {
  const result = {
    kind: 'draft' as const,
    channel: payload?.channel || 'manual',
    text: (payload?.text || '').toString().trim() || '(no draft text was provided)',
    ready_to_send: false as const, // always false — the robot never sends. You do.
    drafted_at: new Date().toISOString(),
  }
  await logRun(agentKey, 'ok', { drafted: true, channel: result.channel })
  return result
}

// ---- The Quotation agent (agents/quotation/README.md) ----------------------
// Three steps, each its own executor so each passes the CAS/approval funnel:
//   quote-draft    🟢 saves the DRAFT quote row (status 'draft'). Nothing leaves.
//   quote-finalise 🟡 runs ONLY after your ✅: stamps it 'quoted', builds the PDF
//                  from the exact snapshot you approved, and sends it to YOUR chat.
//   quote-accepted 🟢 marks it 'accepted' + adds a "schedule delivery" task.
// No executor here messages a customer, takes money, invoices, or deletes.
async function quoteDraft(payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured — cannot save the quote yet.')
  const q = payload?.quote as QuoteData
  if (!q?.customer || !Array.isArray(q?.items)) throw new Error('quote payload is missing its data')
  const { data, error } = await supabase
    .from('records')
    .insert({
      title: `Quote — ${q.customer}`,
      status: 'draft',
      amount: q.total,
      category: 'quote',
      notes: `Draft quotation from ${q.source || 'Telegram'} — waiting for your approval`,
      meta: { ...q, customer: q.customer, source: 'quotation-agent', enquiry_from: q.source || undefined },
    })
    .select()
  if (error) throw new Error(`could not save the draft quote: ${error.message}`)
  const id = data?.[0]?.id as number
  const no = quoteNo(id)
  await supabase
    .from('records')
    .update({ title: `Quote ${no} — ${q.customer}`, meta: { ...data![0].meta, quote_no: no } })
    .eq('id', id)
  const result = { kind: 'quote_draft', record_id: id, quote_no: no, customer: q.customer, total: q.total }
  await logRun('quotation', 'ok', { step: 'draft', ...result })
  return result
}

async function quoteFinalise(payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured.')
  const recordId = Number(payload?.record_id)
  const snap = payload?.quote as QuoteData
  if (!Number.isFinite(recordId) || !snap) throw new Error('finalise needs the quote record and its snapshot')
  const issued = todayMYT()
  const validUntil = addDays(issued, snap.valid_days || QUOTE_VALID_DAYS)
  const no = quoteNo(recordId)
  const final: QuoteData = { ...snap, quote_no: no, issued_on: issued, valid_until: validUntil }

  const { data, error } = await supabase
    .from('records')
    .update({
      title: `Quote ${no} — ${final.customer}`,
      status: 'quoted',
      amount: final.total,
      due_date: validUntil,
      notes: `Quotation approved ${issued} — valid until ${validUntil}`,
      meta: { ...final, source: 'quotation-agent', finalised_at: new Date().toISOString() },
    })
    .eq('id', recordId)
    .eq('status', 'draft') // only a draft can be finalised — once
    .select()
  if (error) throw new Error(`could not finalise the quote: ${error.message}`)
  if (!data?.length) throw new Error(`quote ${no} is no longer a draft — nothing changed`)

  // A revision replaces an older quote: mark the old one superseded (never deleted).
  const replaces = Number(payload?.replaces_record_id)
  if (Number.isFinite(replaces) && replaces > 0) {
    await supabase.from('records').update({ status: 'superseded' }).eq('id', replaces).eq('category', 'quote')
  }

  // The PDF goes to the OWNER's chat only — you forward it to the customer.
  let pdfSent = false
  if (payload?.chat_id) {
    const pdf = await renderQuotePdf(final)
    pdfSent = await sendDocument(
      payload.chat_id,
      pdf,
      `${no} ${final.customer}.pdf`.replace(/[\\/:*?"<>|]/g, ''),
      `📄 <b>${no}</b> · ${final.customer} · <b>${rm2(final.total)}</b>\nValid until ${validUntil}. Forward this to your customer — I haven't sent it to anyone.`,
    )
  }
  const result = { kind: 'quote_final', record_id: recordId, quote_no: no, customer: final.customer, total: final.total, valid_until: validUntil, pdf_sent: pdfSent }
  await logRun('quotation', 'ok', { step: 'finalise', ...result })
  return result
}

async function quoteAccepted(payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured.')
  const recordId = Number(payload?.record_id)
  const { data, error } = await supabase
    .from('records')
    .update({ status: 'accepted' })
    .eq('id', recordId)
    .eq('category', 'quote')
    .select()
  if (error) throw new Error(`could not mark the quote accepted: ${error.message}`)
  const qrow = data?.[0]
  if (!qrow) throw new Error(`no quote #${recordId}`)
  const no = qrow.meta?.quote_no || quoteNo(recordId)
  const customer = qrow.meta?.customer || qrow.title
  const title = `Schedule delivery — ${customer} (${no})`
  const { data: t, error: tErr } = await supabase
    .from('records')
    .insert({
      title,
      status: 'open',
      amount: 0,
      category: 'task',
      notes: `Quote ${no} accepted (${rm2(Number(qrow.amount))}). Collect the ${qrow.meta?.deposit_pct ?? QUOTE_DEPOSIT_PCT}% deposit, then book delivery & installation.`,
      meta: { source: 'quotation-agent', quote_record_id: recordId, customer },
    })
    .select()
  if (tErr) throw new Error(`could not add the delivery task: ${tErr.message}`)
  const result = { kind: 'quote_accepted', record_id: t?.[0]?.id ?? null, quote_record_id: recordId, quote_no: no, task: title }
  await logRun('quotation', 'ok', { step: 'accepted', ...result })
  return result
}

async function quoteFollowup(payload: any): Promise<any> {
  const result = {
    kind: 'quote_followup' as const,
    channel: payload?.channel || 'whatsapp',
    quote_no: payload?.quote_no,
    text: String(payload?.text || '').trim(),
    ready_to_send: false as const, // you send it — the robot never does
    drafted_at: new Date().toISOString(),
  }
  await logRun('quotation', 'ok', { step: 'followup-draft', quote_no: result.quote_no })
  return result
}

// ---- The Content agent (agents/content/README.md) --------------------------
//   content-draft      🟢 saves/updates a DRAFT post in the Content tab. Nothing leaves.
//   content-approve    🟡 only after your ✅: marks it 'scheduled' and sends the
//                      copy-ready captions to YOUR chat. You post — there is no
//                      posting code anywhere.
//   content-posted     🟢 you said you posted it → status 'posted'.
//   content-reschedule 🟡 move a post to another date, or skip it.
//   content-plan       🟢 Monday: 7 post ideas saved as drafts + sent to you.
async function contentDraft(payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured.')
  const c = payload?.captions as PostCaptions
  if (!c?.xhs) throw new Error('post payload is missing its captions')
  const meta = {
    platform: 'Xiaohongshu, Facebook, Instagram',
    format: 'post',
    stage: 'draft',
    captions: c,
    idea: payload?.idea || undefined,
    flags: payload?.flags?.length ? payload.flags : undefined,
    has_photo: !!payload?.has_photo || undefined,
    source: 'content-agent',
  }
  let id: number
  if (payload?.record_id) {
    const { data, error } = await supabase
      .from('records')
      .update({ title: c.title, due_date: payload.date || null, meta: { ...(payload.prev_meta || {}), ...meta } })
      .eq('id', Number(payload.record_id))
      .eq('status', 'draft')
      .select()
    if (error) throw new Error(`could not update the draft post: ${error.message}`)
    if (!data?.length) throw new Error('that post is no longer a draft')
    id = data[0].id
  } else {
    const { data, error } = await supabase
      .from('records')
      .insert({ title: c.title, status: 'draft', amount: 0, category: 'content', due_date: payload?.date || null, notes: 'Drafted by the Content Agent — waiting for your ✅', meta })
      .select()
    if (error) throw new Error(`could not save the draft post: ${error.message}`)
    id = data![0].id
  }
  const result = { kind: 'content_draft', record_id: id, title: c.title }
  await logRun('content', 'ok', { step: 'draft', ...result })
  return result
}

async function contentApprove(payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured.')
  const id = Number(payload?.record_id)
  const c = payload?.captions as PostCaptions
  // An older card for a post you've since rewritten must not schedule stale text.
  const { data: cur } = await supabase.from('records').select('meta,status').eq('id', id).single()
  if (cur && JSON.stringify(cur.meta?.captions) !== JSON.stringify(c)) {
    throw new Error('this card is out of date — the post was rewritten. Use the newest card.')
  }
  const { data, error } = await supabase
    .from('records')
    .update({
      status: 'scheduled',
      due_date: payload?.date || null,
      notes: `Approved ${new Date().toISOString().slice(0, 10)} — post it yourself on XHS / Facebook / Instagram`,
      meta: { ...(cur?.meta || payload?.prev_meta || {}), captions: c, stage: 'approved', approved_at: new Date().toISOString() },
    })
    .eq('id', id)
    .eq('status', 'draft')
    .select()
  if (error) throw new Error(`could not schedule the post: ${error.message}`)
  if (!data?.length) throw new Error('that post is no longer a draft — nothing changed')
  // The copy-ready text goes to the OWNER only.
  if (payload?.chat_id) {
    await sendMessage(payload.chat_id, `📋 <b>Copy &amp; post</b> — "${c.title}" for ${payload.date || 'today'}. Long-press each message to copy:`)
    for (const block of captionsFull(c)) await sendMessage(payload.chat_id, block)
    await sendMessage(payload.chat_id, `When it's up, tell me "posted ${c.title}" and I'll mark it posted.`)
  }
  const result = { kind: 'content_scheduled', record_id: id, title: c.title, date: payload?.date || null }
  await logRun('content', 'ok', { step: 'approved', ...result })
  return result
}

async function contentPosted(payload: any): Promise<any> {
  const id = Number(payload?.record_id)
  const { data, error } = await supabase.from('records').update({ status: 'posted' }).eq('id', id).eq('category', 'content').select()
  if (error) throw new Error(`could not mark it posted: ${error.message}`)
  if (!data?.length) throw new Error(`no post #${id}`)
  const result = { kind: 'record_updated', record_id: id, title: data[0].title, status: 'posted', category: 'content' }
  await logRun('content', 'ok', { step: 'posted', record_id: id })
  return result
}

async function contentReschedule(payload: any): Promise<any> {
  const id = Number(payload?.record_id)
  const patch: Record<string, any> = payload?.skip ? { status: 'skipped' } : { due_date: payload?.date }
  const { data, error } = await supabase.from('records').update(patch).eq('id', id).eq('category', 'content').select()
  if (error) throw new Error(`could not update the plan: ${error.message}`)
  if (!data?.length) throw new Error(`no post #${id}`)
  const result = { kind: 'record_updated', record_id: id, title: data[0].title, status: payload?.skip ? 'skipped' : `moved to ${payload?.date}`, category: 'content' }
  await logRun('content', 'ok', { step: payload?.skip ? 'skipped' : 'moved', record_id: id })
  return result
}

async function contentPlan(payload: any): Promise<any> {
  if (!supabaseConfigured) throw new Error('Supabase not configured.')
  const monday = String(payload?.monday || todayMYT())
  const { data: rows } = await supabase.from('records').select('*').eq('category', 'content').order('created_at', { ascending: false }).limit(30)
  const ideas = await writeWeeklyPlan(monday, (rows ?? []) as any)
  const { error } = await supabase.from('records').insert(
    ideas.map(i => ({
      title: i.topic,
      status: 'draft',
      amount: 0,
      category: 'content',
      due_date: i.date,
      notes: `Plan idea — ${i.angle}`,
      meta: { platform: i.platforms, format: 'post', stage: 'idea', topic: i.topic, angle: i.angle, photo_to_take: i.photo, source: 'content-agent', week_of: monday },
    })),
  )
  if (error) throw new Error(`could not save the plan: ${error.message}`)
  const owner = payload?.chat_id || process.env.OWNER_CHAT_ID?.trim()
  if (owner) {
    const dayName = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-MY', { weekday: 'short', timeZone: 'UTC' })
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    await sendMessage(
      owner,
      `📅 <b>This week's ${ideas.length} posts</b> (saved as ideas in your Content tab):\n\n` +
        ideas.map((i, n) => `<b>${n + 1}. ${dayName(i.date)} ${i.date.slice(5)}</b> · ${esc(i.topic)}\n   ${esc(i.angle)}\n   📷 ${esc(i.photo)}`).join('\n\n') +
        `\n\nSend me the photo captioned <code>post 1</code> (or just say "write post 3") and I'll draft the captions.`,
    )
  }
  const result = { kind: 'content_plan', monday, count: ideas.length }
  await logRun('content', 'ok', { step: 'weekly-plan', ...result })
  return result
}

export const EXECUTORS: Record<string, Executor> = {
  // The Content agent — draft 🟢, approve 🟡 (captions to the owner only), posted 🟢,
  // reschedule 🟡, Monday plan 🟢.
  'content-draft': contentDraft,
  'content-approve': contentApprove,
  'content-posted': contentPosted,
  'content-reschedule': contentReschedule,
  'content-plan': contentPlan,
  // The Quotation agent — draft 🟢, finalise 🟡 (PDF to the owner only), accepted 🟢,
  // follow-up 🟡 draft-only.
  'quote-draft': quoteDraft,
  'quote-finalise': quoteFinalise,
  'quote-accepted': quoteAccepted,
  'quote-followup': quoteFollowup,
  // The two that write money/docs (Vault = the photo pipeline, Expense = its
  // threshold specialisation). Both file into the ONE records table.
  vault: (p) => fileReceipt('vault', p),
  expense: (p) => fileReceipt('expense', p),
  // The Jarvis bot ACTION tools (V2) — all write through writeRecord, all pass the
  // same CAS/approval funnel. 🟢 add-task/add-lead autopilot; 🟡 the rest ask first.
  'add-task': (p) => writeRecord('add-task', p),
  'add-lead': (p) => writeRecord('add-lead', p),
  'log-cash-in': (p) => writeRecord('log-cash-in', p),
  'mark-paid': (p) => writeRecord('mark-paid', p),
  'lead-status': (p) => writeRecord('lead-status', p),
  // The gallery agents — all DRAFT-only (a human sends).
  'overdue-invoice': (p) => draftOnly('overdue-invoice', p),
  'cold-lead': (p) => draftOnly('cold-lead', p),
  'content-approval': (p) => draftOnly('content-approval', p),
  'leave-claim': (p) => draftOnly('leave-claim', p),
  'renewal-nudge': (p) => draftOnly('renewal-nudge', p),
  'viewing-followup': (p) => draftOnly('viewing-followup', p),
}

// ============================================================
// SCHEDULED CHECKS — the 'daily' agents the merged cron (/api/cron-daily) sweeps.
//
// 🔒 Don't edit the SHAPE. A scheduled agent's check() reads today's rows and
// returns a list of proposals to CREATE — it NEVER executes anything itself
// (scheduled agents still pass through the 🟡 ASK zone; the human decides). The
// cron calls propose() for each, so a stable idempotency_key (keyed by row + day)
// means re-running the cron never duplicates a proposal.
//
// 👉 To make YOUR daily agent run in the cron: add ONE entry here whose `key`
//    matches an EXECUTORS key above. Everything else (create → surface → approve →
//    execute-once → audit) is already wired.
// ============================================================
import type { Rec } from '@/lib/records'
import { rm } from '@/lib/records'

// `auto: true` = this one is 🟢 graduated (autopilot: run it, then just tell me).
// Omitted/false = 🟡 ask first (the safe default every agent starts on).
export type ProposalDraft = { idempotencyKey: string; payload: any; text: string; auto?: boolean }
export type ScheduledCheck = {
  key: string
  label: string
  check: (rows: Rec[], today: string) => ProposalDraft[]
}

// Whole days between a due date and today (positive = overdue).
function daysPast(due: string | null, today: string): number {
  if (!due) return 0
  return Math.floor((Date.parse(today) - Date.parse(due)) / 86_400_000)
}

// Finance · Overdue-Invoice Chaser (the worked example): unpaid cash_in more than
// 7 days past due → draft a chase for the owner to send. DRAFT only — never sends.
const overdueInvoiceCheck: ScheduledCheck = {
  key: 'overdue-invoice',
  label: 'Overdue-Invoice Chaser',
  check: (rows, today) =>
    rows
      .filter(
        (r) =>
          r.category === 'cash_in' &&
          (r.status || '').toLowerCase() !== 'paid' &&
          r.due_date &&
          daysPast(r.due_date, today) > 7,
      )
      .map((r) => {
        const late = daysPast(r.due_date, today)
        const who = (r.meta?.customer as string) || r.title
        return {
          idempotencyKey: `overdue-invoice:${r.id}:${today}`,
          payload: {
            row_id: r.id,
            channel: 'whatsapp',
            text:
              `Hi ${who}, a friendly reminder that ${rm(r.amount)} for "${r.title}" is now ` +
              `${late} days past due. Could you let me know when it'll be settled? Thank you!`,
          },
          text: `💸 Overdue: <b>${r.title}</b> (${rm(r.amount)}, ${late}d late). Draft a chase for you to send?`,
        }
      }),
}

// Sales · Quotation follow-up: a quote you approved (status 'quoted') with no
// answer after QUOTE_FOLLOWUP_DAYS days → draft a polite WhatsApp nudge for YOU to
// send. 🟡 ask-first + draft-only. Proposed ONCE per quote (stable key), so it
// never nags you daily. Mark the quote accepted and it stops.
const quoteFollowupCheck: ScheduledCheck = {
  key: 'quote-followup',
  label: 'Quotation follow-up',
  check: (rows, today) =>
    rows
      .filter(
        r =>
          r.category === 'quote' &&
          (r.status || '').toLowerCase() === 'quoted' &&
          r.meta?.issued_on &&
          daysPast(r.meta.issued_on, today) >= QUOTE_FOLLOWUP_DAYS,
      )
      .map(r => {
        const no = r.meta?.quote_no || r.title
        const who = r.meta?.customer || 'there'
        const ago = daysPast(r.meta.issued_on, today)
        const expired = r.meta?.valid_until && r.meta.valid_until < today
        return {
          idempotencyKey: `quote-followup:${r.id}`,
          payload: {
            row_id: r.id,
            quote_no: no,
            channel: 'whatsapp',
            text:
              `Hi ${who}, just following up on our quotation ${no} (${rm2(r.amount)}) sent on ${r.meta.issued_on}. ` +
              (expired
                ? `The quote has passed its validity date, but I'm happy to refresh it for you. `
                : `It's valid until ${r.meta.valid_until}. `) +
              `Any questions, or anything you'd like to adjust? Thank you! — ${jarvisName()}`,
          },
          text:
            `📄 No reply yet on <b>${no}</b> for ${who} (${rm2(r.amount)}, sent ${ago} days ago). ` +
            `Draft a WhatsApp follow-up for you to send?`,
        }
      }),
}

// Marketing · Content Agent weekly plan: every MONDAY (Malaysia date — so it doesn't
// matter which morning job calls this), 🟢 autopilot: write the week's post ideas,
// save them as drafts and send you the list. Keyed by date → once per Monday.
const contentPlanCheck: ScheduledCheck = {
  key: 'content-plan',
  label: 'Content Agent — weekly plan',
  check: () => {
    const myt = todayMYT()
    if (new Date(myt + 'T00:00:00Z').getUTCDay() !== 1) return []
    return [
      {
        idempotencyKey: `content-plan:${myt}`,
        payload: { monday: myt, idempotencyKey: `content-plan:${myt}` },
        text: `📅 This week's ${WEEKLY_POSTS} post ideas are in your Content tab (list sent above).`,
        auto: true,
      },
    ]
  },
}

export const SCHEDULED: ScheduledCheck[] = [overdueInvoiceCheck, quoteFollowupCheck, contentPlanCheck]
