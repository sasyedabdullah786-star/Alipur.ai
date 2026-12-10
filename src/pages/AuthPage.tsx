import { useState, type FormEvent } from 'react'
import { Brand } from '../components/Brand'
import { Icon } from '../components/Icon'
import { ThemeButton } from '../components/SiteHeader'
import { authMessage, useAuth } from '../lib/AuthContext'
import { Link, navigate, setTitle } from '../lib/router'
import { useEffect } from 'react'

export default function AuthPage() {
  const { user, loading, configured, signIn, signUp, googleSignIn, resetPassword, logout } = useAuth()
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  useEffect(() => { setTitle('Account — Alipur AI') }, [])

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true); setError(''); setInfo('')
    try { await fn(); if (done) setInfo(done) } catch (e) { setError(authMessage(e)) } finally { setBusy(false) }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (mode === 'reset') return run(() => resetPassword(email.trim()), 'If an account exists for that email, a reset link is on its way.')
    return run(() => (mode === 'signin' ? signIn(email.trim(), password) : signUp(email.trim(), password)))
  }
  const heading = mode === 'signin' ? 'Welcome back' : mode === 'signup' ? 'Create your account' : 'Reset your password'

  return (
    <div className="auth-page">
      <header className="auth-top"><Brand /><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><ThemeButton /><Link to="/chat" className="btn btn-sm">Back to chat</Link></div></header>
      <main id="main" className="auth-wrap" tabIndex={-1}>
        <div className="auth-card glass-strong">
          {loading ? <p role="status">Checking your account…</p> : user ? (
            <>
              <h1>You’re signed in</h1>
              <p className="lede" style={{ margin: 0 }}>{user.email || 'Your Google account'}</p>
              <Link to="/chat" className="btn btn-primary btn-lg btn-block">Continue to chat</Link>
              <button type="button" className="btn btn-block" onClick={() => void logout().then(() => navigate('/'))}>Sign out</button>
            </>
          ) : (
            <>
              <h1>{heading}</h1>
              <p className="hint">You don’t need an account to ask questions. An account is only used to sign in to administration tools.</p>
              {!configured && <div className="notice notice-warn"><Icon name="info" size={18} /><div className="notice-body">Sign-in is not set up on this deployment yet, so these forms are disabled.</div></div>}
              <form onSubmit={submit} noValidate={false}>
                <div className="field"><label htmlFor="email">Email address</label>
                  <input id="email" className="input" type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
                {mode !== 'reset' && (
                  <div className="field"><label htmlFor="password">Password</label>
                    <div className="pw">
                      <input id="password" className="input" type={show ? 'text' : 'password'} minLength={6} required autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
                      <button type="button" className="icon-btn icon-btn-sm" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}><Icon name={show ? 'eyeOff' : 'eye'} size={18} /></button>
                    </div>
                    {mode === 'signup' && <small>At least 6 characters.</small>}
                  </div>
                )}
                {error && <div className="notice notice-error" role="alert"><Icon name="alert" size={18} /><div className="notice-body">{error}</div></div>}
                {info && <div className="notice notice-ok" role="status"><Icon name="checkCircle" size={18} /><div className="notice-body">{info}</div></div>}
                <button className="btn btn-primary btn-lg btn-block" disabled={busy || !configured}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}</button>
              </form>
              {mode === 'signin' && <button type="button" className="linklike" onClick={() => { setMode('reset'); setError(''); setInfo('') }}>Forgot your password?</button>}
              {mode !== 'reset' && <>
                <div className="auth-divider"><span>or</span></div>
                <button type="button" className="btn btn-block" disabled={busy || !configured} onClick={() => void run(googleSignIn)}>Continue with Google</button>
              </>}
              <p className="auth-switch">
                {mode === 'signup' ? 'Already have an account?' : mode === 'signin' ? 'New here?' : 'Remembered it?'}{' '}
                <button type="button" onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(''); setInfo('') }}>{mode === 'signin' ? 'Create an account' : 'Sign in'}</button>
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
