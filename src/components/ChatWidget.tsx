import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { Link, useLocation } from '../lib/router'

type Status = 'checking' | 'online' | 'offline'

/** Honest availability: "Online" only while the API's health endpoint actually answers. */
function useServiceStatus(): Status {
  const [status, setStatus] = useState<Status>('checking')
  useEffect(() => {
    let cancelled = false
    const check = async () => {
      try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000)
        const r = await fetch('/api/health', { signal: c.signal, cache: 'no-store' }); clearTimeout(t)
        if (!cancelled) setStatus(r.ok ? 'online' : 'offline')
      } catch { if (!cancelled) setStatus('offline') }
    }
    void check()
    const id = setInterval(check, 60_000)
    const onVis = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', onVis)
    return () => { cancelled = true; clearInterval(id); document.removeEventListener('visibilitychange', onVis) }
  }, [])
  return status
}

export function ChatWidget() {
  const { path } = useLocation()
  const status = useServiceStatus()
  if (path.startsWith('/chat') || path.startsWith('/auth') || path.startsWith('/admin')) return null
  const label = status === 'online' ? 'Online' : status === 'offline' ? 'Offline' : 'Checking…'
  return (
    <Link to="/chat" className={`chat-widget glass is-${status}`} aria-label={`Chat with Alipur AI. Service status: ${label}`}>
      <span className="cw-text">
        <span className="cw-status"><span className="cw-dot" aria-hidden="true" />{label}</span>
        <b>Chat with Alipur AI</b>
        <small>Anytime, Anywhere.</small>
      </span>
      <span className="cw-btn" aria-hidden="true"><Icon name="chat" size={24} /></span>
    </Link>
  )
}
