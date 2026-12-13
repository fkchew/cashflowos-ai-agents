import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import type { Rec } from './records'
import { jarvisName } from '@/jarvis/config'

// ============================================================
// The Quotation agent's shared brain: quote maths, house terms, and the PDF.
//
// The owner's rulebook (decided in the interview):
//   🟢 Autopilot — read the pasted WhatsApp/email enquiry, save the DRAFT quote,
//      add a new customer as a lead, add a "schedule delivery" task on accept.
//   🟡 Ask-first — EVERY quote is approved before it becomes final (and the PDF is
//      sent to the OWNER only); any discount; any change to price/terms; the
//      3-day follow-up draft.
//   🔴 Never — message a customer, take/refund money, issue an invoice on its own,
//      delete a quote or customer. None of that code exists here.
//
// Prices ALWAYS come from the owner. Nothing in here looks up or invents a price.
// ============================================================

// 👉 House terms — change these two numbers if your terms change.
export const QUOTE_VALID_DAYS = 7
export const QUOTE_DEPOSIT_PCT = 50
// 👉 Days with no reply before the follow-up draft is proposed.
export const QUOTE_FOLLOWUP_DAYS = 3

export type QuoteItem = { model?: string; name: string; qty: number; unit_price: number }

export type QuoteData = {
  quote_no?: string
  customer: string
  contact?: string
  source?: string // whatsapp | email | walk-in
  items: QuoteItem[]
  delivery_fee: number // delivery & installation, typed by the owner each time
  discount_rm: number // 0 unless the owner asked for one (always approved)
  note?: string
  subtotal: number
  total: number
  valid_days: number
  deposit_pct: number
  issued_on?: string // YYYY-MM-DD, set when the owner approves
  valid_until?: string
}

const r2 = (n: number) => Math.round(n * 100) / 100

