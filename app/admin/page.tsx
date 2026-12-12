import { requireAdmin } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { PERM_TABS, type Perms } from '@/lib/perms'
import { FORMS } from '@/lib/fields'
import { rm } from '@/lib/records'
import AdminForm from './AdminForm'
import { recentSyncs } from '@/lib/sales-sync'
import { driveConfigured, driveAccount } from '@/lib/drive'
import {
  approveUser, rejectUser, savePerms, setUserStatus, resetPassword, createUser, restoreRecord, deleteRecord, syncDriveNow,
} from './actions'

export const dynamic = 'force-dynamic'

type U = {
  id: number; username: string; full_name: string | null; phone: string | null; status: string
  perms: Perms; created_at: string; last_login_at: string | null; must_change_password: boolean
}

const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-MY', { dateStyle: 'medium', timeStyle: 'short' }) : '—')

// One select per tab: No access / View / View + edit. Read-only tabs have no "edit".
function PermFields({ perms }: { perms?: Perms }) {
  return (
    <div className="permgrid">
      {PERM_TABS.map(t => (
        <label key={t.key} className="permcell">
          <span>{t.label}</span>
          <select name={`perm_${t.key}`} defaultValue={perms?.[t.key] ?? 'none'} className="login-input">
            <option value="none">No access</option>
            <option value="view">View</option>
            {t.editable ? <option value="edit">View + edit</option> : null}
          </select>
        </label>
      ))}
    </div>
  )
}

