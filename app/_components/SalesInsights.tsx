import { rm2 as rm } from '@/lib/sales'
import type { Insights, Forecast } from '@/lib/sales-insights'
import Stat from './Stat'

const n = (v: number | null | undefined, d = 0) => (v ?? 0).toLocaleString('en-MY', { maximumFractionDigits: d })
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(2)}%`)
const short = (s: string, len = 70) => (s.length > len ? s.slice(0, len - 1) + '…' : s)
const NAMES: Record<string, string> = { 'Product Card': 'Product listings', 'Seller Video': 'Your videos', 'Seller Live': 'Your live streams', Affiliate: 'Affiliates', 'Shopee Ads': 'Shopee Ads' }

/** Where sales came from, traffic sources, Shopee Ads and top products for one month. */
export function SalesInsights({ i, firstDetail }: { i: Insights; firstDetail?: string }) {
  if (!i.hasDetail) {
    return (
      <div className="empty" style={{ marginTop: 18 }}>
        No product or traffic details for {i.label}. Shopee left those sheets blank in this export
        {firstDetail ? <> · details start from <b>{firstDetail}</b></> : null}.
      </div>
    )
  }
  const channels = i.mix.filter(m => m.source !== 'Shopee Ads')
  const max = Math.max(1, ...channels.map(m => m.sales))
  const a = i.ads
  return (
    <>
      <p className="rowlabel" style={{ marginTop: 18 }}>Where {i.label} sales came from</p>
      <div className="mix">
        {channels.map(m => (
          <div className="mix-row" key={m.source}>
            <span className="mix-name">{NAMES[m.source] ?? m.source}</span>
            <span className="mix-track"><span className="mix-bar" style={{ width: `${(m.sales / max) * 100}%` }} /></span>
            <span className="mix-val">{rm(m.sales)}{i.total ? <small> · {Math.round((m.sales / i.total) * 100)}%</small> : null}</span>
          </div>
        ))}
      </div>

      {a ? (
        <>
          <p className="rowlabel" style={{ marginTop: 18 }}>Shopee Ads · {i.label}</p>
          <div className="grid">
            <Stat label="Ad spend" value={rm(a.expense)} />
            <Stat label="Sales from ads" value={rm(a.sales)} />
            <Stat label="Return on ad spend" value={a.roas ? `${a.roas.toFixed(2)}×` : '—'} />
            <Stat label="Share of all sales" value={a.share !== null ? `${Math.round(a.share * 100)}%` : '—'} />
            <Stat label="Ad cost per order" value={a.costPerOrder !== null ? rm(a.costPerOrder) : '—'} />
          </div>
          <p className="cap">
            Every RM 1 on Shopee Ads brought back {a.roas ? `RM ${a.roas.toFixed(2)}` : '—'} in sales
            ({n(a.orders, 1)} orders from {n(a.impressions)} ad views).
          </p>
          {i.campaigns.length ? (
            <table className="tbl">
              <thead><tr><th>Ad</th><th>Spend</th><th>Sales</th><th>ROAS</th><th>Clicks</th><th>Orders</th></tr></thead>
              <tbody>{i.campaigns.map(c => (
                <tr key={c.ad_name}>
                  <td data-label="Ad">{short(c.ad_name, 60)}{c.ad_type ? <small className="cap"> · {c.ad_type}</small> : null}</td>
                  <td data-label="Spend">{rm(c.expense ?? 0)}</td>
                  <td data-label="Sales">{rm(c.gmv ?? 0)}</td>
                  <td data-label="ROAS">{c.roas ? `${c.roas.toFixed(2)}×` : '—'}</td>
                  <td data-label="Clicks">{n(c.clicks)}</td>
                  <td data-label="Orders">{n(c.conversions, 1)}</td>
                </tr>))}
              </tbody>
            </table>
          ) : <p className="cap">Drop the Shopee Ads report in the Drive folder to see each ad separately.</p>}
        </>
      ) : null}

      {i.sources.length ? (
        <>
          <p className="rowlabel" style={{ marginTop: 18 }}>How shoppers found your listings</p>
          <table className="tbl">
            <thead><tr><th>Source</th><th>Sales</th><th>Share</th><th>Views</th><th>Clicks</th><th>Orders</th><th>Conversion</th></tr></thead>
            <tbody>{i.sources.map(s => (
              <tr key={s.source}>
                <td data-label="Source">{s.source}</td>
                <td data-label="Sales">{rm(s.sales)}</td>
                <td data-label="Share">{s.sales_ratio !== null ? `${s.sales_ratio.toFixed(0)}%` : '—'}</td>
                <td data-label="Views">{n(s.impressions)}</td>
                <td data-label="Clicks">{n(s.clicks)}</td>
                <td data-label="Orders">{n(s.orders, 1)}</td>
                <td data-label="Conversion">{pct(s.conversion_rate)}</td>
              </tr>))}
            </tbody>
          </table>
        </>
      ) : null}

      {i.products.length ? (
        <>
          <p className="rowlabel" style={{ marginTop: 18 }}>Best sellers · {i.label}</p>
          <table className="tbl">
            <thead><tr><th>Product</th><th>Sales</th><th>Units</th><th>Clicks</th><th>Conversion</th></tr></thead>
            <tbody>{i.products.map((p, k) => (
              <tr key={p.item_id}>
                <td data-label="Product">{k + 1}. {short(p.product)}</td>
                <td data-label="Sales">{rm(p.sales)}</td>
                <td data-label="Units">{n(p.units)}</td>
                <td data-label="Clicks">{n(p.clicks)}</td>
                <td data-label="Conversion">{p.conversion !== null ? `${p.conversion.toFixed(2)}%` : '—'}</td>
              </tr>))}
            </tbody>
          </table>
          {i.noSales.length ? (
            <p className="cap">👀 Clicked but not bought: {i.noSales.map(p => `${short(p.product, 50)} (${n(p.clicks)} clicks)`).join(' · ')}</p>
          ) : null}
          <p className="cap">Shopee&apos;s export lists only the top products for each channel, so this is the leaderboard, not the full catalogue.</p>
        </>
      ) : null}
    </>
  )
}

/** The next 3 months, as an estimate with a low–high range. */
export function SalesForecast({ f }: { f: Forecast }) {
  return (
    <>
      <p className="rowlabel" style={{ marginTop: 18 }}>Forecast · next {f.months.length} months</p>
      <div className="grid">
        {f.months.map(m => (
          <Stat key={m.month} label={`${m.label} (estimate)`} value={`${rm(m.sales)}`} />
        ))}
        <Stat label={`${f.months[0].short}–${f.months[f.months.length - 1].short} total`} value={rm(f.total)} />
      </div>
      <p className="cap">
        Likely range {rm(f.totalLow)} – {rm(f.totalHigh)} over the {f.months.length} months
        (about {rm(f.months.reduce((s, m) => s + m.paid, 0))} paid). Trend: {f.trendPerMonth >= 0 ? '▲' : '▼'} {rm(Math.abs(f.trendPerMonth))} a month.
        Based on {f.basedOn}. {f.method}
      </p>
    </>
  )
}
