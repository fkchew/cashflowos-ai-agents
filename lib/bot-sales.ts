import 'server-only'
import { getMonthlyTrend, getSalesMonth, salesMonths, rm2 } from './sales'
import { getInsights, getForecast, insightMonths } from './sales-insights'

// The bot's READ-ONLY window into marketplace sales (Shopee Shop Stats, the
// sales_stats table — separate from the records table the other bot tools read).
// It never writes anything.

export const SALES_TOOL = {
  name: 'get_sales',
  description:
    'Get Shopee marketplace SALES (shop sales, orders, visitors, conversion, paid vs placed, ' +
    'cancelled/returned). Use this for ANY sales question ("June sales?", "sales so far this year?", ' +
    '"best month?", "best day in May?", "how many orders?", "sales trend?", "forecast next 3 months?", ' +
    '"best-selling products?", "what should I restock?", "is Shopee Ads worth it / ROAS?", "where do buyers come from?"). ' +
    'This is NOT cash in/out ' +
    '(use get_cash_summary for that). Leave month empty for the overview: every month loaded, year-to-date ' +
    'totals, best month, latest vs previous month, and a 3-month sales forecast. Give a month to get that month in detail: ' +
    'its days, where sales came from, traffic sources, Shopee Ads spend/ROAS and best-selling products (product, traffic and ' +
    'ads detail only exists for months listed in detail_months).',
  input_schema: {
    type: 'object' as const,
    properties: {
      month: {
        type: 'string',
        description: "Optional. 'YYYY-MM' (e.g. '2026-05') for one month in detail, or 'latest' for the newest month loaded.",
      },
    },
  },
}

const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null)

