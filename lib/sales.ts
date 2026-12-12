import { supabase, supabaseConfigured } from './supabase'

// Marketplace sales (Shopee Shop Stats), loaded by scripts/import-shopee.mjs into
// the sales_stats table. "Sales" on the dashboard = Shopee's headline figure:
// Placed Order sales. Paid Order sales are shown alongside.

export type SalesRow = {
  order_type: 'placed' | 'confirmed' | 'paid'
  period_start: string
  period_end: string
  sales: number
  sales_after_rebate: number | null
  orders: number | null
  visitors: number | null
  product_clicks: number | null
  conversion_rate: number | null
  cancelled_orders: number | null
  cancelled_sales: number | null
  returned_orders: number | null
  returned_sales: number | null
  buyers: number | null
}

export type SalesMonth = {
  month: string                     // 'YYYY-MM'
  label: string                     // 'January 2026'
  placed: SalesRow | null           // month summary (headline)
  paid: SalesRow | null
  days: SalesRow[]                  // placed, one per day
  paidDays: SalesRow[]
}

const COLS = 'order_type, period_start, period_end, sales, sales_after_rebate, orders, visitors, product_clicks, conversion_rate, cancelled_orders, cancelled_sales, returned_orders, returned_sales, buyers'
const toNum = (r: any): SalesRow => {
  const o: any = { ...r }
  for (const k of Object.keys(o)) if (!['order_type', 'period_start', 'period_end'].includes(k) && o[k] !== null) o[k] = Number(o[k])
  return o
}
export const monthLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-MY', { month: 'long', year: 'numeric' })

/** Months that have a summary row, newest first ('YYYY-MM'). */
export async function salesMonths(channel = 'shopee'): Promise<string[]> {
  if (!supabaseConfigured) return []
  const { data } = await supabase.from('sales_stats').select('period_start, period_end')
    .eq('channel', channel).eq('order_type', 'placed').order('period_start', { ascending: false })
  return [...new Set((data ?? []).filter(r => r.period_start !== r.period_end).map(r => r.period_start.slice(0, 7)))]
}

/** One month's figures (default: the newest month loaded). Null if nothing loaded yet. */
export async function getSalesMonth(month?: string, channel = 'shopee'): Promise<SalesMonth | null> {
  if (!supabaseConfigured) return null
  const ym = month ?? (await salesMonths(channel))[0]
  if (!ym) return null
  const start = `${ym}-01`
  const [y, m] = ym.split('-').map(Number)
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  const { data, error } = await supabase.from('sales_stats').select(COLS)
    .eq('channel', channel).gte('period_start', start).lte('period_end', end).order('period_start')
  if (error || !data?.length) return null
  const rows = data.map(toNum)
  const summary = (t: string) => rows.find(r => r.order_type === t && r.period_start !== r.period_end) ?? null
  const daily = (t: string) => rows.filter(r => r.order_type === t && r.period_start === r.period_end)
  return { month: ym, label: monthLabel(ym), placed: summary('placed'), paid: summary('paid'), days: daily('placed'), paidDays: daily('paid') }
}

/** Money with exactly two decimals, e.g. RM 18,505.10 (sales figures). */
export const rm2 = (n: number) => 'RM ' + Number(n || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export type MonthTotal = { month: string; label: string; short: string; sales: number; paid: number; orders: number }

/** Month-by-month totals (placed sales, paid sales, orders), oldest first. */
export async function getMonthlyTrend(channel = 'shopee'): Promise<MonthTotal[]> {
  if (!supabaseConfigured) return []
  const { data } = await supabase.from('sales_stats').select('order_type, period_start, period_end, sales, orders')
    .eq('channel', channel).in('order_type', ['placed', 'paid']).order('period_start')
  const byMonth = new Map<string, MonthTotal>()
  for (const r of data ?? []) {
    if (r.period_start === r.period_end) continue           // month summary rows only
    const ym = r.period_start.slice(0, 7)
    const t = byMonth.get(ym) ?? {
      month: ym, label: monthLabel(ym), sales: 0, paid: 0, orders: 0,
      short: new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-MY', { month: 'short' }),
    }
    if (r.order_type === 'placed') { t.sales = Number(r.sales); t.orders = Number(r.orders ?? 0) }
    else t.paid = Number(r.sales)
    byMonth.set(ym, t)
  }
  return [...byMonth.values()]
}
