import { getRecords, getFunnel, rm } from '@/lib/records'
import { supabase, supabaseConfigured } from '@/lib/supabase'
import FunnelBar from '@/app/_components/FunnelBar'
import Stat from '@/app/_components/Stat'
import { requirePage } from '@/lib/auth'
import { can } from '@/lib/perms'
import { getSalesMonth, getMonthlyTrend, rm2 } from '@/lib/sales'
import { getForecast } from '@/lib/sales-insights'
import SalesChart from '@/app/_components/SalesChart'
import SalesTrend from '@/app/_components/SalesTrend'

export const dynamic = 'force-dynamic'

// Count of proposals still waiting on a human YES — the 🙋 number. Guarded so an
// unconfigured/placeholder Supabase returns 0 instantly instead of hanging.
async function proposedCount(): Promise<number> {
  if (!supabaseConfigured) return 0
  const { count, error } = await supabase
    .from('agent_actions')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'proposed')
  if (error) return 0
  return count ?? 0
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  // Everyone signed in reaches the Dashboard, but each part only shows if this
  // person may see the tab it comes from (the owner sees everything).
  const session = await requirePage()
  const { denied } = await searchParams
  const a = session.access
  const show = {
    funnel: can(a, 'leads'),
    cashIn: can(a, 'cash_in'),
    cashOut: can(a, 'cash_out'),
    yes: can(a, 'approvals'),
    sales: can(a, 'sales'),
  }
  const [rows, waiting, sales, trend] = await Promise.all([
    getRecords(),
    show.yes ? proposedCount() : Promise.resolve(0),
    show.sales ? getSalesMonth() : Promise.resolve(null),
    show.sales ? getMonthlyTrend() : Promise.resolve([]),
  ])
  const funnel = getFunnel(rows)
  const forecast = show.sales && trend.length ? await getForecast(trend) : null

  // ── Sales this year so far: every loaded month in the newest year ──
  const ytd = (() => {
    if (!trend.length) return null
    const year = trend[trend.length - 1].month.slice(0, 4)
    const ms = trend.filter(m => m.month.startsWith(year))
    const best = ms.reduce((a, b) => (b.sales > a.sales ? b : a))
    return {
      year,
      range: ms.length > 1 ? `${ms[0].short}–${ms[ms.length - 1].short}` : ms[0].short,
      months: ms.length,
      sales: ms.reduce((a, m) => a + m.sales, 0),
      paid: ms.reduce((a, m) => a + m.paid, 0),
      orders: ms.reduce((a, m) => a + m.orders, 0),
      best,
    }
  })()

  // ── The Money row ───────────────────────────────────────────────
  const sum = (cat: string, statuses?: string[]) =>
    rows
      .filter(r => r.category === cat && (!statuses || statuses.includes((r.status || '').toLowerCase())))
      .reduce((s, r) => s + Number(r.amount || 0), 0)

  const cashIn = sum('cash_in')
  const cashOut = sum('cash_out')
  const net = cashIn - cashOut
  // "Who owes me" = money-in that hasn't landed yet (waiting / overdue / unpaid).
  const owed = sum('cash_in', ['waiting', 'overdue', 'unpaid', 'pending'])

  return (
    <>
      <h1 className="ph">Dashboard</h1>
      <p className="cap">
        {session.kind === 'admin' ? 'The river, the money, and what needs your YES.' : `Welcome, ${session.name}.`}
      </p>
      {denied ? <p className="notice">You don&apos;t have access to that page. Ask the owner if you need it.</p> : null}

      {/* Row 1 — the funnel (whole-business river) */}
      {show.funnel ? <FunnelBar funnel={funnel} /> : null}

      {/* Row 2 — the money + the 🙋 count */}
      {show.cashIn || show.cashOut || show.yes ? (
        <>
          <p className="rowlabel">{show.cashIn || show.cashOut ? 'The Money' : 'Waiting'}</p>
          <div className="grid">
            {show.cashIn ? <Stat label="Cash In" value={rm(cashIn)} /> : null}
            {show.cashOut ? <Stat label="Cash Out" value={rm(cashOut)} /> : null}
            {show.cashIn && show.cashOut ? <Stat label="Net" value={rm(net)} /> : null}
            {show.cashIn ? <Stat label="Who Owes Me" value={rm(owed)} /> : null}
            {show.yes ? <Stat label="🙋 Needs your YES" value={waiting} yes={waiting > 0} href="/approvals" /> : null}
          </div>
        </>
      ) : null}

      {/* Row 3 — marketplace sales (latest month loaded) */}
      {show.sales && sales?.placed ? (
        <>
          {ytd ? (
            <>
              <p className="rowlabel" style={{ marginTop: 22 }}>Sales · Shopee · {ytd.year} so far ({ytd.range})</p>
              <div className="grid">
                <Stat label={`Sales ${ytd.year}`} value={rm2(ytd.sales)} href="/sales" />
                <Stat label="Paid sales" value={rm2(ytd.paid)} />
                <Stat label="Orders" value={ytd.orders.toLocaleString('en-MY')} />
                <Stat label="Avg per month" value={rm2(ytd.sales / ytd.months)} />
                <Stat label="Best month" value={`${ytd.best.short} · ${rm2(ytd.best.sales)}`} />
              </div>
              {forecast ? (
                <div className="grid">
                  {forecast.months.map(m => <Stat key={m.month} label={`${m.short} forecast`} value={rm2(m.sales)} href="/sales" />)}
                  <Stat label={`Next ${forecast.months.length} months`} value={rm2(forecast.total)} href="/sales" />
                </div>
              ) : null}
            </>
          ) : null}
          <p className="rowlabel" style={{ marginTop: 22 }}>Sales · Shopee · {sales.label}</p>
          <div className="grid">
            <Stat label="Sales" value={rm2(sales.placed.sales)} href="/sales" />
            <Stat label="Orders" value={(sales.placed.orders ?? 0).toLocaleString('en-MY')} />
            <Stat label="Avg per order" value={rm2(sales.placed.orders ? sales.placed.sales / sales.placed.orders : 0)} />
            <Stat label="Visitors" value={(sales.placed.visitors ?? 0).toLocaleString('en-MY')} />
            <Stat label="Conversion" value={`${(sales.placed.conversion_rate ?? 0).toFixed(2)}%`} />
          </div>
          <SalesTrend months={trend} current={sales.month} />
          <p className="rowlabel" style={{ marginTop: 6 }}>{sales.label} · day by day</p>
          <SalesChart days={sales.days} />
        </>
      ) : null}

      {!show.funnel && !show.cashIn && !show.cashOut && !show.yes && !show.sales ? (
        <div className="empty">Use the menu to open the sections you have access to.</div>
      ) : null}
    </>
  )
}
