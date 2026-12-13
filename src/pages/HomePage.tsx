import { useCallback, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { Icon, type IconName } from '../components/Icon'
import { PageLayout } from '../components/PageLayout'
import { HeroScene, HeroSky, useHeroMotion } from '../components/hero/HeroScene'
import { BooksIllustration, BrainIllustration, DomesIllustration, MapIllustration } from '../components/hero/Illustrations'
import { assets, links } from '../lib/brand'
import { useT } from '../lib/i18n'
import { useLanguagePref } from '../lib/prefs'
import { detectTier, type Tier } from '../lib/perf'
import { Link, navigate } from '../lib/router'

const askUrl = (text: string) => `/chat?message=${encodeURIComponent(text)}`

const shortcuts: Array<[IconName, string, string]> = [
  ['mapPin', 'About Alipur', 'Tell me about Alipur'],
  ['book', 'Marja Information', 'Which Marja sources can you answer from?'],
  ['landmark', 'Iranian Institutions', 'Tell me about Iranian institutions and seminaries'],
  ['sparkles', 'General Knowledge', 'Explain how to read a bank passbook'],
]

const cards = [
  { title: 'Alipur Information', text: 'History, places, and local resources.', prompt: 'Tell me about Alipur', art: <MapIllustration /> },
  { title: 'Islamic Knowledge', text: 'Twelver Shia Islam and Marja Guidance.', prompt: 'What is the meaning of Ashura?', art: <DomesIllustration /> },
  { title: 'Iranian Resources', text: 'Institutions and Research.', prompt: 'What is the Qom seminary?', art: <BooksIllustration /> },
  { title: 'General Knowledge', text: 'Answers for everyday questions.', prompt: 'Explain how to read a bank passbook', art: <BrainIllustration /> },
]

const trust: Array<[IconName, string, string]> = [
  ['shieldCheck', 'Reviewed Sources', 'Only approved material is searched'],
  ['phone', 'Light & Phone-friendly', 'Built and tested for small screens'],
  ['languages', 'Multilingual Support', 'English, Kannada, Urdu, Roman Urdu'],
  ['users', 'Built for Our Community', 'Made for the people of Alipur'],
]

const checks = [
  ['You ask', 'In English, Kannada, Urdu or Roman Urdu. For a ruling, Alipur AI first asks which Marja you follow.'],
  ['Approved sources only', 'It searches material a human reviewer approved. Unreviewed imports are never searched.'],
  ['Answer with citations', 'Numbered references open the source and the passage used.'],
  ['Honest when unsure', 'With no approved source, the answer is labelled as general — or it says it cannot verify.'],
]

function Tilt({ to, children }: { to: string; children: React.ReactNode }) {
  const onMove = useCallback((e: PointerEvent<HTMLAnchorElement>) => {
    if (e.pointerType !== 'mouse') return
    const el = e.currentTarget, r = el.getBoundingClientRect()
    el.style.setProperty('--rx', `${(-((e.clientY - r.top) / r.height - 0.5) * 9).toFixed(2)}deg`)
    el.style.setProperty('--ry', `${(((e.clientX - r.left) / r.width - 0.5) * 11).toFixed(2)}deg`)
  }, [])
  const reset = useCallback((e: PointerEvent<HTMLAnchorElement>) => { e.currentTarget.style.setProperty('--rx', '0deg'); e.currentTarget.style.setProperty('--ry', '0deg') }, [])
  return <Link to={to} className="kcard glass" onPointerMove={onMove} onPointerLeave={reset}>{children}</Link>
}

export default function HomePage() {
  const root = useRef<HTMLElement>(null)
  const [tier, setTier] = useState<Tier>(() => detectTier())
  const [q, setQ] = useState('')
  const t = useT()
  const { language } = useLanguagePref()
  useHeroMotion(root, tier)
  const slow = useCallback(() => setTier((v) => (v === 'full' ? 'lite' : v)), [])
  const submit = (e: FormEvent) => { e.preventDefault(); navigate(q.trim() ? askUrl(q.trim().slice(0, 2500)) : '/chat') }

  return (
    <PageLayout title="Alipur AI — Ask. Learn. Explore.">
      <section className={`hero tier-${tier}`} ref={root}>
        <HeroSky tier={tier} />
        <div className="hero-grid">
          <div className="hero-copy">
            <p className="hero-badge glass-pill"><span className="dot" aria-hidden="true" />{t('Your Trusted AI Assistant in Alipur')}</p>
            <h1><span className="h-name">Alipur <em>AI</em></span><span className="h-tag">{t('Ask. Learn. Explore.')}</span></h1>
            <p className="hero-lede">{t('Your intelligent companion for Alipur, Islamic knowledge, Marja resources, and beyond — with verified sources.')}</p>
            <form className="hero-ask glass-pill" onSubmit={submit} role="search" aria-label="Ask Alipur AI">
              <Icon name="sparkles" size={22} className="ask-spark" />
              <label className="sr-only" htmlFor="hero-q">{t('Ask anything...')}</label>
              <input id="hero-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Ask anything...')} maxLength={2500} autoComplete="off" enterKeyHint="send" dir="auto" />
              <button className="ask-send" aria-label="Ask"><Icon name="arrowRight" size={22} /></button>
            </form>
            <ul className="shortcuts" aria-label="Start with a topic">
              {shortcuts.map(([icon, label, prompt]) => (
                <li key={label}><Link to={askUrl(t(prompt))} className="shortcut glass-pill"><Icon name={icon} size={16} />{t(label)}</Link></li>
              ))}
            </ul>
          </div>
          <HeroScene tier={tier} onSlow={slow} />
        </div>
        <a className="scroll-cue" href="#story" aria-label={t('Scroll to explore')}><span className="mouse" aria-hidden="true" />{t('Scroll to explore')}<Icon name="chevronDown" size={16} /></a>
      </section>

      <section className="strip-wrap" id="story" aria-labelledby="strip-h">
        <h2 id="strip-h" className="sr-only">Who is behind Alipur AI</h2>
        <div className="container-wide">
          <div className="brand-strip glass reveal">
            <div className="bs-item reveal" style={{ '--d': '0ms' } as React.CSSProperties}>
              <span className="bs-logo"><img src={assets.alipur} alt="Alipur AI logo" width="72" height="62" decoding="async" /></span>
              <div><b className="bs-name">Alipur <em>AI</em></b><small>For a Smarter Community</small></div>
            </div>
            <span className="bs-arrow" aria-hidden="true"><i /></span>
            <a className="bs-item reveal" href={links.abdi} target="_blank" rel="noopener noreferrer" style={{ '--d': '160ms' } as React.CSSProperties}>
              <span className="bs-logo"><img src={assets.abdi} alt="ABDI — Abdullah's Intelligence logo" width="72" height="65" loading="lazy" decoding="async" /></span>
              <div><small className="bs-pre">A Venture by</small><b className="bs-name">ABDI</b><small>Abdullah’s Intelligence</small></div>
            </a>
            <span className="bs-arrow" aria-hidden="true"><i /></span>
            <a className="bs-item reveal" href={links.abdiXCode} target="_blank" rel="noopener noreferrer" style={{ '--d': '320ms' } as React.CSSProperties}>
              <span className="bs-logo wide"><img src={assets.abdiXCode} alt="ABDI X CODE logo" width="120" height="59" loading="lazy" decoding="async" /></span>
              <div><small className="bs-pre">Built with</small><b className="bs-name">ABDI X CODE</b><small>Innovating Together</small></div>
            </a>
          </div>
        </div>
      </section>

      <section className="features" aria-labelledby="feat-h">
        <div className="container-wide features-grid">
          <div className="features-intro reveal">
            <p className="eyebrow eyebrow-gold eyebrow-line">{t('Powerful Features')}</p>
            <h2 id="feat-h">{language === 'en' ? <>Knowledge at<br />Your <em>Fingertips</em></> : t('Knowledge at your fingertips')}</h2>
            <p>{t('Get accurate, reliable and easy-to-understand information across multiple domains.')}</p>
            <Link to="/knowledge" className="btn btn-outline-gold">{t('Explore Features')} <Icon name="arrowRight" size={16} /></Link>
          </div>
          <ul className="kcards">
            {cards.map((c, i) => (
              <li key={c.title} className="reveal" style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
                <Tilt to={askUrl(t(c.prompt))}>
                  <div className="kart">{c.art}</div>
                  <h3>{t(c.title)}</h3>
                  <p>{t(c.text)}</p>
                  <span className="kgo" aria-hidden="true"><Icon name="arrowRight" size={16} /></span>
                  <span className="sr-only">Ask about this topic</span>
                </Tilt>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section how" aria-labelledby="how-h">
        <div className="container-wide">
          <div className="section-head reveal"><p className="eyebrow eyebrow-gold">{t('How it works')}</p><h2 id="how-h">{t('Answers that show their work.')}</h2><p>Four steps behind every answer — and one plain rule: if it cannot be verified, Alipur AI says so.</p></div>
          <ol className="checks">
            {checks.map(([title, d], i) => <li key={title} className="check reveal" style={{ '--d': `${i * 80}ms` } as React.CSSProperties}><h3>{t(title)}</h3><p>{d}</p></li>)}
          </ol>
        </div>
      </section>

      <div className="container-wide">
        <ul className="trust glass-pill reveal" aria-label="Product qualities">
          {trust.map(([icon, title, d]) => <li key={title}><Icon name={icon} size={20} /><span><b>{title}</b><small>{d}</small></span></li>)}
        </ul>
      </div>
    </PageLayout>
  )
}
