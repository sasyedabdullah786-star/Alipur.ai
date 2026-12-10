import { useEffect, useRef, useState } from 'react'
import { Brand } from './Brand'
import { Icon } from './Icon'
import { Link, useLocation } from '../lib/router'
import { useTheme } from '../lib/prefs'

const nav = [
  ['/about', 'About Alipur'],
  ['/features', 'What it does'],
  ['/sources', 'Sources'],
  ['/project', 'The project'],
] as const

export function ThemeButton() {
  const { theme, cycle } = useTheme()
  const label = theme === 'system' ? 'System' : theme === 'dark' ? 'Dark' : 'Light'
  return (
    <button className="icon-btn" onClick={cycle} aria-label={`Theme: ${label}. Tap to change.`} title={`Theme: ${label}`}>
      <Icon name={theme === 'system' ? 'monitor' : theme === 'dark' ? 'moon' : 'sun'} size={19} />
    </button>
  )
}

export function SiteHeader({ overlay = false }: { overlay?: boolean }) {
  const { path } = useLocation()
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const sheet = useRef<HTMLDivElement>(null)

  useEffect(() => { setOpen(false) }, [path])

  useEffect(() => {
    if (!open) return
    const root = document.documentElement
    const previous = root.style.overflow
    root.style.overflow = 'hidden'
    sheet.current?.querySelector<HTMLElement>('a,button')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); toggle.current?.focus() }
      if (event.key === 'Tab' && sheet.current) {
        const items = [...sheet.current.querySelectorAll<HTMLElement>('a,button')]
        const first = items[0], last = items[items.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => { root.style.overflow = previous; document.removeEventListener('keydown', onKey) }
  }, [open])

  return (
    <header className={`site-header${overlay ? ' is-overlay' : ''}`}>
      <div className="site-header-inner">
        <Brand />
        <nav className="site-nav" aria-label="Main">
          {nav.map(([to, label]) => <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>{label}</Link>)}
        </nav>
        <div className="site-header-actions">
          <ThemeButton />
          <Link to="/chat" className="btn btn-primary btn-sm header-cta">Ask a question</Link>
          <button ref={toggle} className="icon-btn menu-btn" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="nav-sheet" onClick={() => setOpen(!open)}>
            <Icon name={open ? 'close' : 'menu'} size={22} />
          </button>
        </div>
      </div>
      {open && (
        <div id="nav-sheet" className="nav-sheet" ref={sheet} role="dialog" aria-modal="true" aria-label="Menu">
          <nav aria-label="Mobile">
            <Link to="/">Home</Link>
            {nav.map(([to, label]) => <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>{label}</Link>)}
            <Link to="/faq">Help &amp; FAQ</Link>
            <Link to="/contact">Contact</Link>
          </nav>
          <Link to="/chat" className="btn btn-primary btn-lg btn-block">Ask a question <Icon name="arrowRight" size={18} /></Link>
        </div>
      )}
    </header>
  )
}
