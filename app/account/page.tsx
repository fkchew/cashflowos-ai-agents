import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { PERM_TABS } from '@/lib/perms'
import PasswordForm from './PasswordForm'

export const dynamic = 'force-dynamic'

// My account: who you are, what you can open, change your password, sign out.
// Not guarded by requirePage (that would loop): staff with a temporary password land here.
export default async function Account() {
  const s = await getSession()
  if (!s) redirect('/login')

  const signOut = (
    <form action="/api/logout" method="post" style={{ marginTop: 22 }}>
      <button className="btn ghost" type="submit">Sign out</button>
    </form>
  )

  if (s.kind === 'admin') {
    return (
      <>
        <h1 className="ph">My account</h1>
        <p className="cap">You&apos;re signed in with the owner passcode: full access, including the Admin tab.</p>
        <div className="card-pad">
          <p>To change the owner passcode, update <code>APP_PASSCODE</code> in Vercel → Settings → Environment Variables, then redeploy. Everyone is signed out when it changes.</p>
          {signOut}
        </div>
      </>
    )
  }

  const forced = s.user.must_change_password
  const tabs = PERM_TABS.filter(t => s.user.perms[t.key])
  return (
    <>
      <h1 className="ph">My account</h1>
      <p className="cap">{s.user.full_name} · <code>{s.user.username}</code></p>
      {forced ? <p className="notice">Please choose your own password before you continue.</p> : null}
      <div className="card-pad">
        <p className="rowlabel" style={{ marginTop: 0 }}>Change password</p>
        <PasswordForm forced={forced} />
      </div>
      {!forced ? (
        <div className="card-pad">
          <p className="rowlabel" style={{ marginTop: 0 }}>What you can open</p>
          {tabs.length ? (
            <ul className="permlist">
              {tabs.map(t => <li key={t.key}>{t.label} <span className={`pill ${s.user.perms[t.key] === 'edit' ? 'executed' : 'open'}`}>{s.user.perms[t.key] === 'edit' ? 'view + edit' : 'view'}</span></li>)}
            </ul>
          ) : <p className="cap">No sections yet. Ask the owner to give you access.</p>}
          {signOut}
        </div>
      ) : signOut}
    </>
  )
}
