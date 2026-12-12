'use client'
import { useActionState } from 'react'
import Link from 'next/link'
import { changePassword, type PwResult } from './actions'

export default function PasswordForm({ forced }: { forced: boolean }) {
  const [state, action, pending] = useActionState<PwResult, FormData>(changePassword, null)
  if (state?.ok) {
    return (
      <>
        <p className="login-ok">{state.message}</p>
        {forced ? <Link className="btn" href="/" style={{ marginTop: 12, display: 'inline-block' }}>Continue to the app</Link> : null}
      </>
    )
  }
  return (
    <form action={action} className="rec-form">
      <label className="fl">{forced ? 'Temporary password (the one you just used)' : 'Current password'}
        <input className="login-input" name="current" type="password" autoComplete="current-password" required /></label>
      <label className="fl">New password (8+ characters)
        <input className="login-input" name="next" type="password" autoComplete="new-password" minLength={8} required /></label>
      <label className="fl">Type the new password again
        <input className="login-input" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></label>
      {state && !state.ok ? <p className="login-error">{state.message}</p> : null}
      <button className="btn" type="submit" disabled={pending} style={{ marginTop: 12 }}>{pending ? 'Saving…' : 'Change password'}</button>
    </form>
  )
}
