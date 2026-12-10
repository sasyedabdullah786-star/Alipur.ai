import { Icon } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { links } from '../lib/brand'

export default function ContactPage() {
  return (
    <PageLayout title="Contact — Alipur AI">
      <PageHero eyebrow="Contact" title="Tell us what to fix.">Wrong answer, missing source, or an idea? Message the project team on WhatsApp.</PageHero>
      <section className="section"><div className="container container-narrow">
        <a className="btn btn-primary btn-lg" href={`${links.whatsapp}?text=${encodeURIComponent('Hello, I have feedback about Alipur AI: ')}`} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={18} /> Message on WhatsApp</a>
        <div className="prose" style={{ marginTop: 32 }}>
          <h2>Reporting a wrong answer</h2>
          <p>Please include the question you asked, the answer you received, what is wrong, and a reliable source if you have one. Do not send passwords or private documents.</p>
        </div>
      </div></section>
    </PageLayout>
  )
}
