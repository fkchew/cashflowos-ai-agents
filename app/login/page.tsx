'use client'
import { useState } from 'react'
import Link from 'next/link'

// The lock screen. Staff sign in with username + password; the owner can switch
// to the passcode. This page is EXCLUDED from the gate in proxy.ts.
const REASONS: Record<string, string> = {
  wrong_passcode: "That code didn't match. Try again.",
  wrong_login: "Username or password didn't match. Try again.",
  pending: 'Your account is waiting for approval. You can sign in once the owner approves it.',
  disabled: 'This account is switched off. Ask the owner if you think this is a mistake.',
  locked: 'Too many wrong tries. Wait 15 minutes, or ask the owner to reset your password.',
  no_passcode_set: "No passcode is set yet, so there's nothing to unlock. Just open the app.",
}

export default function Login() {
  const [mode, setMode] = useState<'staff' | 'owner'>('staff')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [passcode, setPasscode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'owner' ? { passcode } : { username, password }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.ok) {
        window.location.href = '/'
        return
      }
      setError(REASONS[body.reason] ?? 'That did not work. Try again.')
    } catch {
      setError('Something went wrong reaching the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const ready = mode === 'owner' ? !!passcode : !!username && !!password

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="brand" style={{ marginBottom: 8 }}>
          <img className="logo" src="/icons/logo.png" alt="" aria-hidden="true" /> ZUS Furniture
        </div>
        <h1 className="ph" style={{ fontSize: 18 }}>{mode === 'owner' ? 'Owner passcode' : 'Sign in'}</h1>
        <p className="cap" style={{ margin: '4px 0 16px' }}>
          {mode === 'owner' ? 'The owner passcode opens everything.' : 'Use the username and password you signed up with.'}
        </p>

        {mode === 'owner' ? (
          <input className="login-input" type="password" autoComplete="current-password" placeholder="Passcode"
            value={passcode} onChange={e => setPasscode(e.target.value)} autoFocus />
        ) : (
          <>
            <input className="login-input" type="text" autoComplete="username" autoCapitalize="none" placeholder="Username"
              value={username} onChange={e => setUsername(e.target.value)} autoFocus />
            <input className="login-input" type="password" autoComplete="current-password" placeholder="Password"
              value={password} onChange={e => setPassword(e.target.value)} style={{ marginTop: 10 }} />
          </>
        )}

        {error ? <p className="login-error">{error}</p> : null}
        <button className="btn" type="submit" disabled={busy || !ready} style={{ width: '100%', marginTop: 12 }}>
          {busy ? 'Checking…' : mode === 'owner' ? 'Unlock' : 'Sign in'}
        </button>

        <div className="login-links">
          {mode === 'staff' ? (
            <>
              <Link href="/signup">Request an account</Link>
              <button type="button" className="linkbtn" onClick={() => { setMode('owner'); setError('') }}>Owner? Use passcode</button>
            </>
          ) : (
            <button type="button" className="linkbtn" onClick={() => { setMode('staff'); setError('') }}>← Staff sign in</button>
          )}
        </div>
      </form>
    </div>
  )
}
