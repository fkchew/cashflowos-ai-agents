import Link from 'next/link'
import { rm2, type MonthTotal } from '@/lib/sales'

// Month-by-month sales trend (pure CSS bars). Each bar shows Shopee "Sales"
// (placed orders); the darker part is what was actually paid. Click a month to
// open it on the Sales tab. `current` highlights the month shown below it.
export default function SalesTrend({ months, current }: { months: MonthTotal[]; current?: string }) {
  if (months.length < 2) return null
  const max = Math.max(...months.map(m => m.sales), 1)
  const total = months.reduce((a, m) => a + m.sales, 0)
  const totalOrders = months.reduce((a, m) => a + m.orders, 0)
  const first = months[0], last = months[months.length - 1]
  const prev = months[months.length - 2]
  const change = prev.sales ? ((last.sales - prev.sales) / prev.sales) * 100 : 0
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n.toFixed(0))

  return (
    <div className="saleschart trend">
      <div className="tr-head">
        <span><b>{rm2(total)}</b> from {totalOrders.toLocaleString('en-MY')} orders · {first.short}–{last.short} {last.month.slice(0, 4)}</span>
        <span className={change >= 0 ? 'tr-up' : 'tr-down'}>
          {last.short} vs {prev.short}: {change >= 0 ? '▲' : '▼'} {Math.abs(change).toFixed(0)}%
        </span>
      </div>
      <div className="tr-bars" role="img" aria-label={`Monthly sales ${first.label} to ${last.label}`}>
        {months.map(m => (
          <Link href={`/sales?m=${m.month}`} className={`tr-col${m.month === current ? ' current' : ''}`} key={m.month}
            title={`${m.label}: ${rm2(m.sales)} sales · ${rm2(m.paid)} paid · ${m.orders} orders`}>
            <span className="tr-val">RM {k(m.sales)}</span>
            <div className="tr-track">
              <div className="tr-bar" style={{ height: `${(m.sales / max) * 100}%` }}>
                <div className="tr-paid" style={{ height: `${m.sales ? (m.paid / m.sales) * 100 : 0}%` }} />
              </div>
            </div>
            <span className="tr-lbl">{m.short}</span>
          </Link>
        ))}
      </div>
      <p className="sc-note"><span className="tr-key paid" /> paid &nbsp; <span className="tr-key" /> placed, not paid · tap a month to see its days</p>
    </div>
  )
}
