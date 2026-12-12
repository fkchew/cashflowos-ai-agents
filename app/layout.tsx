import './globals.css'
import type { Metadata, Viewport } from 'next'
import Link from 'next/link'
import Nav from './_components/Nav'
import BottomNav from './_components/BottomNav'
import ConnStatus from './_components/ConnStatus'
import { getPendingCount } from '@/lib/records'
import { getSession } from '@/lib/auth'
import { can, PERM_TABS } from '@/lib/perms'
import { supabase, supabaseConfigured } from '@/lib/supabase'

export const metadata: Metadata = {
  title: 'ZUS Furniture',
  description: 'Your Money Robot — one AI HQ for the whole business.',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'ZUS Furniture', statusBarStyle: 'default' },
  icons: { icon: '/icons/logo.png', apple: '/icons/apple-touch-icon.png' },
}

// theme-color drives the phone status-bar tint when installed to the home screen.
export const viewport: Viewport = {
  themeColor: '#FAF7F2',
  width: 'device-width',
  initialScale: 1,
}

async function pendingSignups(): Promise<number> {
  if (!supabaseConfigured) return 0
  const { count } = await supabase.from('app_users').select('id', { count: 'exact', head: true }).eq('status', 'pending')
  return count ?? 0
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession()

  // Not signed in (lock screen / signup): no menu at all.
  if (!session) {
    return (
      <html lang="en">
        <body>{children}</body>
      </html>
    )
  }

  const isAdmin = session.kind === 'admin'
  // Dashboard is always reachable; it only shows the parts this person may see.
  const visible = ['/', ...PERM_TABS.filter(t => can(session.access, t.key)).map(t => t.href)]
  const [pending, signups] = await Promise.all([
    can(session.access, 'approvals') ? getPendingCount() : Promise.resolve(0),
    isAdmin ? pendingSignups() : Promise.resolve(0),
  ])

  return (
    <html lang="en">
      <body>
        <div className="app">
          {/* Desktop sidebar — hidden on phones (BottomNav takes over ≤768px). */}
          <aside className="side">
            <div className="brand"><img className="logo" src="/icons/logo.png" alt="" aria-hidden="true" /> ZUS Furniture</div>
            <Nav pendingCount={pending} visible={visible} isAdmin={isAdmin} adminBadge={signups} />
            <div className="whoami">
              <p className="who-name">{session.name}{isAdmin ? <span className="pill executed">admin</span> : null}</p>
              <div className="who-links">
                <Link href="/account">My account</Link>
                <form action="/api/logout" method="post"><button className="linkbtn" type="submit">Sign out</button></form>
              </div>
            </div>
          </aside>
          <main className="main"><ConnStatus />{children}</main>
        </div>
        {/* Phone bottom bar — hidden on desktop. */}
        <BottomNav visible={visible} isAdmin={isAdmin} />
      </body>
    </html>
  )
}
