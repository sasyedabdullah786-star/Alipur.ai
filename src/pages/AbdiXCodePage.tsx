import { Icon } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { assets, links } from '../lib/brand'
import { Link } from '../lib/router'

export default function AbdiXCodePage() {
  return (
    <PageLayout title="ABDI X CODE — Alipur AI">
      <PageHero eyebrow="Built with ABDI X CODE" title="ABDI X CODE. Innovating together.">The technology studio that built Alipur AI’s website and software, working with ABDI.</PageHero>
      <section className="section"><div className="container split">
        <div className="logo-plate glass"><img src={assets.abdiXCode} alt="ABDI X CODE logo" width="710" height="350" decoding="async" /></div>
        <div className="prose">
          <h2 style={{ marginTop: 0 }}>Its role in this project</h2>
          <p>ABDI X CODE is the web and software studio behind how Alipur AI is built: the interface, the chat and the administration tools.</p>
          <p>It is a separate identity from <Link to="/abdi">ABDI</Link>. The two logos are always shown side by side and never merged.</p>
          <p style={{ marginTop: 24 }}><a className="btn btn-gold" href={links.abdiXCode} target="_blank" rel="noopener noreferrer">Visit abdi-x-code.great-site.net <Icon name="arrowUpRight" size={16} /></a></p>
        </div>
      </div></section>
    </PageLayout>
  )
}
