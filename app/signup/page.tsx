'use client'
import { useActionState } from 'react'
import Link from 'next/link'
import { requestAccount, type SignupResult } from './actions'

// Request an account. Excluded from the gate in proxy.ts so new staff can reach it.
export default function Signup() {
  const [state, action, pending] = useActionState<SignupResult, FormData>(requestAccount, null)

  return (
    <div className="login-wrap">
      <form className="login-card" action={action}>
        <div className="brand" style={{ marginBottom: 8 }}>
          <img className="logo" src="/icons/logo.png" alt="" aria-hidden="true" /> ZUS Furniture
        </div>
        <h1 className="ph" style={{ fontSize: 18 }}>Request an account</h1>

        {state?.ok ? (
          <>
            <p className="login-ok">{state.message}</p>
            <Link className="btn" href="/login" style={{ display: 'block', textAlign: 'center', marginTop: 14 }}>Back to sign in</Link>
          </>
        ) : (
          <>
            <p className="cap" style={{ margin: '4px 0 16px' }}>The owner will approve your request and choose what you can see.</p>
            <label className="fl">Full name<input className="login-input" name="full_name" autoComplete="name" required /></label>
            <label className="fl">Phone number<input className="login-input" name="phone" type="tel" autoComplete="tel" required /></label>
            <label className="fl">Username<input className="login-input" name="username" autoComplete="username" autoCapitalize="none" required /></label>
            <label className="fl">Password (8+ characters)<input className="login-input" name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
            <label className="fl">Type the password again<input className="login-input" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></label>
            {state && !state.ok ? <p className="login-error">{state.message}</p> : null}
            <button className="btn" type="submit" disabled={pending} style={{ width: '100%', marginTop: 12 }}>
              {pending ? 'Sending…' : 'Send request'}
            </button>
            <div className="login-links"><Link href="/login">← Back to sign in</Link></div>
          </>
        )}
      </form>
    </div>
  )
}
