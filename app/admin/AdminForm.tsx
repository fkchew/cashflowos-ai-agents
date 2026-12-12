'use client'
import { useActionState } from 'react'
import type { AdminResult } from './actions'

// Wraps one owner-only server action: shows the result line, and (for password
// resets / new accounts) the one-time temporary password in a copyable box.
export default function AdminForm({ action, label, children, confirmText, ghost, danger, inline }: {
  action: (p: AdminResult, f: FormData) => Promise<AdminResult>
  label: string
  children?: React.ReactNode
  confirmText?: string
  ghost?: boolean
  danger?: boolean
  inline?: boolean
}) {
  const [state, run, pending] = useActionState<AdminResult, FormData>(action, null)
  return (
    <form action={run} className={inline ? 'af inline' : 'af'}
      onSubmit={e => { if (confirmText && !confirm(confirmText)) e.preventDefault() }}>
      {children}
      <button className={`btn${ghost ? ' ghost' : ''}${danger ? ' danger' : ''}`} type="submit" disabled={pending}>
        {pending ? '…' : label}
      </button>
      {state ? <p className={state.ok ? 'af-ok' : 'login-error'}>{state.message}</p> : null}
      {state?.secret ? (
        <p className="secretbox">
          <code>{state.secret}</code>
          <button type="button" className="linkbtn" onClick={() => navigator.clipboard?.writeText(state.secret!)}>Copy</button>
          <span className="cap" style={{ display: 'block', margin: '6px 0 0' }}>Shown once. It won&apos;t be shown again.</span>
        </p>
      ) : null}
    </form>
  )
}
