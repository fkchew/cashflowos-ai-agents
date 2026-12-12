import Link from 'next/link'
import { requirePage } from '@/lib/auth'
import { rm2 as rm } from '@/lib/sales'
import { getSalesMonth, getMonthlyTrend, salesMonths, monthLabel } from '@/lib/sales'
import Stat from '@/app/_components/Stat'
import SalesChart from '@/app/_components/SalesChart'
import SalesTrend from '@/app/_components/SalesTrend'
import { SalesInsights, SalesForecast } from '@/app/_components/SalesInsights'
import { getInsights, getForecast, insightMonths } from '@/lib/sales-insights'

export const dynamic = 'force-dynamic'

// Shopee sales, month by month (from the Shop Stats export loaded with
// scripts/import-shopee.mjs). Read-only. ?m=YYYY-MM picks a month.
export default async function Sales({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  await requirePage('sales')
  const { m } = await searchParams
  const months = await salesMonths()
  const pick = m && months.includes(m) ? m : months[0]
  const [s, trend, detailMonths] = await Promise.all([pick ? getSalesMonth(pick) : Promise.resolve(null), getMonthlyTrend(), insightMonths()])
  const [insights, forecast] = await Promise.all([pick ? getInsights(pick) : Promise.resolve(null), getForecast(trend)])

  if (!s?.placed) {
    return (
      <>
        <h1 className="ph">Sales 📈</h1>
        <p className="cap">Shopee sales by month.</p>
        <div className="empty">No sales loaded yet.</div>
      </>
    )
  }
  const p = s.placed, paid = s.paid
  const paidByDay = new Map(s.paidDays.map(d => [d.period_start, d]))
  const n = (v: number | null | undefined) => (v ?? 0).toLocaleString('en-MY')

  return (
    <>
      <h1 className="ph">Sales 📈</h1>
      <p className="cap">Shopee · {s.label}. &quot;Sales&quot; is Shopee&apos;s headline figure (placed orders).</p>

      {months.length > 1 ? (
        <nav className="admin-jump">
          {months.map(x => <Link key={x} href={`/sales?m=${x}`} style={x === pick ? { textDecoration: 'underline' } : undefined}>{monthLabel(x)}</Link>)}
        </nav>
      ) : null}

      <SalesTrend months={trend} current={s.month} />
      {forecast ? <SalesForecast f={forecast} /> : null}

      <p className="rowlabel" style={{ marginTop: 6 }}>{s.label}</p>
      <div className="grid">
        <Stat label="Sales" value={rm(p.sales)} />
        <Stat label="Paid sales" value={rm(paid?.sales ?? 0)} />
        <Stat label="After Shopee rebate" value={rm(p.sales_after_rebate ?? 0)} />
        <Stat label="Orders" value={n(p.orders)} />
        <Stat label="Avg per order" value={rm(p.orders ? p.sales / p.orders : 0)} />
      </div>
      <div className="grid">
        <Stat label="Visitors" value={n(p.visitors)} />
        <Stat label="Product clicks" value={n(p.product_clicks)} />
        <Stat label="Conversion" value={`${(p.conversion_rate ?? 0).toFixed(2)}%`} />
        <Stat label="Cancelled" value={`${n(p.cancelled_orders)} · ${rm(p.cancelled_sales ?? 0)}`} />
        <Stat label="Returned / refunded" value={`${n(p.returned_orders)} · ${rm(p.returned_sales ?? 0)}`} />
      </div>

      {insights ? <SalesInsights i={insights} firstDetail={detailMonths.length ? monthLabel(detailMonths[detailMonths.length - 1]) : undefined} /> : null}

      <p className="rowlabel" style={{ marginTop: 18 }}>Daily sales</p>
      <SalesChart days={s.days} />

      <table className="tbl">
        <thead>
          <tr><th>Date</th><th>Sales</th><th>Paid</th><th>Orders</th><th>Visitors</th><th>Conversion</th><th>Cancelled</th></tr>
        </thead>
        <tbody>
          {s.days.map(d => (
            <tr key={d.period_start}>
              <td data-label="Date">{new Date(d.period_start).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', weekday: 'short' })}</td>
              <td data-label="Sales">{rm(d.sales)}</td>
              <td data-label="Paid">{rm(paidByDay.get(d.period_start)?.sales ?? 0)}</td>
              <td data-label="Orders">{n(d.orders)}</td>
              <td data-label="Visitors">{n(d.visitors)}</td>
              <td data-label="Conversion">{(d.conversion_rate ?? 0).toFixed(2)}%</td>
              <td data-label="Cancelled">{d.cancelled_orders ? `${d.cancelled_orders} · ${rm(d.cancelled_sales ?? 0)}` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
