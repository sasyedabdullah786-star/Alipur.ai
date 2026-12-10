import { Icon } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { assets, links } from '../lib/brand'
import { Link } from '../lib/router'

export default function AbdiPage() {
  return (
    <PageLayout title="ABDI — Abdullah's Intelligence">
      <PageHero eyebrow="A venture by ABDI" title="ABDI — Abdullah’s Intelligence.">The identity behind Alipur AI. Alipur AI is a venture by ABDI: ABDI owns the project and sets its direction.</PageHero>
      <section className="section"><div className="container split">
        <div className="logo-plate glass"><img src={assets.abdi} alt="ABDI — Abdullah's Intelligence logo" width="1770" height="1602" decoding="async" /></div>
        <div className="prose">
          <h2 style={{ marginTop: 0 }}>Its role in this project</h2>
          <p>ABDI is the venture that Alipur AI belongs to. The product’s principles — approved sources only, clear citations, no blending of Marja guidance, no claim of being a fatwa — are set at this level.</p>
          <p>ABDI is a separate identity from <Link to="/abdi-x-code">ABDI X CODE</Link>, the studio that built the product’s website and software with ABDI.</p>
          <p style={{ marginTop: 24 }}><a className="btn btn-gold" href={links.abdi} target="_blank" rel="noopener noreferrer">Visit abdi.is-best.net <Icon name="arrowUpRight" size={16} /></a></p>
        </div>
      </div></section>
    </PageLayout>
  )
}
