import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Brand } from './Brand'
import { Icon, type IconName } from './Icon'
import { Link, useLocation } from '../lib/router'
import { useTheme } from '../lib/prefs'
import { useAuth } from '../lib/AuthContext'
import { useT } from '../lib/i18n'

const nav: Array<[string, string, IconName]> = [
  ['/', 'Home', 'home'],
  ['/about', 'About', 'info'],
  ['/knowledge', 'Knowledge', 'book'],
  ['/sources', 'Sources', 'shieldCheck'],
  ['/contact', 'Contact', 'mail'],
]
const more: Array<[string, string]> = [['/abdi', 'ABDI'], ['/abdi-x-code', 'ABDI X CODE'], ['/faq', 'Help & FAQ'], ['/privacy', 'Privacy'], ['/profile', 'My profile']]

/** Light/dark switch. Flips whatever is showing now; "match my device" is chosen in Settings and is the first-visit default. */
export function ThemeButton() {
  const { resolved, toggle } = useTheme()
  return (
    <button className="theme-toggle" onClick={toggle} role="switch" aria-checked={resolved === 'dark'} aria-label="Dark mode" title={resolved === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
      <span className="tt-icon tt-sun"><Icon name="sun" size={16} /></span>
      <span className="tt-icon tt-moon"><Icon name="moon" size={16} /></span>
      <span className="tt-thumb" aria-hidden="true" />
    </button>
  )
}

export function SiteHeader() {
  const { path } = useLocation()
  const { user, loading } = useAuth()
  const t = useT()
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const rail = useRef<HTMLElement>(null)
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null)

  useEffect(() => { setOpen(false) }, [path])

  // Sliding gold indicator under the active link.
  const activeIndex = nav.findIndex(([to]) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`)))
  useLayoutEffect(() => {
    const el = rail.current
    if (!el) return
    const measure = () => {
      const link = activeIndex >= 0 ? el.querySelectorAll<HTMLElement>('a')[activeIndex] : null
      setInd(link ? { x: link.offsetLeft, w: link.offsetWidth } : null)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    document.fonts?.ready.then(measure)
    return () => ro.disconnect()
  }, [activeIndex])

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

  const account = !loading && user
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Brand />
        <nav className="site-nav glass-pill" aria-label="Main" ref={rail}>
          {ind && <span className="nav-ind" aria-hidden="true" style={{ transform: `translateX(${ind.x}px)`, width: ind.w }} />}
          {nav.map(([to, label, icon], i) => (
            <Link key={to} to={to} aria-current={i === activeIndex ? 'page' : undefined}><Icon name={icon} size={17} />{t(label)}</Link>
          ))}
        </nav>
        <div className="site-header-actions">
          <ThemeButton />
          <Link to="/profile" className="icon-btn glass-pill header-profile" aria-label={t('My profile')} title={t('My profile')}><Icon name="languages" size={19} /></Link>
          <Link to="/auth" className="btn btn-gold btn-sm header-cta"><Icon name={account ? 'users' : 'logout'} size={16} style={account ? undefined : { transform: 'scaleX(-1)' }} />{t(account ? 'Account' : 'Sign In')}</Link>
          <button ref={toggle} className="icon-btn menu-btn glass-pill" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="nav-sheet" onClick={() => setOpen(!open)}>
            <Icon name={open ? 'close' : 'menu'} size={22} />
          </button>
        </div>
      </div>
      {open && (
        <div id="nav-sheet" className="nav-sheet" ref={sheet} role="dialog" aria-modal="true" aria-label="Menu">
          <nav aria-label="Mobile">
            {nav.map(([to, label, icon], i) => <Link key={to} to={to} aria-current={i === activeIndex ? 'page' : undefined}><Icon name={icon} size={22} />{t(label)}</Link>)}
            <div className="nav-more">{more.map(([to, label]) => <Link key={to} to={to}>{t(label)}</Link>)}</div>
          </nav>
          <div className="nav-sheet-actions">
            <Link to="/chat" className="btn btn-primary btn-lg btn-block">{t('Ask a question')} <Icon name="arrowRight" size={18} /></Link>
            <Link to="/auth" className="btn btn-gold btn-lg btn-block">{t(account ? 'Account' : 'Sign In')}</Link>
          </div>
        </div>
      )}
    </header>
  )
}
