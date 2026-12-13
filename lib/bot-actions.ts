import 'server-only'
import { randomUUID } from 'crypto'
import type { Rec } from './records'
import { rm } from './records'
import { runAutopilot, proposeAndNotify } from './actions'
import { buildQuote, quotePreview, matchQuotes, renderQuotePdf, rm2, type QuoteData } from './quotes'
import { sendDocument } from './telegram'
import { matchPosts } from './content-agent'
import { createPostAndAsk } from './content-flow'

// 🔒 Don't edit — this keeps your robot safe.
// The Jarvis bot's WRITE hands (V2). Where lib/bot-tools.ts only READS, these
// tools ACT — but every one of them goes through the SAME approval engine the
// photo pipeline uses (lib/actions.ts), so the autonomy dial applies exactly:
//   🟢 small + reversible (add a task/lead, a small expense) → autopilot: it runs
//      once, then tells you, with a /undo escape hatch.
//   🟡 money / pipeline truth (log income, mark an invoice paid, move a lead,
//      a big expense) → propose: Approve/Reject buttons go to Telegram; nothing
//      happens until you tap ✅.
//   🔴 message a customer / move money / delete → NOT a tool. It does not exist.
// Nothing here writes a row directly — it all funnels through runAutopilot /
// proposeAndNotify, which is the only once-only execution path.

