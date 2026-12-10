import { Icon } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { Link } from '../lib/router'

/** Only claims found in cited public sources are stated here, each attributed. Nothing is invented. */
export default function AboutAlipurPage() {
  return (
    <PageLayout title="About Alipur — Alipur AI">
      <PageHero eyebrow="About Alipur" title="A village in Chikkaballapur district, Karnataka.">
        This page summarises what public sources say about Alipur (also spelled Allipura). Alipur AI answers questions about it only from material a reviewer has approved.
      </PageHero>
      <section className="section"><div className="container">
        <div className="split">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <p className="eyebrow">At a glance</p>
            <h2>Where it is</h2>
            <p>These details come from the Wikipedia article on Allipura. Wikipedia is community-edited, so treat them as a starting point and confirm anything important locally.</p>
          </div>
          <dl className="fact-list">
            <div><dt>District</dt><dd>Chikkaballapur, Karnataka</dd></div>
            <div><dt>Taluk</dt><dd>Gauribidanur</dd></div>
            <div><dt>Road</dt><dd>Off State Highway 94</dd></div>
            <div><dt>From Bengaluru</dt><dd>About 70 km (about 55 km from Kempegowda International Airport)</dd></div>
            <div><dt>PIN code</dt><dd>561230</dd></div>
            <div><dt>Local languages</dt><dd>Kannada, Telugu and Urdu</dd></div>
          </dl>
        </div>
        <p className="cite" style={{ marginTop: 12 }}>Source: <a href="https://en.wikipedia.org/wiki/Allipura" target="_blank" rel="noopener noreferrer">Wikipedia — Allipura</a>.</p>
      </div></section>

      <section className="section"><div className="container">
        <div className="section-head"><p className="eyebrow">Community and history</p><h2>What news reporting says</h2>
          <p>A recent news feature about Alipur describes the following. These are the publication’s statements, not verified facts, and the article gives no byline or date we could confirm.</p></div>
        <div className="grid-2">
          <article className="tile"><h3>A Shia community</h3><p>The feature calls Alipur a close-knit Shia enclave, with onion-domed mosques, and says many residents have studied in Iranian seminaries. It mentions the Behisht-e-Ali graveyard and the Anjuman-e-Jafria Trust.</p></article>
          <article className="tile"><h3>Early settlement</h3><p>It says Moulana Syed Mustafa Hussain is believed to be the earliest settler, “likely” arriving from Bijapur around 1700 AD. This is presented as a belief, not an established record.</p></article>
          <article className="tile"><h3>Gem trade</h3><p>It describes Alipur as a gem-trading hub over about sixty years, with trade links to Bangkok, Dubai and Iran, and says an Alipur Gems &amp; Jewellery Traders Association was formed in 2023.</p></article>
          <article className="tile"><h3>Institutions</h3><p>It names Imam Khomeini Hospital and states that its foundation was laid in 1980. We have not independently confirmed this.</p></article>
        </div>
        <div className="notice notice-info" style={{ marginTop: 24 }}><Icon name="info" size={18} />
          <div className="notice-body"><b>Not covered here</b>Population, coordinates, a documented history and Muharram traditions are not stated above because we have not yet found a reliable source for them. Help us add verified details through the <Link className="text-link" to="/contact">contact page</Link>.</div></div>
      </div></section>

      <div className="container"><div className="page-cta"><div><h2>Ask about Alipur</h2><p>Answers cite the approved source they came from.</p></div>
        <Link to={`/chat?message=${encodeURIComponent('Tell me about Alipur')}`} className="btn btn-gold btn-lg">Ask now <Icon name="arrowRight" size={18} /></Link></div></div>
    </PageLayout>
  )
}
