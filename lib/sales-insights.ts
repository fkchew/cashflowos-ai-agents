import { supabase, supabaseConfigured } from './supabase'
import { getMonthlyTrend, monthLabel, type MonthTotal } from './sales'

// Deeper Shopee insights for one month (placed orders, Shopee's headline view):
// where sales came from, traffic sources, Shopee Ads, top products — plus a
// simple 3-month sales forecast. Product/traffic detail exists only for months
// whose Shop Stats export includes it (from June 2026).

export type Traffic = {
  section: string; source: string; sales: number; sales_ratio: number | null
  impressions: number | null; clicks: number | null; orders: number | null; units: number | null
  conversion_rate: number | null; buyers: number | null; ads_expense: number | null; ads_roas: number | null
}
export type ProductTotal = {
  item_id: string; product: string; status: string | null
  sales: number; units: number; orders: number; clicks: number; impressions: number; conversion: number | null
}
export type AdRow = { ad_name: string; ad_type: string | null; impressions: number | null; clicks: number | null; conversions: number | null; gmv: number | null; expense: number | null; roas: number | null }
export type Insights = {
  month: string; label: string; hasDetail: boolean
  mix: { source: string; sales: number }[]          // Product Card / Seller Video / Affiliate / Live (+ Shopee Ads, overlapping)
  total: number
  sources: Traffic[]                                 // inside Product Card
  ads: { sales: number; expense: number; roas: number | null; orders: number; impressions: number; share: number | null; costPerOrder: number | null } | null
  campaigns: AdRow[]
  products: ProductTotal[]
  noSales: ProductTotal[]
}

