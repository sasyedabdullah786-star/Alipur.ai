import { useEffect, useState, type ReactNode } from 'react'
import { Brand } from './Brand'
import { useT } from '../lib/i18n'
import { store, useLanguagePref, type Language } from '../lib/prefs'
import { Link, navigate, useLocation } from '../lib/router'
import { getInvite, rememberInvite, RESERVED, SLUG_RE, useSiteAccess } from '../lib/siteAccess'
import '../styles/access.css'

const LANGS: Array<[Language, string]> = [['en', 'English'], ['kn', 'ಕನ್ನಡ'], ['ur', 'اردو'], ['roman-ur', 'Roman Urdu']]
const loader = <div className="route-loading" role="status"><div className="loader" /><span className="sr-only">Loading…</span></div>

function InviteEntry({ slug, fallback }: { slug: string; fallback: ReactNode }) {
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    let live = true
    setInvalid(false)
    getInvite(slug).then((invite) => {
      if (!live) return
      if (!invite?.active) return setInvalid(true)
      rememberInvite(slug)
      navigate('/', { replace: true })
    }).catch(() => { if (live) setInvalid(true) })
    return () => { live = false }
  }, [slug])
  return <>{invalid ? fallback : loader}</>
}

export function Gate({ children }: { children: ReactNode }) {
  const { path } = useLocation()
  const { setLanguage } = useLanguagePref()
  const [chosen, setChosen] = useState(() => store.get('alipur-language') !== null)
  const access = useSiteAccess()
  const t = useT()
  const slug = path.slice(1).toLowerCase()

  const picker = !chosen && (
    <div className="access-screen" role="dialog" aria-modal="true" aria-labelledby="pick-h">
      <div className="access-box">
        <Brand />
        <h1 id="pick-h">Choose your language</h1>
        <p lang="kn">ನಿಮ್ಮ ಭಾಷೆಯನ್ನು ಆಯ್ಕೆಮಾಡಿ</p>
        <p lang="ur" dir="rtl">اپنی زبان منتخب کریں</p>
        {LANGS.map(([id, name], i) => (
          <button key={id} type="button" className="btn btn-lg btn-block" autoFocus={i === 0} onClick={() => { setLanguage(id); setChosen(true) }}>{name}</button>
        ))}
      </div>
    </div>
  )

  const blockedScreen = picker || (
    <main className="access-screen">
      <div className="access-box">
        <Brand />
        <h1>{t('Coming soon')}</h1>
        <p>{t('Alipur AI is in private testing. If you have an invite link, open it to continue.')}</p>
        <Link to="/auth" className="text-link">{t('Sign In')}</Link>
      </div>
    </main>
  )

  if (SLUG_RE.test(slug) && !RESERVED.includes(slug)) {
    const inviteFallback = access === 'loading' ? loader : access === 'blocked' ? blockedScreen : children
    return <InviteEntry slug={slug} fallback={inviteFallback} />
  }
  if (/^\/(admin|auth|login|privacy)(\/|$)/.test(path)) return <>{children}</>
  if (access === 'loading') return loader
  if (access === 'blocked') return blockedScreen

  return (
    <>
      <div style={{ display: 'contents' }} ref={(el) => { el?.toggleAttribute('inert', !chosen) }}>{children}</div>
      {picker}
    </>
  )
}
