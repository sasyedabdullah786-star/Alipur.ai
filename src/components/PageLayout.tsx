import { useEffect, type ReactNode } from 'react'
import { SiteHeader } from './SiteHeader'
import { SiteFooter } from './SiteFooter'
import { ChatWidget } from './ChatWidget'
import { setTitle } from '../lib/router'

/** Shared chrome for public pages: skip link, header, <main> landmark, footer, scroll reveal. */
export function PageLayout({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => { setTitle(title) }, [title])

  useEffect(() => {
    const root = document.documentElement
    root.classList.add('js-reveal')
    const items = [...document.querySelectorAll<HTMLElement>('main .reveal:not(.in)')]
    if (!('IntersectionObserver' in window)) { items.forEach((el) => el.classList.add('in')); return }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('in'); observer.unobserve(entry.target) }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
    items.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  })

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <SiteHeader />
      <main id="main" tabIndex={-1}>{children}</main>
      <SiteFooter />
      <ChatWidget />
    </>
  )
}