/** Run get_sales. Returns compact JSON (the caller wraps it as untrusted data). Never throws. */
export async function runSalesTool(input: any): Promise<string> {
  try {
    const want = String(input?.month || '').trim().toLowerCase()

    if (!want) {
      const months = await getMonthlyTrend()
      if (!months.length) return JSON.stringify({ loaded: false, note: 'No sales data has been loaded yet.' })
      const year = months[months.length - 1].month.slice(0, 4)
      const ytd = months.filter(m => m.month.startsWith(year))
      const ytdSales = ytd.reduce((s, m) => s + m.sales, 0)
      const ytdPaid = ytd.reduce((s, m) => s + m.paid, 0)
      const ytdOrders = ytd.reduce((s, m) => s + m.orders, 0)
      const best = ytd.reduce((a, b) => (b.sales > a.sales ? b : a))
      const worst = ytd.reduce((a, b) => (b.sales < a.sales ? b : a))
      const last = months[months.length - 1]
      const fc = await getForecast(months)
      const detail = await insightMonths()
      const prev = months[months.length - 2]
      return JSON.stringify({
        channel: 'Shopee',
        note: '"sales" = Shopee placed-order sales (the headline figure); "paid" = paid-order sales.',
        months: months.map(m => ({ month: m.label, sales: rm2(m.sales), paid: rm2(m.paid), orders: m.orders })),
        year_to_date: {
          year,
          range: `${ytd[0].label} – ${ytd[ytd.length - 1].label}`,
          months: ytd.length,
          sales: rm2(ytdSales),
          paid: rm2(ytdPaid),
          orders: ytdOrders,
          avg_per_month: rm2(ytdSales / ytd.length),
          best_month: `${best.label} (${rm2(best.sales)})`,
          lowest_month: `${worst.label} (${rm2(worst.sales)})`,
        },
        latest_vs_previous: prev
          ? { latest: last.label, previous: prev.label, change_pct: pct(last.sales, prev.sales) }
          : null,
        forecast: fc ? {
          note: 'Rough estimate from the loaded months, not a promise. ' + fc.method,
          based_on: fc.basedOn,
          months: fc.months.map(m => ({ month: m.label, estimate: rm2(m.sales), range: `${rm2(m.low)} – ${rm2(m.high)}`, paid_estimate: rm2(m.paid) })),
          total: rm2(fc.total), total_range: `${rm2(fc.totalLow)} – ${rm2(fc.totalHigh)}`,
          trend_per_month: rm2(fc.trendPerMonth),
        } : null,
        detail_months: detail,
      })
    }

    let ym = want === 'latest' ? undefined : want
    if (ym && !/^\d{4}-\d{2}$/.test(ym)) {
      return JSON.stringify({ error: "month must be 'YYYY-MM' or 'latest'", months_loaded: await salesMonths() })
    }
    const m = await getSalesMonth(ym)
    if (!m || !m.placed) {
      return JSON.stringify({ loaded: false, month: ym, note: 'No sales loaded for that month.', months_loaded: await salesMonths() })
    }
    const p = m.placed
    const paidByDay = new Map(m.paidDays.map(d => [d.period_start, d.sales]))
    const days = m.days.map(d => ({
      date: d.period_start,
      sales: Math.round(d.sales * 100) / 100,
      paid: Math.round((paidByDay.get(d.period_start) ?? 0) * 100) / 100,
      orders: d.orders ?? 0,
    }))
    const top = [...days].sort((a, b) => b.sales - a.sales).slice(0, 5)
    const ins = await getInsights(m.month)
    const insight = ins.hasDetail ? {
      sales_by_channel: ins.mix.map(x => ({ channel: x.source, sales: rm2(x.sales), share_pct: ins.total ? Math.round((x.sales / ins.total) * 100) : null })),
      channel_note: 'Shopee Ads sales overlap with the other channels (an ad click still lands on a product listing).',
      shopee_ads: ins.ads ? {
        spend: rm2(ins.ads.expense), sales_from_ads: rm2(ins.ads.sales), roas: ins.ads.roas,
        share_of_sales_pct: ins.ads.share !== null ? Math.round(ins.ads.share * 100) : null,
        cost_per_order: ins.ads.costPerOrder !== null ? rm2(ins.ads.costPerOrder) : null, orders: ins.ads.orders,
      } : null,
      ad_campaigns: ins.campaigns.slice(0, 10).map(c => ({ ad: c.ad_name, spend: rm2(c.expense ?? 0), sales: rm2(c.gmv ?? 0), roas: c.roas })),
      traffic_sources: ins.sources.slice(0, 8).map(x => ({ source: x.source, sales: rm2(x.sales), views: x.impressions, clicks: x.clicks, orders: x.orders, conversion_pct: x.conversion_rate })),
      best_sellers: ins.products.slice(0, 8).map(p => ({ product: p.product, sales: rm2(p.sales), units: p.units, clicks: p.clicks })),
      clicked_not_bought: ins.noSales.slice(0, 5).map(p => ({ product: p.product, clicks: p.clicks })),
      products_note: 'Shopee lists only the top products per channel, not the full catalogue.',
    } : { note: 'No product/traffic/ads detail in this month\'s Shopee export.' }
    return JSON.stringify({
      channel: 'Shopee',
      month: m.label,
      sales: rm2(p.sales),
      paid: m.paid ? rm2(m.paid.sales) : null,
      after_shopee_rebate: p.sales_after_rebate != null ? rm2(p.sales_after_rebate) : null,
      orders: p.orders,
      avg_per_order: p.orders ? rm2(p.sales / p.orders) : null,
      visitors: p.visitors,
      product_clicks: p.product_clicks,
      conversion_pct: p.conversion_rate,
      buyers: p.buyers,
      cancelled: { orders: p.cancelled_orders, sales: p.cancelled_sales != null ? rm2(p.cancelled_sales) : null },
      returned: { orders: p.returned_orders, sales: p.returned_sales != null ? rm2(p.returned_sales) : null },
      best_days: top.map(d => ({ date: d.date, sales: rm2(d.sales), orders: d.orders })),
      zero_sale_days: days.filter(d => d.sales === 0).length,
      insight,
      days,
    })
  } catch (e) {
    console.error('[CFO] get_sales threw:', e)
    return JSON.stringify({ error: 'Could not read sales right now.' })
  }
}
