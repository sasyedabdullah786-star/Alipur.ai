import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react'

/**
 * Minimal History-API router. Keeps the bundle small and gives us the three
 * things a content site needs: client navigation, scroll/hash restoration and
 * focus management (so keyboard and screen-reader users land on new content).
 */
const EVENT = 'alipur:navigate'

function snapshot() {
  return window.location.pathname + window.location.search + window.location.hash
}
function subscribe(callback: () => void) {
  window.addEventListener('popstate', callback)
  window.addEventListener(EVENT, callback)
  return () => {
    window.removeEventListener('popstate', callback)
    window.removeEventListener(EVENT, callback)
  }
}

export function useLocation() {
  const full = useSyncExternalStore(subscribe, snapshot, () => '/')
  const url = new URL(full, window.location.origin)
  return { path: url.pathname.replace(/\/+$/, '') || '/', search: url.search, hash: url.hash, params: url.searchParams }
}

let firstNavigation = true

export function navigate(to: string, options: { replace?: boolean; scroll?: boolean } = {}) {
  const target = new URL(to, window.location.origin)
  if (target.origin !== window.location.origin) {
    window.location.href = to
    return
  }
  const next = target.pathname + target.search + target.hash
  if (next !== snapshot()) {
    if (options.replace) window.history.replaceState({}, '', next)
    else window.history.pushState({}, '', next)
    window.dispatchEvent(new Event(EVENT))
  }
  if (options.scroll !== false) restoreScroll(target.hash)
}

/** After the route renders: scroll to hash or top, and move focus into <main>. */
export function restoreScroll(hash: string) {
  requestAnimationFrame(() => {
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)))
      if (el) { el.scrollIntoView({ block: 'start' }); return }
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior })
    if (!firstNavigation) document.getElementById('main')?.focus({ preventScroll: true })
    firstNavigation = false
  })
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }

export function Link({ to, onClick, target, ...rest }: LinkProps) {
  const external = /^(https?:)?\/\//.test(to) || to.startsWith('mailto:') || to.startsWith('tel:')
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || external || target === '_blank') return
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(to)
  }
  return <a href={to} target={target} onClick={handle} {...(external && target === '_blank' ? { rel: 'noopener noreferrer' } : {})} {...rest} />
}

/** Keep the document title in sync with the current page. */
export function setTitle(title: string) {
  document.title = title === 'Alipur AI' ? 'Alipur AI — Knowledge, closer to home' : `${title} — Alipur AI`
}
