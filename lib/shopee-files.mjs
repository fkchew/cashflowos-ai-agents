// Shared reader for Shopee exports — used by the Drive sync (server) and by
// scripts/import-shopee.mjs (your computer). Plain JS + Node built-ins only.
//
//   Shop Stats export (.xlsx, "…shopee-shop-stats.YYYYMMDD-YYYYMMDD.xlsx")
//     → sales_stats   (Placed / Confirmed / Paid: month summary + one row per day)
//     → sales_traffic (where sales come from, incl. Shopee Ads spend + ROAS)
//     → sales_products(top products per channel)
//   Shopee Ads report (.csv or .xlsx with an "Expense" column)
//     → ads_campaigns (one row per ad for the report period)
import zlib from 'zlib'

// ── tiny .xlsx reader (zip + XML) ───────────────────────────────────────────────
function unzip(buf) {
  const files = {}
  let eocd = buf.length - 22
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--
  if (eocd < 0) throw new Error('Not an .xlsx file')
  let p = buf.readUInt32LE(eocd + 16)
  const n = buf.readUInt16LE(eocd + 10)
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + size)
    files[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8')
    p += 46 + nameLen + extra + comment
  }
  return files
}
const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const colIndex = ref => [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

/** Workbook → { sheetName: string[][] } (cells placed at their real column). */
export function readWorkbook(buf) {
  const z = unzip(buf)
  const ss = [...(z['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map(m => dec([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')))
  const rels = Object.fromEntries([...z['xl/_rels/workbook.xml.rels'].matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map(m => [m[1], m[2]]))
  const sheets = {}
  for (const m of z['xl/workbook.xml'].matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const target = rels[m[2]].replace(/^\/?(xl\/)?/, 'xl/')
    sheets[dec(m[1])] = [...(z[target] ?? '').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(r => {
      const row = []
      for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const t = /t="(\w+)"/.exec(c[2])?.[1], inner = c[3] || ''
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
        row[colIndex(c[1])] = t === 's' ? ss[Number(v)] : t === 'inlineStr' ? dec(/<t[^>]*>([\s\S]*?)<\/t>/.exec(inner)?.[1] ?? '') : v === undefined ? '' : dec(v)
      }
      return Array.from(row, x => (x ?? '').trim())
    })
  }
  return sheets
}

/** Minimal CSV → string[][] (quotes, commas, CRLF). */
export function readCsv(text) {
  const rows = []; let row = [], cell = '', q = false
  text = text.replace(/^﻿/, '')
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += ch }
    else if (ch === '"') q = true
    else if (ch === ',') { row.push(cell.trim()); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row) }
  return rows
}

