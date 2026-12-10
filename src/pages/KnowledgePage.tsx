import { Icon, type IconName } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { areas } from '../lib/content'
import { Link } from '../lib/router'

const askUrl = (t: string) => `/chat?message=${encodeURIComponent(t)}`
const capabilities: Array<[IconName, string, string]> = [
  ['book', 'Answers with citations', 'Numbered references open the source, its publisher and the passage used.'],
  ['shieldCheck', 'Approved sources only', 'Local and religious material is searchable only after a human reviewer approves it.'],
  ['users', 'Marja separation', 'Ask by the Marja you follow. Rulings from different authorities are never mixed.'],
  ['languages', 'Four languages', 'English, Kannada, Urdu and Roman Urdu. Non-English interface text is awaiting native-speaker review.'],
  ['lock', 'Private by default', 'Conversation history stays on your device. No account is needed to ask.'],
  ['phone', 'Built for phones', 'Light pages, large touch targets, and reduced-motion support.'],
]

export default function KnowledgePage() {
  return (
    <PageLayout title="Knowledge — Alipur AI">
      <PageHero eyebrow="Knowledge" title="Five areas. One honest rule.">What Alipur AI can talk about, and how it keeps each area separate. Pick a question to try it.</PageHero>
      <section className="section"><div className="container">
        <div className="grid-3">
          {areas.map((a, i) => (
            <article className="tile reveal" key={a.id} style={{ '--d': `${i * 70}ms` } as React.CSSProperties}>
              <h3>{a.title}</h3><p>{a.text}</p>
              <Link className="link-arrow" to={askUrl(a.prompt)}>Try: “{a.prompt}” <Icon name="arrowRight" size={16} /></Link>
              <small className="cite">{a.note}</small>
            </article>
          ))}
        </div>
      </div></section>
      <section className="section"><div className="container">
        <div className="section-head"><p className="eyebrow eyebrow-gold">What is built</p><h2>Everything here is in the product.</h2><p>Nothing in this list is a promise.</p></div>
        <div className="grid-3">
          {capabilities.map(([icon, title, text]) => <article className="tile reveal" key={title}><div className="tile-icon"><Icon name={icon} size={22} /></div><h3>{title}</h3><p>{text}</p></article>)}
        </div>
        <p style={{ marginTop: 28 }}><Link to="/chat" className="btn btn-primary btn-lg">Try it</Link></p>
      </div></section>
    </PageLayout>
  )
}
