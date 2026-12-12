import type { SalesRow } from '@/lib/sales'

// A simple daily sales bar chart (pure CSS, no chart library). Hover a bar for
// that day's sales and orders. Day numbers are labelled every 5 days.
export default function SalesChart({ days }: { days: SalesRow[] }) {
  if (!days.length) return null
  const max = Math.max(...days.map(d => d.sales), 1)
  const best = days.reduce((a, b) => (b.sales > a.sales ? b : a))
  const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return (
    <div className="saleschart">
      <div className="sc-bars" role="img" aria-label={`Daily sales, best day ${best.period_start} at ${rm(best.sales)}`}>
        {days.map(d => {
          const day = Number(d.period_start.slice(8))
          return (
            <div className="sc-col" key={d.period_start} title={`${d.period_start}: ${rm(d.sales)} · ${d.orders ?? 0} orders`}>
              <div className={`sc-bar${d === best ? ' best' : ''}`} style={{ height: `${Math.max((d.sales / max) * 100, d.sales ? 2 : 0)}%` }} />
              <span className="sc-day">{day === 1 || day % 5 === 0 ? day : ''}</span>
            </div>
          )
        })}
      </div>
      <p className="sc-note">Best day: {Number(best.period_start.slice(8))} {new Date(best.period_start).toLocaleDateString('en-MY', { month: 'short' })} · {rm(best.sales)} from {best.orders ?? 0} orders</p>
    </div>
  )
}