// The tool schemas handed to Claude alongside the read tools. Claude picks one
// when the owner asks to add/log/mark/update something.
export const BOT_ACTION_TOOLS = [
  {
    name: 'log_expense',
    description:
      'Record a business expense (cash out) from what the owner typed (no photo). At or under the ' +
      'auto-file threshold it files itself (🟢, undoable); over it, it asks the owner to approve (🟡). ' +
      'Use for "log RM45 Grab", "I spent 1200 on Facebook ads".',
    input_schema: {
      type: 'object' as const,
      properties: {
        merchant: { type: 'string', description: 'Who it was paid to (Grab, Adobe, Maybank…).' },
        amount: { type: 'number', description: 'Amount in RM.' },
        category: { type: 'string', description: 'Optional label (Meals, Software, Ads…).' },
      },
      required: ['merchant', 'amount'],
    },
  },
  {
    name: 'add_task',
    description:
      'Add an open task/to-do. Reversible, so it just does it (🟢) and gives an /undo. ' +
      'Use for "add task: chase supplier Friday", "remind me to call the printer".',
    input_schema: {
      type: 'object' as const,
      properties: {
        title: { type: 'string', description: 'What the task is.' },
        due_date: { type: 'string', description: 'Optional YYYY-MM-DD deadline.' },
        owner: { type: 'string', description: 'Optional person responsible.' },
      },
      required: ['title'],
    },
  },
  {
    name: 'add_lead',
    description:
      'Add a new lead to the pipeline. Reversible, so it just does it (🟢) with an /undo. ' +
      'Use for "add lead Angela, RM8000, ig", "new lead: Koperasi ABC".',
    input_schema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Lead / person / company name.' },
        value: { type: 'number', description: 'Optional deal value in RM.' },
        stage: {
          type: 'string',
          enum: ['new', 'contacted', 'appointment', 'closed', 'nurture'],
          description: 'Optional starting stage. Default new.',
        },
        source: { type: 'string', description: 'Optional where it came from (ig, referral, ad).' },
      },
      required: ['name'],
    },
  },
  {
    name: 'log_cash_in',
    description:
      'Record money coming IN / an invoice raised. Because it changes the money picture it always ' +
      'asks first (🟡 Approve). Use for "log RM5000 from Koochester", "invoice ABC 3200".',
    input_schema: {
      type: 'object' as const,
      properties: {
        source: { type: 'string', description: 'Who it is from / what it is for.' },
        amount: { type: 'number', description: 'Amount in RM.' },
        customer: { type: 'string', description: 'Optional customer name.' },
      },
      required: ['source', 'amount'],
    },
  },
  {
    name: 'mark_invoice_paid',
    description:
      'Mark an existing unpaid invoice (cash_in) as PAID. Money truth → asks first (🟡 Approve). ' +
      'Give the customer name or invoice title; if it is unclear which one, I will list the matches. ' +
      'Use for "mark Angela\'s invoice paid", "the ABC invoice is settled".',
    input_schema: {
      type: 'object' as const,
      properties: {
        invoice: { type: 'string', description: 'Customer name or invoice title to match.' },
      },
      required: ['invoice'],
    },
  },
  {
    name: 'update_lead_status',
    description:
      'Move a lead to a new pipeline stage. Pipeline truth → asks first (🟡 Approve). ' +
      'Use for "move Angela to appointment", "mark Koochester closed".',
    input_schema: {
      type: 'object' as const,
      properties: {
        lead: { type: 'string', description: 'Lead / customer name to match.' },
        stage: {
          type: 'string',
          enum: ['new', 'contacted', 'appointment', 'closed', 'nurture'],
          description: 'The stage to move them to.',
        },
      },
      required: ['lead', 'stage'],
    },
  },
  // ---- The Quotation agent ----
  {
    name: 'draft_quote',
    description:
      'Prepare a QUOTATION for a customer from an enquiry the owner forwarded or pasted (WhatsApp ' +
      'message or email/tender) plus the PRICES THE OWNER TYPED. Saves a draft (🟢) and sends the owner ' +
      'an Approve/Reject card (🟡) — every quote must be approved; the PDF then goes to the OWNER only. ' +
      'NEVER invent, estimate or look up a price or the delivery & installation fee: if the owner has not ' +
      'given a unit price for every item AND the delivery & installation fee, do NOT call this — ask them ' +
      'for the missing numbers first. Only include a discount if the owner explicitly asked for one. ' +
      'To change an existing quote, call this again with the full corrected quote and replaces_quote.',
    input_schema: {
      type: 'object' as const,
      properties: {
        customer: { type: 'string', description: 'Customer or company name.' },
        contact: { type: 'string', description: 'Optional phone / email from the enquiry.' },
        source: { type: 'string', enum: ['whatsapp', 'email', 'walk-in', 'other'], description: 'Where the enquiry came from.' },
        items: {
          type: 'array',
          description: 'Line items with the owner-given unit price in RM.',
          items: {
            type: 'object',
            properties: {
              model: { type: 'string', description: 'Model / product code if the enquiry or owner gives one (e.g. SU802). Put it here, NOT in name.' },
              name: { type: 'string', description: 'Item description WITHOUT the model code (e.g. Bookshelf, oak, 5-tier).' },
              qty: { type: 'number', description: 'Quantity (default 1).' },
              unit_price: { type: 'number', description: 'Unit price in RM, exactly as the owner gave it.' },
            },
            required: ['name', 'unit_price'],
          },
        },
        delivery_fee: { type: 'number', description: 'Delivery & installation fee in RM, as the owner gave it (0 if free).' },
        discount_rm: { type: 'number', description: 'Optional discount in RM — ONLY if the owner asked.' },
        discount_pct: { type: 'number', description: 'Optional discount % — ONLY if the owner asked.' },
        note: { type: 'string', description: 'Optional extra line for the quote (e.g. colour, lead time).' },
        replaces_quote: { type: 'string', description: 'Optional quote number (e.g. Q-0042) this one corrects.' },
      },
      required: ['customer', 'items', 'delivery_fee'],
    },
  },
  {
    name: 'mark_quote_accepted',
    description:
      'The customer ACCEPTED a quote: marks it accepted and adds a "schedule delivery" task (🟢, with ' +
      '/undo). Give the quote number or customer name. Use for "Lim accepted the quote", "Q-0042 confirmed".',
    input_schema: {
      type: 'object' as const,
      properties: { quote: { type: 'string', description: 'Quote number (Q-0042) or customer name.' } },
      required: ['quote'],
    },
  },
  {
    name: 'resend_quote_pdf',
    description:
      'Send the owner (only the owner) the PDF of an already-approved quote again. Use for ' +
      '"resend Q-0042", "send me the PDF for Lim\'s quote".',
    input_schema: {
      type: 'object' as const,
      properties: { quote: { type: 'string', description: 'Quote number (Q-0042) or customer name.' } },
      required: ['quote'],
    },
  },
  // ---- The Content agent ----
  {
    name: 'draft_post',
    description:
      'Write a social post (Xiaohongshu in Chinese; Facebook + Instagram in Chinese + Bahasa Melayu) from ' +
      'the owner\'s idea, new stock or promo news, or one of this week\'s plan ideas ("write post 3", ' +
      '"write Wednesday\'s post"). Saves a draft (🟢) and sends the full text + an Approve/Reject card (🟡). ' +
      'Takes ~30s and replies on its own. Posts NEVER mention prices or promo amounts.',
    input_schema: {
      type: 'object' as const,
      properties: {
        idea: { type: 'string', description: 'What the post is about, in the owner\'s words (product, angle, news).' },
        plan_post: { type: 'string', description: 'Optional: which plan idea to write — its number in this week\'s list (e.g. "3"), weekday, date (YYYY-MM-DD) or topic.' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD the owner wants to post it.' },
        in_stock: { type: 'boolean', description: 'true ONLY if the owner explicitly said the item is in stock.' },
      },
    },
  },
  {
    name: 'rewrite_post',
    description: 'Rewrite a DRAFT post the way the owner asks ("make it shorter", "more casual", "focus on the oak"). 🟢 then a fresh Approve card.',
    input_schema: {
      type: 'object' as const,
      properties: {
        post: { type: 'string', description: 'Which post: title words, date, or #id. Omit for the most recent draft.' },
        instruction: { type: 'string', description: 'What to change.' },
      },
      required: ['instruction'],
    },
  },
  {
    name: 'mark_post_posted',
    description: 'The owner posted it themselves → mark the post "posted" in the Content tab (🟢, /undo).',
    input_schema: { type: 'object' as const, properties: { post: { type: 'string', description: 'Title words, date or #id.' } }, required: ['post'] },
  },
  {
    name: 'reschedule_post',
    description: 'Move a planned post to another date, or skip it. Changes the plan → asks first (🟡 Approve).',
    input_schema: {
      type: 'object' as const,
      properties: {
        post: { type: 'string', description: 'Title words, date or #id.' },
        date: { type: 'string', description: 'New YYYY-MM-DD (omit when skipping).' },
        skip: { type: 'boolean', description: 'true to skip this post.' },
      },
      required: ['post'],
    },
  },
  {
    name: 'plan_week',
    description: 'Make this week\'s 7-post content plan NOW (normally automatic every Monday). 🟢 Saves ideas to the Content tab and sends the list.',
    input_schema: { type: 'object' as const, properties: {} },
  },
]