// ── helpers ─────────────────────────────────────────────────────────────────────
export const num = s => { const t = String(s ?? '').replace(/[,%\s]|RM|MYR/gi, ''); if (t === '' || t === '-') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const iso = dmy => { const [d, m, y] = dmy.split(/[-/.]/); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` }
const RANGE = /^(\d{2}-\d{2}-\d{4})(?:-(\d{2}-\d{2}-\d{4}))?$/
const stageOf = name => /paid/i.test(name) ? 'paid' : /confirm/i.test(name) ? 'confirmed' : /plac/i.test(name) ? 'placed' : null

// ── Shop Stats: totals (Placed / Confirmed / Paid sheets) ───────────────────────
const STAT_COLS = {
  'Sales (MYR)': 'sales', 'Sales (Shopee Rebate applied)': 'sales_after_rebate', 'Orders': 'orders',
  'Product Clicks': 'product_clicks', 'Visitors': 'visitors', 'Order Conversion Rate': 'conversion_rate',
  'Cancelled Orders': 'cancelled_orders', 'Cancelled Sales': 'cancelled_sales',
  'Returned/Refunded Orders': 'returned_orders', 'Returned/Refunded Sales': 'returned_sales',
  '# of buyers': 'buyers', '# of new buyers': 'new_buyers', '# of existing buyers': 'existing_buyers',
  '# of potential buyers': 'potential_buyers', 'Repeat Purchase Rate': 'repeat_rate',
}
function statsRows(book, file) {
  const out = []
  for (const [sheet, order_type] of [['Placed Order', 'placed'], ['Confirmed Order', 'confirmed'], ['Paid Order', 'paid']]) {
    const rows = book[sheet]
    if (!rows) throw new Error(`Sheet "${sheet}" not found — is this a Shopee Shop Stats export?`)
    let header = null
    for (const r of rows) {
      if (r[0] === 'Date') { header = r; continue }
      const m = header && RANGE.exec(r[0] || '')
      if (!m) continue
      const row = { channel: 'shopee', order_type, period_start: iso(m[1]), period_end: iso(m[2] ?? m[1]), source_file: file }
      header.forEach((h, i) => { if (STAT_COLS[h]) row[STAT_COLS[h]] = num(r[i]) })
      row.sales ??= 0
      out.push(row)
    }
  }
  return out
}

// Blocks inside the Traffic / Product sheets: a one-cell title row, a header row, data rows.
function blocks(rows, headerFirst) {
  const out = []; let title = null, cur = null
  for (const r of rows) {
    const filled = r.filter(Boolean)
    if (!filled.length) { cur = null; continue }
    if (r[0] === headerFirst) { cur = { section: title, header: r, rows: [] }; out.push(cur); continue }
    if (filled.length === 1 && !cur) { title = r[0]; continue }
    if (cur) cur.rows.push(r)
  }
  return out
}
const pick = (header, r, ...names) => {
  for (const n of names) { const i = header.findIndex(h => h === n); if (i >= 0) return num(r[i]) }
  return null
}
const firstLike = (header, r, re) => { const i = header.findIndex(h => re.test(h) && !/^Unique/i.test(h)); return i >= 0 ? num(r[i]) : null }

function periodOf(rows) {
  for (const r of rows.slice(0, 4)) { const m = RANGE.exec(r[0] || ''); if (m) return [iso(m[1]), iso(m[2] ?? m[1])] }
  return null
}

function trafficRows(book, file) {
  const out = []
  for (const [name, rows] of Object.entries(book)) {
    if (!/^Traffic Sources/i.test(name)) continue
    const order_type = stageOf(name), period = periodOf(rows)
    if (!order_type || !period) continue
    const base = { channel: 'shopee', order_type, period_start: period[0], period_end: period[1], source_file: file }
    // Row 2: the channel split ("Sales from Product Card", … "Sales from Shopee Ads").
    const head = rows[0], top = rows[1]
    head.forEach((h, i) => {
      const s = h === 'Sales (MYR)' ? 'Total' : h.startsWith('Sales from ') ? h.slice(11) : null
      const v = s && num(top[i])
      if (s && v !== null) out.push({ ...base, section: 'Summary', source: s, sales: v })
    })
    for (const b of blocks(rows, 'Traffic Source')) {
      for (const r of b.rows) {
        const sales = pick(b.header, r, 'Sales (MYR)')
        if (!r[0] || sales === null) continue
        out.push({
          ...base, section: b.section || 'Other', source: r[0], sales,
          sales_ratio: pick(b.header, r, 'Sales Ratio'),
          impressions: firstLike(b.header, r, /Impression|Views/i),
          clicks: pick(b.header, r, 'Product Clicks'),
          orders: pick(b.header, r, 'Orders'),
          units: pick(b.header, r, 'Units'),
          ctr: pick(b.header, r, 'CTR'),
          conversion_rate: pick(b.header, r, 'Order Conversion Rate', 'Conversion'),
          buyers: pick(b.header, r, 'Buyers'),
          ads_expense: pick(b.header, r, 'Ads Expense'),
          ads_roas: pick(b.header, r, 'Ads ROAS'),
        })
      }
    }
  }
  return out
}

function productRows(book, file) {
  const out = []
  for (const [name, rows] of Object.entries(book)) {
    if (!/^Product Contribution/i.test(name)) continue
    const order_type = stageOf(name), period = periodOf(rows)
    if (!order_type || !period) continue
    for (const b of blocks(rows, 'Item ID')) {
      for (const r of b.rows) {
        const sales = pick(b.header, r, 'Sales (MYR)')
        if (!/^\d+$/.test(r[0] || '') || sales === null) continue
        const col = n => r[b.header.indexOf(n)]
        out.push({
          channel: 'shopee', order_type, period_start: period[0], period_end: period[1], source_file: file,
          section: b.section || 'Other', item_id: r[0], product: col('Product') || r[0], item_status: col('Current Item Status') || null,
          sales, sales_ratio: pick(b.header, r, 'Sales Ratio'),
          impressions: pick(b.header, r, 'Product Impressions'), clicks: pick(b.header, r, 'Product Clicks'),
          orders: pick(b.header, r, 'Orders'), units: pick(b.header, r, 'Units'), ctr: pick(b.header, r, 'CTR'),
          conversion_rate: pick(b.header, r, 'Order Conversion Rate'), buyers: pick(b.header, r, 'Buyers'),
        })
      }
    }
  }
  return out
}

// ── Shopee Ads report (best effort: column names vary between exports) ──────────
const ADS = {
  name: ['Ad Name', 'Ads Name', 'Campaign Name', 'Campaign', 'Product Name', 'Name'],
  type: ['Ads Type', 'Ad Type', 'Type'], status: ['Status'], product: ['Product ID', 'Item ID'],
  impressions: ['Impression', 'Impressions'], clicks: ['Clicks'],
  conversions: ['Conversions', 'Orders'], items: ['Items Sold'],
  gmv: ['GMV', 'Sales', 'Ads GMV', 'Sales (MYR)', 'GMV (MYR)'],
  expense: ['Expense', 'Cost', 'Expense (MYR)', 'Ads Expense'], roas: ['ROAS', 'Ads ROAS'],
}
function adsRows(rows, file) {
  const hi = rows.findIndex(r => r.some(c => /^(Ads )?Expense|^Cost$/i.test(c)) && r.some(c => /^(Ads )?GMV|^Sales/i.test(c)))
  if (hi < 0) return null
  const header = rows[hi].map(h => h.replace(/\s+/g, ' ').trim())
  const at = keys => header.findIndex(h => keys.some(k => h.toLowerCase() === k.toLowerCase()))
  // Period: a "dd/mm/yyyy - dd/mm/yyyy" line above the table, else the file name's YYYYMMDD-YYYYMMDD.
  let period = null
  for (const r of rows.slice(0, hi)) {
    const m = /(\d{1,2}[/.-]\d{1,2}[/.-]\d{4})\D+(\d{1,2}[/.-]\d{1,2}[/.-]\d{4})/.exec(r.join(' '))
    if (m) { period = [iso(m[1]), iso(m[2])]; break }
  }
  const fm = /(\d{4})(\d{2})(\d{2})\D(\d{4})(\d{2})(\d{2})/.exec(file)
  if (!period && fm) period = [`${fm[1]}-${fm[2]}-${fm[3]}`, `${fm[4]}-${fm[5]}-${fm[6]}`]
  if (!period) throw new Error('Ads report: could not find the report period (dates) in the file or its name')
  const c = Object.fromEntries(Object.entries(ADS).map(([k, v]) => [k, at(v)]))
  const byKey = new Map()
  for (const r of rows.slice(hi + 1)) {
    const name = c.name >= 0 ? r[c.name] : ''
    const expense = c.expense >= 0 ? num(r[c.expense]) : null
    if (!name || expense === null || /^total/i.test(name)) continue
    const key = `${name}|${c.product >= 0 ? r[c.product] || '' : ''}`
    const v = k => (c[k] >= 0 ? num(r[c[k]]) ?? 0 : 0)
    const row = byKey.get(key) ?? {
      channel: 'shopee', period_start: period[0], period_end: period[1], ad_key: key.slice(0, 300), ad_name: name.slice(0, 300),
      ad_type: c.type >= 0 ? r[c.type] || null : null, status: c.status >= 0 ? r[c.status] || null : null,
      impressions: 0, clicks: 0, conversions: 0, items_sold: 0, gmv: 0, expense: 0, roas: null, source_file: file,
    }
    row.impressions += v('impressions'); row.clicks += v('clicks'); row.conversions += v('conversions')
    row.items_sold += v('items'); row.gmv += v('gmv'); row.expense += v('expense')
    row.roas = row.expense ? Math.round((row.gmv / row.expense) * 100) / 100 : null
    byKey.set(key, row)
  }
  return [...byKey.values()]
}

/**
 * Read one file. Returns { kind, stats, traffic, products, ads, note }.
 * kind: 'shop_stats' | 'ads' | 'unknown'
 */
export function parseShopeeFile(buf, fileName) {
  const empty = { stats: [], traffic: [], products: [], ads: [] }
  const isXlsx = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50
  if (isXlsx) {
    const book = readWorkbook(buf)
    if (book['Placed Order']) {
      const r = { kind: 'shop_stats', ...empty, stats: statsRows(book, fileName), traffic: trafficRows(book, fileName), products: productRows(book, fileName) }
      return { ...r, note: `${r.stats.length} total rows, ${r.traffic.length} traffic rows, ${r.products.length} product rows` }
    }
    for (const rows of Object.values(book)) {
      const ads = adsRows(rows, fileName)
      if (ads) return { kind: 'ads', ...empty, ads, note: `${ads.length} ads` }
    }
    return { kind: 'unknown', ...empty, note: 'Not a Shopee Shop Stats or Ads report' }
  }
  if (/\.csv$/i.test(fileName)) {
    const ads = adsRows(readCsv(buf.toString('utf8')), fileName)
    if (ads) return { kind: 'ads', ...empty, ads, note: `${ads.length} ads` }
  }
  return { kind: 'unknown', ...empty, note: 'Not a Shopee Shop Stats or Ads report' }
}

/** Upsert a parsed file into Supabase over REST. Throws on failure. */
export async function saveParsed(parsed, { url, key }) {
  const post = async (table, conflict, rows) => {
    for (let i = 0; i < rows.length; i += 500) {
      const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${table}?on_conflict=${conflict}`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows.slice(i, i + 500)),
      })
      if (!res.ok) throw new Error(`${table}: ${res.status} ${(await res.text()).slice(0, 200)}`)
    }
  }
  // PostgREST bulk upsert needs every row to carry the same keys.
  const same = rows => { const keys = [...new Set(rows.flatMap(Object.keys))]; return rows.map(r => Object.fromEntries(keys.map(k => [k, r[k] ?? null]))) }
  if (parsed.stats.length) await post('sales_stats', 'channel,order_type,period_start,period_end', same(parsed.stats))
  if (parsed.traffic.length) await post('sales_traffic', 'channel,order_type,period_start,period_end,section,source', same(parsed.traffic))
  if (parsed.products.length) await post('sales_products', 'channel,order_type,period_start,period_end,section,item_id', same(parsed.products))
  if (parsed.ads.length) await post('ads_campaigns', 'channel,period_start,period_end,ad_key', same(parsed.ads))
}