const N = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const bounds = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return [`${ym}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)] as const
}

/** Months (YYYY-MM, newest first) that have product/traffic detail. */
export async function insightMonths(channel = 'shopee'): Promise<string[]> {
  if (!supabaseConfigured) return []
  const { data } = await supabase.from('sales_traffic').select('period_start').eq('channel', channel).eq('order_type', 'placed')
    .eq('section', 'Summary').order('period_start', { ascending: false })
  return [...new Set((data ?? []).map(r => String(r.period_start).slice(0, 7)))]
}

export async function getInsights(ym: string, channel = 'shopee'): Promise<Insights> {
  const out: Insights = { month: ym, label: monthLabel(ym), hasDetail: false, mix: [], total: 0, sources: [], ads: null, campaigns: [], products: [], noSales: [] }
  if (!supabaseConfigured) return out
  const [start, end] = bounds(ym)
  const [t, p, a] = await Promise.all([
    supabase.from('sales_traffic').select('section, source, sales, sales_ratio, impressions, clicks, orders, units, conversion_rate, buyers, ads_expense, ads_roas')
      .eq('channel', channel).eq('order_type', 'placed').eq('period_start', start).eq('period_end', end),
    supabase.from('sales_products').select('section, item_id, product, item_status, sales, units, orders, clicks, impressions')
      .eq('channel', channel).eq('order_type', 'placed').eq('period_start', start).eq('period_end', end),
    supabase.from('ads_campaigns').select('ad_name, ad_type, impressions, clicks, conversions, gmv, expense, roas')
      .eq('channel', channel).gte('period_start', start).lte('period_end', end).order('expense', { ascending: false }),
  ])
  const traffic: Traffic[] = (t.data ?? []).map(r => ({
    section: r.section, source: r.source, sales: Number(r.sales), sales_ratio: N(r.sales_ratio), impressions: N(r.impressions),
    clicks: N(r.clicks), orders: N(r.orders), units: N(r.units), conversion_rate: N(r.conversion_rate), buyers: N(r.buyers),
    ads_expense: N(r.ads_expense), ads_roas: N(r.ads_roas),
  }))
  out.hasDetail = traffic.length > 0
  const summary = traffic.filter(r => r.section === 'Summary')
  out.total = summary.find(r => r.source === 'Total')?.sales ?? 0
  out.mix = summary.filter(r => r.source !== 'Total').sort((x, y) => y.sales - x.sales).map(r => ({ source: r.source, sales: r.sales }))
  out.sources = traffic.filter(r => r.section === 'Product Card' && r.source !== 'Product Card').sort((x, y) => y.sales - x.sales || (y.clicks ?? 0) - (x.clicks ?? 0))

  const adsRows = traffic.filter(r => r.section === 'Shopee Ads')
  if (adsRows.length) {
    const sales = adsRows.reduce((s, r) => s + r.sales, 0)
    const expense = adsRows.reduce((s, r) => s + (r.ads_expense ?? 0), 0)
    const orders = adsRows.reduce((s, r) => s + (r.orders ?? 0), 0)
    out.ads = {
      sales, expense, orders, impressions: adsRows.reduce((s, r) => s + (r.impressions ?? 0), 0),
      roas: expense ? Math.round((sales / expense) * 100) / 100 : null,
      share: out.total ? sales / out.total : null,
      costPerOrder: orders ? expense / orders : null,
    }
  }
  out.campaigns = (a.data ?? []).map(r => ({ ad_name: r.ad_name, ad_type: r.ad_type, impressions: N(r.impressions), clicks: N(r.clicks), conversions: N(r.conversions), gmv: N(r.gmv), expense: N(r.expense), roas: N(r.roas) }))

  // One line per product across channels (Product Card + Video + Affiliate + Live).
  const byItem = new Map<string, ProductTotal>()
  for (const r of p.data ?? []) {
    const cur = byItem.get(r.item_id) ?? { item_id: r.item_id, product: r.product, status: r.item_status, sales: 0, units: 0, orders: 0, clicks: 0, impressions: 0, conversion: null }
    cur.sales += Number(r.sales); cur.units += Number(r.units ?? 0); cur.orders += Number(r.orders ?? 0)
    cur.clicks += Number(r.clicks ?? 0); cur.impressions += Number(r.impressions ?? 0)
    byItem.set(r.item_id, cur)
  }
  const all = [...byItem.values()].map(x => ({ ...x, conversion: x.clicks ? (x.orders / x.clicks) * 100 : null }))
  out.products = all.filter(x => x.sales > 0).sort((x, y) => y.sales - x.sales)
  out.noSales = all.filter(x => x.sales === 0 && x.clicks > 0).sort((x, y) => y.clicks - x.clicks)
  return out
}

export type ForecastMonth = { month: string; label: string; short: string; sales: number; low: number; high: number; paid: number }
export type Forecast = { basedOn: string; method: string; months: ForecastMonth[]; total: number; totalLow: number; totalHigh: number; trendPerMonth: number }

/**
 * Next 3 months of Shopee sales, after the newest month loaded.
 * Estimate = average of the last 3 months, nudged by half the month-to-month trend;
 * the range is ± the typical miss of that trend line. Rough guide, not a promise.
 */
export async function getForecast(trend?: MonthTotal[], ahead = 3): Promise<Forecast | null> {
  const ms = trend ?? (await getMonthlyTrend())
  if (ms.length < 3) return null
  const y = ms.map(m => m.sales), n = y.length
  const xm = (n - 1) / 2, ym = y.reduce((a, b) => a + b, 0) / n
  const slope = y.reduce((s, v, i) => s + (i - xm) * (v - ym), 0) / y.reduce((s, _, i) => s + (i - xm) ** 2, 0)
  const fit = (i: number) => ym + slope * (i - xm)
  const spread = Math.sqrt(y.reduce((s, v, i) => s + (v - fit(i)) ** 2, 0) / Math.max(1, n - 2))
  const avg3 = (y[n - 1] + y[n - 2] + y[n - 3]) / 3
  const paidRatio = ms.reduce((s, m) => s + m.paid, 0) / Math.max(1, ms.reduce((s, m) => s + m.sales, 0))
  const [ly, lm] = ms[n - 1].month.split('-').map(Number)
  const months: ForecastMonth[] = []
  for (let j = 1; j <= ahead; j++) {
    const d = new Date(Date.UTC(ly, lm - 1 + j, 1))
    const month = d.toISOString().slice(0, 7)
    const sales = Math.max(0, avg3 + 0.5 * slope * (j + 1))
    months.push({
      month, label: monthLabel(month), short: d.toLocaleDateString('en-MY', { month: 'short', timeZone: 'UTC' }),
      sales, low: Math.max(0, sales - spread), high: sales + spread, paid: sales * paidRatio,
    })
  }
  return {
    basedOn: `${ms[0].label} – ${ms[n - 1].label}`,
    method: 'Average of the last 3 months, adjusted by half the monthly trend. The range shows how far months usually stray from the trend.',
    months, total: months.reduce((s, m) => s + m.sales, 0),
    totalLow: months.reduce((s, m) => s + m.low, 0), totalHigh: months.reduce((s, m) => s + m.high, 0),
    trendPerMonth: slope,
  }
}
