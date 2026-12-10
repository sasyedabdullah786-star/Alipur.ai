import { Icon } from '../components/Icon'
import { PageLayout } from '../components/PageLayout'
import { Story } from '../components/story/Story'
import { areas, principles } from '../lib/content'
import { assets, links } from '../lib/brand'
import { Link } from '../lib/router'

export default function HomePage() {
  return (
    <PageLayout title="Alipur AI" overlay>
      <Story />

      <section className="home-statement" id="what" aria-labelledby="what-h">
        <div className="container">
          <p className="eyebrow reveal">What Alipur AI is</p>
          <h2 id="what-h" className="statement reveal" style={{ ['--d' as string]: '60ms' }}>
            A simple place to ask. <em>Built for Alipur, careful about its sources.</em>
          </h2>
          <div className="pillars">
            {principles.map((item, i) => (
              <article className="tile reveal" key={item.title} style={{ ['--d' as string]: `${i * 80}ms` }}>
                <div className="tile-icon"><Icon name={item.icon} size={22} /></div>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="areas-h">
        <div className="container">
          <div className="section-head reveal">
            <p className="eyebrow">What you can ask</p>
            <h2 id="areas-h">Five kinds of knowledge, kept distinct.</h2>
            <p>Tap an example to try it. Alipur AI always tells you which kind of source an answer came from.</p>
          </div>
          <div className="areas">
            {areas.map((area, i) => (
              <article className="area reveal" key={area.id}>
                <span className="area-no">0{i + 1}</span>
                <div><h3>{area.title}</h3><p>{area.text}</p></div>
                <div className="area-ask">
                  <Link className="chip" to={`/chat?message=${encodeURIComponent(area.prompt)}`}>{area.prompt} <Icon name="arrowUpRight" size={16} /></Link>
                  <small>{area.note}</small>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="checks-h">
        <div className="container">
          <div className="section-head reveal">
            <p className="eyebrow">How answers are checked</p>
            <h2 id="checks-h">Sources first. Then the answer.</h2>
            <p>Reliable information matters more than a confident-sounding reply.</p>
          </div>
          <ol className="checks">
            <li className="check reveal"><h3>You ask</h3><p>In your own words and your own language.</p></li>
            <li className="check reveal" style={{ ['--d' as string]: '70ms' }}><h3>Approved sources only</h3><p>Local and religious answers draw only on material a human reviewer has approved. Unapproved material is never searched.</p></li>
            <li className="check reveal" style={{ ['--d' as string]: '140ms' }}><h3>Citations you can open</h3><p>Claims carry numbered references like <span className="cite-demo">1</span> that open the original source.</p></li>
            <li className="check reveal" style={{ ['--d' as string]: '210ms' }}><h3>Honest when unsure</h3><p>If no approved source supports a claim, Alipur AI says so. It never presents an AI answer as an official fatwa.</p></li>
          </ol>
          <p className="cite reveal" style={{ marginTop: 20 }}>See what has been approved so far on the <Link className="text-link" to="/sources">Sources page</Link>.</p>
        </div>
      </section>

      <section className="section" id="creators" aria-labelledby="creators-h">
        <div className="container">
          <div className="section-head reveal">
            <p className="eyebrow eyebrow-gold">Who made it</p>
            <h2 id="creators-h">An independent project, with two names behind it.</h2>
          </div>
          <div className="creators">
            <article className="creator reveal">
              <div className="creator-logo"><img src={assets.abdi} alt="ABDI — Abdullah's Intelligence" width="1770" height="1602" loading="lazy" decoding="async" /></div>
              <div>
                <span className="role">A venture by ABDI</span>
                <h3>ABDI — Abdullah’s Intelligence</h3>
                <p>The official identity behind Alipur AI.</p>
                <a className="link-arrow" style={{ marginTop: 14 }} href={links.abdi} target="_blank" rel="noopener noreferrer">abdi.is-best.net <Icon name="arrowUpRight" size={16} /></a>
              </div>
            </article>
            <article className="creator reveal" style={{ ['--d' as string]: '80ms' }}>
              <div className="creator-logo"><img src={assets.abdiXCode} alt="ABDI X CODE — website development agency" width="710" height="350" loading="lazy" decoding="async" /></div>
              <div>
                <span className="role blue">Built with ABDI X CODE</span>
                <h3>ABDI X CODE</h3>
                <p>A website development agency. Web and product engineering for Alipur AI.</p>
                <a className="link-arrow" style={{ marginTop: 14 }} href={links.abdiXCode} target="_blank" rel="noopener noreferrer">abdi-x-code.great-site.net <Icon name="arrowUpRight" size={16} /></a>
              </div>
            </article>
          </div>
          <p className="cite reveal" style={{ marginTop: 16 }}>These are two separate identities. <Link className="text-link" to="/project#creators">Read how they relate</Link>.</p>
        </div>
      </section>

      <div className="container final-cta">
        <div className="page-cta reveal">
          <div><h2>Ask your first question.</h2><p>No account needed to try it.</p></div>
          <Link to="/chat" className="btn btn-gold btn-lg">Open Alipur AI <Icon name="arrowRight" size={18} /></Link>
        </div>
      </div>
    </PageLayout>
  )
}