export const ACTION_TOOL_NAMES = new Set(BOT_ACTION_TOOLS.map(t => t.name))

// This week's plan ideas, in plan order (for "write post 3").
function weekIdeas(rows: Rec[]): Rec[] {
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  const weeks = rows.filter(r => r.category === 'content' && r.meta?.stage === 'idea' && r.meta?.week_of).map(r => r.meta.week_of as string)
  const latest = weeks.filter(w => w <= today).sort().pop() || weeks.sort().pop()
  return rows
    .filter(r => r.category === 'content' && r.meta?.week_of === latest)
    .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))
}

function findPost(rows: Rec[], q: string, statuses?: string[]): Rec[] {
  const s = String(q || '').trim()
  const idm = s.match(/#?(\d{2,})$/)
  if (idm) {
    const r = rows.find(x => x.category === 'content' && x.id === Number(idm[1]))
    if (r) return [r]
  }
  return matchPosts(rows, s, statuses)
}

export type BotActionCtx = { chatId: number; thresholdRM: number; rows: Rec[] }

// Find at most a few candidate rows by fuzzy name/title match within a category.
function matchRows(rows: Rec[], category: string, q: string, unpaidOnly = false): Rec[] {
  const needle = q.toLowerCase().trim()
  return rows.filter(r => {
    if (r.category !== category) return false
    if (unpaidOnly && ['paid', 'done', 'closed', 'reversed'].includes((r.status || '').toLowerCase())) return false
    const hay = `${r.title} ${r.meta?.customer || ''} ${r.meta?.company || ''}`.toLowerCase()
    return needle ? hay.includes(needle) : false
  })
}

// ------------------------------------------------------------
// runBotAction — execute ONE action tool. Returns a compact JSON string the loop
// feeds back to Claude (so Claude can phrase the final reply, including any /undo
// id or "tap Approve above"). Every write goes through the CAS engine; a duplicate
// or lost race degrades to a calm status. Never throws.
// ------------------------------------------------------------
export async function runBotAction(name: string, input: any, ctx: BotActionCtx): Promise<string> {
  const { chatId, thresholdRM, rows } = ctx
  try {
    // ---- 🟢/🟡 log_expense — mirrors the photo pipeline's dial, text-first. ----
    if (name === 'log_expense') {
      const amount = Number(input?.amount)
      const merchant = String(input?.merchant || '').trim()
      if (!Number.isFinite(amount) || amount <= 0) return JSON.stringify({ status: 'error', message: 'I need a positive amount to log.' })
      const payload = {
        kind: 'receipt', amount, merchant,
        category: input?.category || undefined,
        note: 'Logged via Jarvis (typed, no photo)',
        idempotencyKey: randomUUID(),
      }
      if (amount <= thresholdRM) {
        const done = await runAutopilot('expense', { ...payload, auto: true })
        if (!done) return JSON.stringify({ status: 'noop', message: 'That looked already handled — nothing double-filed.' })
        return JSON.stringify({
          status: 'filed', zone: 'green', record_id: done.row.id,
          filed: `${rm(done.result.amount)} · ${done.result.category || 'expense'}${merchant ? ' · ' + merchant : ''}`,
          undo: `/undo-${done.row.id}`,
          tell_user: 'Filed automatically because it is at/under the auto-file limit. Offer the /undo id.',
        })
      }
      const row = await proposeAndNotify({
        agentKey: 'expense', idempotencyKey: payload.idempotencyKey, payload, chatId,
        text: `🧾 Log expense <b>${rm(amount)}</b>${merchant ? ` · ${merchant}` : ''}? That is over your RM${thresholdRM} auto-file limit.`,
      })
      return JSON.stringify(
        row
          ? { status: 'proposed', zone: 'yellow', sent_buttons: true, tell_user: `Proposed a ${rm(amount)} expense — Approve/Reject buttons sent. Tell them to tap ✅.` }
          : { status: 'noop', message: 'Already waiting on your YES for this one.' },
      )
    }

    // ---- 🟢 add_task — reversible → autopilot. ----
    if (name === 'add_task') {
      const title = String(input?.title || '').trim()
      if (!title) return JSON.stringify({ status: 'error', message: 'What is the task?' })
      const done = await runAutopilot('add-task', {
        op: 'insert', category: 'task', title, status: 'open',
        due_date: input?.due_date || null,
        meta: { owner: input?.owner || undefined },
        idempotencyKey: randomUUID(),
      })
      if (!done) return JSON.stringify({ status: 'noop', message: 'Already added.' })
      return JSON.stringify({
        status: 'added', zone: 'green', record_id: done.row.id, task: title,
        due_date: input?.due_date || null, undo: `/undo-${done.row.id}`,
        tell_user: 'Added it (autopilot, reversible). Offer the /undo id.',
      })
    }

    // ---- 🟢 add_lead — reversible → autopilot. ----
    if (name === 'add_lead') {
      const nm = String(input?.name || '').trim()
      if (!nm) return JSON.stringify({ status: 'error', message: 'What is the lead name?' })
      const value = Number(input?.value)
      const done = await runAutopilot('add-lead', {
        op: 'insert', category: 'lead', title: nm,
        amount: Number.isFinite(value) ? value : 0,
        status: input?.stage || 'new',
        meta: { customer: nm, source: input?.source || undefined },
        idempotencyKey: randomUUID(),
      })
      if (!done) return JSON.stringify({ status: 'noop', message: 'Already added.' })
      return JSON.stringify({
        status: 'added', zone: 'green', record_id: done.row.id, lead: nm,
        value: Number.isFinite(value) ? rm(value) : null, stage: input?.stage || 'new',
        undo: `/undo-${done.row.id}`, tell_user: 'Added the lead (autopilot). Offer the /undo id.',
      })
    }

    // ---- 🟡 log_cash_in — money → ask first. ----
    if (name === 'log_cash_in') {
      const amount = Number(input?.amount)
      const source = String(input?.source || '').trim()
      if (!Number.isFinite(amount) || amount <= 0) return JSON.stringify({ status: 'error', message: 'I need a positive amount.' })
      const row = await proposeAndNotify({
        agentKey: 'log-cash-in',
        idempotencyKey: randomUUID(),
        payload: { op: 'insert', category: 'cash_in', title: source || 'Income', amount, status: 'pending', meta: { customer: input?.customer || undefined } },
        chatId,
        text: `💰 Log income <b>${rm(amount)}</b>${source ? ` from ${source}` : ''}? (Approve to add to Cash In.)`,
      })
      return JSON.stringify(
        row
          ? { status: 'proposed', zone: 'yellow', sent_buttons: true, tell_user: `Proposed ${rm(amount)} income — buttons sent. Tell them to tap ✅.` }
          : { status: 'noop', message: 'Already proposed.' },
      )
    }

    // ---- 🟡 mark_invoice_paid — resolve, then ask first. ----
    if (name === 'mark_invoice_paid') {
      const matches = matchRows(rows, 'cash_in', String(input?.invoice || ''), true)
      if (matches.length === 0) return JSON.stringify({ status: 'not_found', message: `No unpaid invoice matching "${input?.invoice}".` })
      if (matches.length > 1) {
        return JSON.stringify({ status: 'ambiguous', message: 'Which one?', candidates: matches.slice(0, 5).map(r => ({ id: r.id, title: r.title, who: r.meta?.customer || null, amount: rm(r.amount) })) })
      }
      const inv = matches[0]
      const row = await proposeAndNotify({
        agentKey: 'mark-paid',
        idempotencyKey: randomUUID(),
        payload: { op: 'update', record_id: inv.id, status: 'paid' },
        chatId,
        text: `💰 Mark <b>${inv.title}</b> (${rm(inv.amount)}) as <b>PAID</b>? (Approve to confirm.)`,
      })
      return JSON.stringify(
        row
          ? { status: 'proposed', zone: 'yellow', sent_buttons: true, record_id: inv.id, tell_user: `Proposed marking "${inv.title}" paid — buttons sent. Tell them to tap ✅.` }
          : { status: 'noop', message: 'Already proposed.' },
      )
    }

    // ---- 🟡 update_lead_status — resolve, then ask first. ----
    if (name === 'update_lead_status') {
      const stage = String(input?.stage || '').toLowerCase()
      const valid = ['new', 'contacted', 'appointment', 'closed', 'nurture']
      if (!valid.includes(stage)) return JSON.stringify({ status: 'error', message: `Stage must be one of ${valid.join(', ')}.` })
      const matches = matchRows(rows, 'lead', String(input?.lead || ''))
      if (matches.length === 0) return JSON.stringify({ status: 'not_found', message: `No lead matching "${input?.lead}".` })
      if (matches.length > 1) {
        return JSON.stringify({ status: 'ambiguous', message: 'Which lead?', candidates: matches.slice(0, 5).map(r => ({ id: r.id, name: r.meta?.customer || r.title, stage: r.status })) })
      }
      const lead = matches[0]
      const row = await proposeAndNotify({
        agentKey: 'lead-status',
        idempotencyKey: randomUUID(),
        payload: { op: 'update', record_id: lead.id, status: stage },
        chatId,
        text: `🎯 Move <b>${lead.meta?.customer || lead.title}</b> to <b>${stage}</b>? (Approve to update the pipeline.)`,
      })
      return JSON.stringify(
        row
          ? { status: 'proposed', zone: 'yellow', sent_buttons: true, record_id: lead.id, tell_user: `Proposed moving "${lead.meta?.customer || lead.title}" to ${stage} — buttons sent. Tell them to tap ✅.` }
          : { status: 'noop', message: 'Already proposed.' },
      )
    }

    // ---- 📄 draft_quote — 🟢 save the draft (+ new customer as a lead), 🟡 ask to finalise. ----
    if (name === 'draft_quote') {
      const built = buildQuote(input)
      if (!built.ok) return JSON.stringify({ status: 'need_info', message: built.error, tell_user: 'Ask the owner for exactly this, then call draft_quote again.' })
      const q = built.quote

      // A correction? Resolve the quote it replaces (must exist, must not be accepted).
      let replaces: Rec | null = null
      if (input?.replaces_quote) {
        const m = matchQuotes(rows, String(input.replaces_quote), ['draft', 'quoted'])
        if (m.length === 1) replaces = m[0]
        else if (m.length > 1) return JSON.stringify({ status: 'ambiguous', message: 'Which quote does this replace?', candidates: m.slice(0, 5).map(r => ({ quote: r.meta?.quote_no, customer: r.meta?.customer, total: rm(r.amount), status: r.status })) })
      }

      // 🟢 New customer → add them as a lead (reversible).
      let leadAdded: { id: number } | null = null
      const known = rows.some(r =>
        (r.category === 'lead' || r.category === 'customer') &&
        `${r.title} ${r.meta?.customer || ''}`.toLowerCase().includes(q.customer.toLowerCase()),
      )
      if (!known) {
        const lead = await runAutopilot('add-lead', {
          op: 'insert', category: 'lead', title: q.customer, amount: q.total, status: 'new',
          meta: { customer: q.customer, source: q.source || 'quote', contact: q.contact },
          idempotencyKey: randomUUID(),
        })
        if (lead) leadAdded = { id: lead.row.id }
      }

      // 🟢 Save the draft.
      const draft = await runAutopilot('quote-draft', { quote: q, idempotencyKey: randomUUID() })
      if (!draft) return JSON.stringify({ status: 'error', message: 'Could not save the draft quote — try again.' })
      const recordId = draft.result.record_id as number
      const no = draft.result.quote_no as string

      // 🟡 Ask before it becomes final (the snapshot in the payload is exactly what you approve).
      const row = await proposeAndNotify({
        agentKey: 'quote-finalise',
        idempotencyKey: `quote-finalise:${recordId}`,
        payload: { record_id: recordId, quote: { ...q, quote_no: no }, chat_id: chatId, replaces_record_id: replaces?.id ?? null },
        chatId,
        text: quotePreview(q, no) + (replaces ? `\n\n↩️ This replaces <b>${replaces.meta?.quote_no || replaces.title}</b> (it'll be marked superseded).` : ''),
        expiresInH: 72,
      })
      return JSON.stringify({
        status: 'proposed', zone: 'yellow', sent_buttons: !!row, quote_no: no, total: rm(q.total),
        discount: q.discount_rm > 0 ? rm(q.discount_rm) : null,
        lead_added: leadAdded ? { name: q.customer, undo: `/undo-${leadAdded.id}` } : null,
        tell_user:
          `Draft ${no} saved and the preview with Approve/Reject was sent — tell them to check it and tap ✅. ` +
          `Nothing goes to the customer; after approval the PDF comes to the owner to forward.` +
          (leadAdded ? ` Also mention ${q.customer} was added as a new lead (undo id given).` : ''),
      })
    }

    // ---- 🟢 mark_quote_accepted — accepted + "schedule delivery" task, undoable. ----
    if (name === 'mark_quote_accepted') {
      const m = matchQuotes(rows, String(input?.quote || ''), ['quoted'])
      if (m.length === 0) {
        const drafts = matchQuotes(rows, String(input?.quote || ''), ['draft'])
        return JSON.stringify(
          drafts.length
            ? { status: 'not_final', message: `${drafts[0].meta?.quote_no} is still a draft — approve it first (tap ✅ on its card).` }
            : { status: 'not_found', message: `No approved quote matching "${input?.quote}".` },
        )
      }
      if (m.length > 1) return JSON.stringify({ status: 'ambiguous', message: 'Which quote?', candidates: m.slice(0, 5).map(r => ({ quote: r.meta?.quote_no, customer: r.meta?.customer, total: rm(r.amount) })) })
      const qr = m[0]
      const done = await runAutopilot('quote-accepted', { record_id: qr.id, idempotencyKey: `quote-accepted:${qr.id}` })
      if (!done) return JSON.stringify({ status: 'noop', message: 'That quote was already marked accepted.' })
      return JSON.stringify({
        status: 'done', zone: 'green', quote_no: done.result.quote_no, task: done.result.task, undo: `/undo-${done.row.id}`,
        tell_user: 'Marked accepted and added the delivery task. Remind them to collect the deposit. Offer the /undo id.',
      })
    }

    // ---- resend_quote_pdf — the owner's own copy again (no state change). ----
    if (name === 'resend_quote_pdf') {
      const m = matchQuotes(rows, String(input?.quote || ''), ['quoted', 'accepted'])
      if (m.length === 0) return JSON.stringify({ status: 'not_found', message: `No approved quote matching "${input?.quote}".` })
      if (m.length > 1) return JSON.stringify({ status: 'ambiguous', message: 'Which quote?', candidates: m.slice(0, 5).map(r => ({ quote: r.meta?.quote_no, customer: r.meta?.customer, total: rm(r.amount) })) })
      const qd = m[0].meta as QuoteData
      const ok = await sendDocument(chatId, await renderQuotePdf(qd), `${qd.quote_no} ${qd.customer}.pdf`.replace(/[\\/:*?"<>|]/g, ''), `📄 <b>${qd.quote_no}</b> · ${qd.customer} · ${rm2(qd.total)}`)
      return JSON.stringify(ok ? { status: 'sent_to_owner', quote_no: qd.quote_no } : { status: 'error', message: 'Could not send the PDF — try again.' })
    }

    // ---- 📣 Content agent ----
    if (name === 'draft_post') {
      let existing: Rec | undefined
      const plan = String(input?.plan_post || '').trim()
      if (plan) {
        const week = weekIdeas(rows)
        const n = Number(plan)
        const dayIdx = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].findIndex(d => plan.toLowerCase().startsWith(d))
        existing =
          (Number.isInteger(n) && n >= 1 && n <= week.length ? week[n - 1] : undefined) ||
          (dayIdx >= 0 ? week.find(r => r.due_date && new Date(r.due_date + 'T00:00:00Z').getUTCDay() === dayIdx) : undefined) ||
          week.find(r => r.due_date === plan) ||
          matchPosts(week, plan)[0]
        if (!existing) return JSON.stringify({ status: 'not_found', message: `No plan idea matching "${plan}" this week.`, plan: week.map((r, i) => `${i + 1}. ${r.due_date} ${r.title}`) })
        if (existing.status !== 'draft') return JSON.stringify({ status: 'not_draft', message: `"${existing.title}" is already ${existing.status}.` })
      }
      const res = await createPostAndAsk({ chatId, idea: String(input?.idea || ''), rows, date: input?.date, existing, stockOk: input?.in_stock === true })
      if (!res.ok) return JSON.stringify({ status: 'error', message: res.error })
      return JSON.stringify({
        status: 'proposed', zone: 'yellow', record_id: res.record_id, title: res.title, warnings: res.flags,
        tell_user: 'The full XHS / Facebook / Instagram text and an Approve card are ABOVE already — do NOT repeat the captions. One short line: review and tap ✅, or tell me what to change.',
      })
    }

    if (name === 'rewrite_post') {
      const drafts = rows.filter(r => r.category === 'content' && r.status === 'draft' && r.meta?.captions)
      const m = input?.post ? findPost(drafts, String(input.post)) : drafts.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 1)
      if (!m.length) return JSON.stringify({ status: 'not_found', message: 'No draft post with captions matches that.' })
      if (m.length > 1) return JSON.stringify({ status: 'ambiguous', message: 'Which post?', candidates: m.slice(0, 5).map(r => `#${r.id} ${r.due_date} ${r.title}`) })
      const res = await createPostAndAsk({ chatId, idea: '', rows, existing: m[0], instruction: String(input?.instruction || '') })
      if (!res.ok) return JSON.stringify({ status: 'error', message: res.error })
      return JSON.stringify({ status: 'proposed', zone: 'yellow', record_id: res.record_id, warnings: res.flags, tell_user: 'Rewritten text + a NEW Approve card are above (older cards for this post no longer work). One short line only.' })
    }

    if (name === 'mark_post_posted') {
      const m = findPost(rows, String(input?.post || ''), ['scheduled', 'draft'])
      if (!m.length) return JSON.stringify({ status: 'not_found', message: `No scheduled post matching "${input?.post}".` })
      if (m.length > 1) return JSON.stringify({ status: 'ambiguous', message: 'Which post?', candidates: m.slice(0, 5).map(r => `#${r.id} ${r.due_date} ${r.title}`) })
      const done = await runAutopilot('content-posted', { record_id: m[0].id, idempotencyKey: `content-posted:${m[0].id}` })
      if (!done) return JSON.stringify({ status: 'noop', message: 'Already marked posted.' })
      return JSON.stringify({ status: 'done', zone: 'green', title: m[0].title, undo: `/undo-${done.row.id}` })
    }

    if (name === 'reschedule_post') {
      const m = findPost(rows, String(input?.post || ''), ['draft', 'scheduled'])
      if (!m.length) return JSON.stringify({ status: 'not_found', message: `No planned post matching "${input?.post}".` })
      if (m.length > 1) return JSON.stringify({ status: 'ambiguous', message: 'Which post?', candidates: m.slice(0, 5).map(r => `#${r.id} ${r.due_date} ${r.title}`) })
      const skip = input?.skip === true
      const date = String(input?.date || '')
      if (!skip && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ status: 'need_info', message: 'Which date (YYYY-MM-DD)?' })
      const p = m[0]
      const row = await proposeAndNotify({
        agentKey: 'content-reschedule',
        idempotencyKey: `content-reschedule:${p.id}:${skip ? 'skip' : date}`,
        payload: { record_id: p.id, date: skip ? undefined : date, skip },
        chatId,
        text: skip ? `📣 Skip the post <b>${p.title}</b> (${p.due_date})?` : `📣 Move <b>${p.title}</b> from ${p.due_date} to <b>${date}</b>?`,
      })
      return JSON.stringify(row ? { status: 'proposed', zone: 'yellow' } : { status: 'noop', message: 'Already asked — tap the card above.' })
    }

    if (name === 'plan_week') {
      const myt = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
      const done = await runAutopilot('content-plan', { monday: myt, chat_id: chatId, idempotencyKey: `content-plan:${myt}` })
      if (!done) return JSON.stringify({ status: 'noop', message: 'This week\'s plan was already made today — it\'s in the Content tab.' })
      return JSON.stringify({ status: 'done', zone: 'green', count: done.result.count, tell_user: 'The plan list is above — do NOT repeat it. One short line: send a photo captioned "post 1" or say "write post 3".' })
    }

    return JSON.stringify({ status: 'error', message: `unknown action "${name}"` })
  } catch (e: any) {
    console.error('[CFO] bot action failed:', e)
    return JSON.stringify({ status: 'error', message: 'that action failed — try again or do it in the app' })
  }
}
