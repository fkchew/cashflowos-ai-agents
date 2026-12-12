// Load Shopee exports from your computer into Supabase (the same reader the daily
// Google Drive sync uses).
//
//   node scripts/import-shopee.mjs "path/to/jjfurniture.os.shopee-shop-stats.20260101-20260131.xlsx" [more files...]
//   node scripts/import-shopee.mjs --dry "file.xlsx"     # show what would be saved, save nothing
//
// Shop Stats export → monthly/daily totals, traffic sources (incl. Shopee Ads spend), top products.
// Shopee Ads report (.csv/.xlsx) → one row per ad. Re-importing a file just updates it.
// Needs SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY in .env.
import fs from 'fs'
import path from 'path'
import { parseShopeeFile, saveParsed } from '../lib/shopee-files.mjs'

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const files = args.filter(a => a !== '--dry')
if (!files.length) { console.error('Usage: node scripts/import-shopee.mjs [--dry] <file> [...]'); process.exit(1) }

let db = null
if (!dry) {
  const env = Object.fromEntries(fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)
    .filter(l => /^[A-Z_]+=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
  db = { url: env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY }
  if (!db.url || !db.key) { console.error('Missing Supabase URL / service key in .env'); process.exit(1) }
}

for (const file of files) {
  const name = path.basename(file)
  const parsed = parseShopeeFile(fs.readFileSync(file), name)
  if (parsed.kind === 'unknown') { console.log(`${name}: skipped — ${parsed.note}`); continue }
  if (!dry) await saveParsed(parsed, db)
  const month = parsed.stats.find(r => r.order_type === 'placed' && r.period_start !== r.period_end)
  console.log(`${name}: ${dry ? 'would save' : 'saved'} ${parsed.note}` +
    (month ? ` · ${month.period_start} to ${month.period_end} · placed sales RM ${month.sales.toLocaleString('en-MY', { minimumFractionDigits: 2 })}, ${month.orders} orders` : ''))
}