// RM with 2 decimals — quotes are formal, so always show sen.
export const rm2 = (n: number) =>
  'RM ' + Number(n || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Today in Malaysia (UTC+8), as YYYY-MM-DD.
export function todayMYT(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const quoteNo = (recordId: number) => `Q-${String(recordId).padStart(4, '0')}`

// Validate + total a quote from what the owner typed. Returns an error string the
// bot shows back (so it ASKS for the missing price) instead of guessing.
export function buildQuote(input: any): { ok: true; quote: QuoteData } | { ok: false; error: string } {
  const customer = String(input?.customer || '').trim()
  if (!customer) return { ok: false, error: 'Who is the quote for? I need the customer name.' }

  const rawItems: any[] = Array.isArray(input?.items) ? input.items : []
  if (rawItems.length === 0) return { ok: false, error: 'Which items should go on the quote?' }

  const items: QuoteItem[] = []
  const missing: string[] = []
  for (const it of rawItems) {
    const model = String(it?.model || '').trim()
    const name = String(it?.name || '').trim() || model
    const qty = Number(it?.qty ?? 1)
    const price = Number(it?.unit_price)
    if (!name) continue
    if (!Number.isFinite(price) || price <= 0) {
      missing.push(name)
      continue
    }
    items.push({ ...(model ? { model } : {}), name, qty: Number.isFinite(qty) && qty > 0 ? qty : 1, unit_price: r2(price) })
  }
  if (missing.length) {
    return { ok: false, error: `I don't have a price for: ${missing.join(', ')}. What's the unit price? (I never guess prices.)` }
  }
  if (items.length === 0) return { ok: false, error: 'Which items should go on the quote?' }

  const fee = Number(input?.delivery_fee)
  if (input?.delivery_fee == null || !Number.isFinite(fee) || fee < 0) {
    return { ok: false, error: 'What is the delivery & installation fee for this one? (Say 0 if free.)' }
  }

  const subtotal = r2(items.reduce((s, i) => s + i.qty * i.unit_price, 0))
  let discount = Number(input?.discount_rm || 0)
  const pct = Number(input?.discount_pct || 0)
  if ((!discount || discount <= 0) && pct > 0) discount = (subtotal * pct) / 100
  discount = Number.isFinite(discount) && discount > 0 ? r2(Math.min(discount, subtotal)) : 0

  return {
    ok: true,
    quote: {
      customer,
      contact: String(input?.contact || '').trim() || undefined,
      source: String(input?.source || '').trim() || undefined,
      items,
      delivery_fee: r2(fee),
      discount_rm: discount,
      note: String(input?.note || '').trim() || undefined,
      subtotal,
      total: r2(subtotal - discount + fee),
      valid_days: QUOTE_VALID_DAYS,
      deposit_pct: QUOTE_DEPOSIT_PCT,
    },
  }
}

// The preview the owner sees on the Approve/Reject card (Telegram HTML).
export function quotePreview(q: QuoteData, quoteNoStr?: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const lines = q.items.map(i => `• ${i.model ? `<b>${esc(i.model)}</b> ` : ""}${esc(i.name)} × ${i.qty} @ ${rm2(i.unit_price)} = ${rm2(i.qty * i.unit_price)}`)
  const deposit = r2((q.total * q.deposit_pct) / 100)
  return [
    `📄 <b>Quotation ${quoteNoStr || ''}</b> for <b>${esc(q.customer)}</b>${q.contact ? ` (${esc(q.contact)})` : ''}`,
    ...lines,
    `Subtotal: ${rm2(q.subtotal)}`,
    q.discount_rm > 0 ? `⚠️ <b>Discount: −${rm2(q.discount_rm)}</b> — approving this approves the discount.` : '',
    `Delivery &amp; installation: ${rm2(q.delivery_fee)}`,
    `<b>Total: ${rm2(q.total)}</b>`,
    `Valid ${q.valid_days} days · ${q.deposit_pct}% deposit (${rm2(deposit)}) to confirm, balance before delivery.`,
    q.note ? `Note: ${esc(q.note)}` : '',
    ``,
    `Approve to finalise it — I'll send the PDF to <b>you</b> to forward. I never send it to the customer.`,
  ]
    .filter(Boolean)
    .join('\n')
}

// Find quotes by quote number or customer name.
export function matchQuotes(rows: Rec[], q: string, statuses?: string[]): Rec[] {
  const needle = q.toLowerCase().replace(/\s+/g, ' ').trim()
  return rows.filter(r => {
    if (r.category !== 'quote') return false
    if (statuses && !statuses.includes((r.status || '').toLowerCase())) return false
    const hay = `${r.title} ${r.meta?.quote_no || ''} ${r.meta?.customer || ''}`.toLowerCase()
    return needle ? hay.includes(needle) : false
  })
}

// ------------------------------------------------------------
// The PDF. Built with the 14 standard fonts (no font files to ship), so text is
// limited to the Windows-1252 character set — anything else (e.g. emoji) is dropped.
// ------------------------------------------------------------
function safe(font: PDFFont, s: string): string {
  let out = ''
  for (const ch of s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"')) {
    try {
      font.encodeText(ch)
      out += ch
    } catch {
      // not printable in the standard fonts (emoji etc.) — drop it
    }
  }
  return out.replace(/\s+$/, '')
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (let w of words) {
    // A single word wider than the column (e.g. a long model code): break it,
    // preferring just after a dash.
    while (font.widthOfTextAtSize(w, size) > maxWidth && w.length > 1) {
      let cut = w.length - 1
      while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxWidth) cut--
      const dash = w.lastIndexOf('-', cut - 1)
      if (dash > 0) cut = dash + 1
      if (cur) lines.push(cur)
      lines.push(w.slice(0, cut))
      cur = ''
      w = w.slice(cut)
    }
    const next = cur ? cur + ' ' + w : w
    if (font.widthOfTextAtSize(next, size) <= maxWidth) cur = next
    else {
      if (cur) lines.push(cur)
      cur = w
    }
  }
  if (cur) lines.push(cur)
  return lines.length ? lines : ['']
}

export async function renderQuotePdf(q: QuoteData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.13, 0.13, 0.13)
  const muted = rgb(0.42, 0.42, 0.42)
  const accent = rgb(0.55, 0.27, 0.12)
  const line = rgb(0.85, 0.85, 0.85)

  const W = 595.28 // A4
  const H = 841.89
  const M = 48
  let page: PDFPage = pdf.addPage([W, H])
  let y = H - M

  const text = (s: string, x: number, yy: number, size = 10, f = font, color = ink) =>
    page.drawText(safe(f, s), { x, y: yy, size, font: f, color })
  const right = (s: string, xRight: number, yy: number, size = 10, f = font, color = ink) => {
    const t = safe(f, s)
    page.drawText(t, { x: xRight - f.widthOfTextAtSize(t, size), y: yy, size, font: f, color })
  }

  // Header
  text(jarvisName(), M, y - 6, 18, bold, accent)
  right('QUOTATION', W - M, y - 6, 18, bold, ink)
  y -= 34
  right(`No: ${q.quote_no || ''}`, W - M, y, 10, bold)
  y -= 14
  right(`Date: ${q.issued_on || todayMYT()}`, W - M, y, 10)
  y -= 14
  right(`Valid until: ${q.valid_until || addDays(q.issued_on || todayMYT(), q.valid_days)}`, W - M, y, 10)

  // Customer block
  let cy = H - M - 48
  text('Quotation for', M, cy, 9, font, muted)
  cy -= 15
  text(q.customer, M, cy, 12, bold)
  if (q.contact) {
    cy -= 14
    text(q.contact, M, cy, 10)
  }
  y = Math.min(y, cy) - 30

  // Table
  const cols = { no: M, model: M + 28, item: M + 118, qty: W - M - 210, unit: W - M - 100, amt: W - M }
  const itemWidth = cols.qty - cols.item - 30
  const modelWidth = cols.item - cols.model - 10
  const header = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 22, color: rgb(0.96, 0.93, 0.9) })
    text('#', cols.no + 4, y, 9, bold)
    text('Model', cols.model, y, 9, bold)
    text('Item', cols.item, y, 9, bold)
    right('Qty', cols.qty + 20, y, 9, bold)
    right('Unit price', cols.unit + 10, y, 9, bold)
    right('Amount', cols.amt - 4, y, 9, bold)
    y -= 26
  }
  header()
  q.items.forEach((it, i) => {
    const lines = wrap(font, safe(font, it.name), 10, itemWidth)
    const mLines = wrap(bold, safe(bold, it.model || '-'), 10, modelWidth)
    const rowH = Math.max(lines.length, mLines.length) * 13 + 12
    if (y - rowH < M + 170) {
      page = pdf.addPage([W, H])
      y = H - M
      header()
    }
    text(String(i + 1), cols.no + 4, y, 10)
    mLines.forEach((ln, k) => text(ln, cols.model, y - k * 13, 10, it.model ? bold : font, it.model ? ink : muted))
    lines.forEach((ln, k) => text(ln, cols.item, y - k * 13, 10))
    right(String(it.qty), cols.qty + 20, y, 10)
    right(rm2(it.unit_price), cols.unit + 10, y, 10)
    right(rm2(it.qty * it.unit_price), cols.amt - 4, y, 10)
    y -= rowH
    page.drawLine({ start: { x: M, y: y + 13 }, end: { x: W - M, y: y + 13 }, thickness: 0.5, color: line })
  })

  // Totals
  y -= 8
  const totalRow = (label: string, val: string, f = font, size = 10) => {
    right(label, cols.unit + 10, y, size, f)
    right(val, cols.amt - 4, y, size, f)
    y -= 16
  }
  totalRow('Subtotal', rm2(q.subtotal))
  if (q.discount_rm > 0) totalRow('Discount', '- ' + rm2(q.discount_rm))
  totalRow('Delivery & installation', rm2(q.delivery_fee))
  page.drawLine({ start: { x: cols.qty, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 1, color: ink })
  y -= 2
  totalRow('TOTAL', rm2(q.total), bold, 12)

  // Terms
  const deposit = r2((q.total * q.deposit_pct) / 100)
  y -= 18
  text('Terms', M, y, 10, bold)
  y -= 15
  const terms = [
    `This quotation is valid for ${q.valid_days} days, until ${q.valid_until || addDays(q.issued_on || todayMYT(), q.valid_days)}.`,
    `${q.deposit_pct}% deposit (${rm2(deposit)}) to confirm the order; balance (${rm2(r2(q.total - deposit))}) before delivery.`,
    'Delivery & installation as stated above.',
  ]
  if (q.note) terms.push(q.note)
  for (const t of terms) {
    for (const ln of wrap(font, safe(font, '- ' + t), 10, W - 2 * M)) {
      text(ln, M, y, 10)
      y -= 14
    }
  }
  y -= 20
  text(`Thank you for choosing ${jarvisName()}.`, M, y, 10, font, muted)

  return pdf.save()
}