export default async function Admin() {
  await requireAdmin()
  const syncs = await recentSyncs(15)
  const [usersRes, activityRes, archivedRes] = await Promise.all([
    supabase.from('app_users')
      .select('id, username, full_name, phone, status, perms, created_at, last_login_at, must_change_password')
      .order('created_at', { ascending: false }),
    supabase.from('activity_log').select('id, actor, action, summary, created_at').order('created_at', { ascending: false }).limit(100),
    supabase.from('records').select('id, title, category, amount, archived_at, archived_by')
      .not('archived_at', 'is', null).order('archived_at', { ascending: false }),
  ])
  const users = (usersRes.data ?? []) as U[]
  const pending = users.filter(u => u.status === 'pending')
  const staff = users.filter(u => u.status === 'active' || u.status === 'disabled')
  const activity = activityRes.data ?? []
  const archived = archivedRes.data ?? []

  return (
    <>
      <h1 className="ph">Admin 🔐</h1>
      <p className="cap">Approve account requests, choose what each person can see, and keep an eye on changes.</p>
      <nav className="admin-jump">
        <a href="#requests">Requests{pending.length ? ` (${pending.length})` : ''}</a>
        <a href="#staff">Staff ({staff.length})</a>
        <a href="#add">Add staff</a>
        <a href="#activity">Activity</a>
        <a href="#drive">Drive sync</a>
        <a href="#archived">Archived{archived.length ? ` (${archived.length})` : ''}</a>
      </nav>

      {/* ── Requests ─────────────────────────────────────────────── */}
      <p className="rowlabel" id="requests">Account requests</p>
      {pending.length === 0 ? (
        <div className="empty">No requests waiting. New sign-ups appear here, and the bot messages you on Telegram.</div>
      ) : pending.map(u => (
        <div className="agent-card" key={u.id}>
          <p className="ac-name"><span>{u.full_name} · <code>{u.username}</code></span><span className="pill pending">waiting</span></p>
          <p className="ac-role">📞 {u.phone || '—'} · requested {when(u.created_at)}</p>
          <p className="cap" style={{ margin: '12px 0 6px' }}>Choose what they can open, then approve:</p>
          <AdminForm action={approveUser} label="✅ Approve with these tabs">
            <input type="hidden" name="id" value={u.id} />
            <PermFields />
          </AdminForm>
          <AdminForm action={rejectUser} label="❌ Reject" ghost confirmText={`Reject ${u.username}'s request?`}>
            <input type="hidden" name="id" value={u.id} />
          </AdminForm>
        </div>
      ))}

      {/* ── Staff ────────────────────────────────────────────────── */}
      <p className="rowlabel" id="staff">Staff</p>
      {staff.length === 0 ? (
        <div className="empty">No staff accounts yet.</div>
      ) : staff.map(u => (
        <details className="agent-card userrow" key={u.id}>
          <summary>
            <span className="ac-name" style={{ margin: 0 }}>
              <span>{u.full_name || u.username} · <code>{u.username}</code></span>
              <span className={`pill ${u.status === 'active' ? 'executed' : 'rejected'}`}>{u.status === 'active' ? 'active' : 'switched off'}</span>
            </span>
            <span className="ac-role">
              {PERM_TABS.filter(t => u.perms?.[t.key]).map(t => `${t.label}${u.perms[t.key] === 'edit' ? ' ✏️' : ''}`).join(' · ') || 'No tabs'}
              {' · '}last sign-in {when(u.last_login_at)}{u.must_change_password ? ' · must set new password' : ''}
            </span>
          </summary>
          <p className="cap" style={{ margin: '14px 0 6px' }}>📞 {u.phone || '—'} · What they can open (✏️ = can edit):</p>
          <AdminForm action={savePerms} label="Save access">
            <input type="hidden" name="id" value={u.id} />
            <PermFields perms={u.perms} />
          </AdminForm>
          <div className="btnrow" style={{ marginTop: 10, flexWrap: 'wrap' }}>
            <AdminForm action={resetPassword} label="🔑 Reset password" ghost inline
              confirmText={`Reset ${u.username}'s password? They'll be signed out and need the new temporary password.`}>
              <input type="hidden" name="id" value={u.id} />
            </AdminForm>
            {u.status === 'active' ? (
              <AdminForm action={setUserStatus} label="⛔ Switch off" ghost danger inline
                confirmText={`Switch off ${u.username}? They'll be signed out straight away.`}>
                <input type="hidden" name="id" value={u.id} /><input type="hidden" name="to" value="disabled" />
              </AdminForm>
            ) : (
              <AdminForm action={setUserStatus} label="✅ Switch back on" ghost inline>
                <input type="hidden" name="id" value={u.id} /><input type="hidden" name="to" value="active" />
              </AdminForm>
            )}
          </div>
        </details>
      ))}

      {/* ── Add staff ────────────────────────────────────────────── */}
      <p className="rowlabel" id="add">Add a staff account</p>
      <div className="agent-card">
        <AdminForm action={createUser} label="Create account">
          <div className="formrow">
            <label className="fl">Full name *<input className="login-input" name="full_name" required /></label>
            <label className="fl">Username *<input className="login-input" name="username" autoCapitalize="none" required /></label>
            <label className="fl">Phone<input className="login-input" name="phone" type="tel" /></label>
          </div>
          <p className="cap" style={{ margin: '10px 0 6px' }}>What they can open:</p>
          <PermFields />
        </AdminForm>
      </div>

      {/* ── Activity ─────────────────────────────────────────────── */}
      <p className="rowlabel" id="activity">Activity (latest 100)</p>
      {activity.length === 0 ? (
        <div className="empty">Nothing yet. Every add, edit, archive and account change is recorded here.</div>
      ) : (
        <table className="tbl">
          <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
          <tbody>
            {activity.map(a => (
              <tr key={a.id}>
                <td data-label="When">{when(a.created_at)}</td>
                <td data-label="Who"><span className={`pill ${a.actor === 'admin' ? 'executed' : 'open'}`}>{a.actor === 'admin' ? 'owner' : a.actor}</span></td>
                <td data-label="What">{a.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* ── Archived ─────────────────────────────────────────────── */}
      {/* ── Google Drive sync ───────────────────────────────────── */}
      <p className="rowlabel" id="drive">Google Drive sync · Sales Data folder</p>
      <div className="agent-card">
        {driveConfigured() ? (
          <p className="ac-role">🤖 Connected as <code>{driveAccount()}</code>. New or changed Shopee files are imported every morning (8am).</p>
        ) : (
          <p className="ac-role">⚪ Not connected yet. Add <code>GOOGLE_SERVICE_ACCOUNT_JSON</code> and <code>DRIVE_FOLDER_ID</code> in Vercel, then redeploy.</p>
        )}
        <AdminForm action={syncDriveNow} label="🔄 Sync now" inline />
        <AdminForm action={syncDriveNow} label="Re-import every file" ghost inline confirmText="Re-read every file in the folder? Existing figures are updated, nothing is deleted.">
          <input type="hidden" name="force" value="1" />
        </AdminForm>
        {syncs.length ? (
          <table className="tbl" style={{ marginTop: 12 }}>
            <thead><tr><th>File</th><th>Type</th><th>Result</th><th>When</th></tr></thead>
            <tbody>{syncs.map(s => (
              <tr key={s.name + s.synced_at}>
                <td data-label="File">{s.name}</td>
                <td data-label="Type">{s.kind === 'shop_stats' ? 'Shop stats' : s.kind === 'ads' ? 'Ads report' : '—'}</td>
                <td data-label="Result">{s.status === 'imported' ? '✅ ' : s.status === 'error' ? '⚠️ ' : '⏭️ '}{s.message}</td>
                <td data-label="When">{when(s.synced_at)}</td>
              </tr>))}
            </tbody>
          </table>
        ) : <p className="cap" style={{ marginTop: 10 }}>No files synced yet.</p>}
      </div>

      <p className="rowlabel" id="archived">Archived entries</p>
      {archived.length === 0 ? (
        <div className="empty">Nothing archived. When someone archives an entry it lands here, and you can restore it or delete it for good.</div>
      ) : (
        <table className="tbl">
          <thead><tr><th>Entry</th><th>Tab</th><th>Archived</th><th></th></tr></thead>
          <tbody>
            {archived.map(r => (
              <tr key={r.id}>
                <td data-label="Entry">{r.title}{Number(r.amount) ? ` · ${rm(Number(r.amount))}` : ''}</td>
                <td data-label="Tab">{FORMS[r.category]?.noun ?? r.category}</td>
                <td data-label="Archived">{when(r.archived_at)} by {r.archived_by === 'admin' ? 'owner' : r.archived_by}</td>
                <td data-label="">
                  <div className="btnrow">
                    <AdminForm action={restoreRecord} label="Restore" ghost inline><input type="hidden" name="id" value={r.id} /></AdminForm>
                    <AdminForm action={deleteRecord} label="Delete for good" ghost danger inline
                      confirmText={`Permanently delete "${r.title}"? This cannot be undone.`}>
                      <input type="hidden" name="id" value={r.id} />
                    </AdminForm>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
