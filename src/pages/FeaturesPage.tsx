import { Icon, type IconName } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { Link } from '../lib/router'

const items: Array<[IconName, string, string]> = [
  ['book', 'Answers with citations', 'Numbered references open the source, its publisher and the passage used.'],
  ['shieldCheck', 'Approved sources only', 'Local and religious material is searchable only after a human reviewer approves it.'],
  ['users', 'Marja separation', 'Ask by the Marja you follow. Rulings from different authorities are never mixed.'],
  ['languages', 'Four languages', 'English, Kannada, Urdu and Roman Urdu. Non-English interface text is awaiting native-speaker review.'],
  ['lock', 'Private by default', 'Conversation history stays on your device. No account is needed to ask.'],
  ['phone', 'Built for phones', 'Light pages, large touch targets, and reduced-motion support.'],
]
export default function FeaturesPage() {
  return (
    <PageLayout title="Features — Alipur AI">
      <PageHero eyebrow="Features" title="What it does, plainly.">Everything here is built and in the product. Nothing is a promise.</PageHero>
      <section className="section"><div className="container"><div className="grid-3">
        {items.map(([icon, title, text]) => <article className="tile" key={title}><div className="tile-icon"><Icon name={icon} size={22} /></div><h3>{title}</h3><p>{text}</p></article>)}
      </div>
      <p style={{ marginTop: 28 }}><Link to="/chat" className="btn btn-primary btn-lg">Try it</Link></p></div></section>
    </PageLayout>
  )
}
