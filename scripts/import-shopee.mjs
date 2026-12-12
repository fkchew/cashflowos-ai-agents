// Load a Shopee "Shop Stats" monthly export (.xlsx) into the sales_stats table.
//
//   node scripts/import-shopee.mjs "path/to/jjfurniture.os.shopee-shop-stats.20260101-20260131.xlsx" [more files...]
//
// Reads the "Placed Order", "Confirmed Order" and "Paid Order" sheets: the month
// summary row plus one row per day. Re-importing the same month just updates it.
// Needs SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY in .env.
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'

// ── tiny .xlsx reader (zip + XML), no packages needed ──────────────────────────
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
function readWorkbook(file) {
  const z = unzip(fs.readFileSync(file))
  const ss = [...(z['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map(m => dec([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')))
  const rels = Object.fromEntries([...z['xl/_rels/workbook.xml.rels'].matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map(m => [m[1], m[2]]))
  const sheets = {}
  for (const m of z['xl/workbook.xml'].matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const target = rels[m[2]].replace(/^\/?(xl\/)?/, 'xl/')
    sheets[dec(m[1])] = [...z[target].matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(r =>
      [...r[1].matchAll(/<c r="[A-Z]+\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(c => {
        const t = /t="(\w+)"/.exec(c[1])?.[1], inner = c[2] || ''
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
        if (t === 's') return ss[Number(v)]
        if (t === 'inlineStr') return dec(/<t[^>]*>([\s\S]*?)<\/t>/.exec(inner)?.[1] ?? '')
        return v === undefined ? '' : dec(v)
      }))
  }
  return sheets
}

// ── Shopee sheet → rows ────────────────────────────────────────────────────────
const num = s => { const t = String(s ?? '').replace(/[,%\s]/g, ''); if (t === '' || t === '-') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const iso = dmy => { const [d, m, y] = dmy.split('-'); return `${y}-${m}-${d}` }
const COLS = {
  'Sales (MYR)': 'sales', 'Sales (Shopee Rebate applied)': 'sales_after_rebate', 'Orders': 'orders',
  'Product Clicks': 'product_clicks', 'Visitors': 'visitors', 'Order Conversion Rate': 'conversion_rate',
  'Cancelled Orders': 'cancelled_orders', 'Cancelled Sales': 'cancelled_sales',
  'Returned/Refunded Orders': 'returned_orders', 'Returned/Refunded Sales': 'returned_sales',
  '# of buyers': 'buyers', '# of new buyers': 'new_buyers', '# of existing buyers': 'existing_buyers',
  '# of potential buyers': 'potential_buyers', 'Repeat Purchase Rate': 'repeat_rate',
}
const STAGES = { 'Placed Order': 'placed', 'Confirmed Order': 'confirmed', 'Paid Order': 'paid' }

function rowsFrom(file) {
  const book = readWorkbook(file)
  const out = []
  for (const [sheetName, order_type] of Object.entries(STAGES)) {
    const rows = book[sheetName]
    if (!rows) throw new Error(`Sheet "${sheetName}" not found — is this a Shopee Shop Stats export?`)
    let header = null
    for (const r of rows) {
      if (r[0] === 'Date') { header = r; continue }
      if (!header || !r[0]) continue
      const m = /^(\d{2}-\d{2}-\d{4})(?:-(\d{2}-\d{2}-\d{4}))?$/.exec(r[0].trim())
      if (!m) continue
      const row = { channel: 'shopee', order_type, period_start: iso(m[1]), period_end: iso(m[2] ?? m[1]), source_file: path.basename(file) }
      header.forEach((h, i) => { if (COLS[h]) row[COLS[h]] = num(r[i]) })
      row.sales ??= 0
      out.push(row)
    }
  }
  return out
}

// ── upload ─────────────────────────────────────────────────────────────────────
const env = Object.fromEntries(fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)
  .filter(l => /^[A-Z_]+=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
const SB = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!SB || !KEY) { console.error('Missing Supabase URL / service key in .env'); process.exit(1) }

const files = process.argv.slice(2)
if (!files.length) { console.error('Usage: node scripts/import-shopee.mjs <file.xlsx> [...]'); process.exit(1) }
for (const file of files) {
  const rows = rowsFrom(file)
  const res = await fetch(`${SB}/rest/v1/sales_stats?on_conflict=channel,order_type,period_start,period_end`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  })
  if (!res.ok) { console.error(`${path.basename(file)}: upload failed — ${res.status} ${await res.text()}`); process.exit(1) }
  const month = rows.find(r => r.order_type === 'placed' && r.period_start !== r.period_end)
  const days = rows.filter(r => r.order_type === 'placed' && r.period_start === r.period_end).length
  console.log(`${path.basename(file)}: ${rows.length} rows saved · ${month?.period_start} to ${month?.period_end} · ${days} days · placed sales RM ${month?.sales?.toLocaleString('en-MY', { minimumFractionDigits: 2 })}, ${month?.orders} orders`)
}
