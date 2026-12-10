import { Icon } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { assets, links } from '../lib/brand'

export default function ProjectPage() {
  return (
    <PageLayout title="The project — Alipur AI">
      <PageHero eyebrow="The project" title="Independent, and clear about who is behind it.">
        Alipur AI is a community project. It is not a government service and is not endorsed by any religious office or institution.
      </PageHero>
      <section className="section" id="creators"><div className="container">
        <div className="section-head"><p className="eyebrow eyebrow-gold">Brand hierarchy</p><h2>Two separate identities</h2>
          <p>Each keeps its own logo and its own role. They are shown side by side, never merged.</p></div>
        <div className="creators">
          <article className="creator"><div className="creator-logo"><img src={assets.abdi} alt="ABDI — Abdullah's Intelligence" width="1770" height="1602" loading="lazy" decoding="async" /></div>
            <div><span className="role">A venture by ABDI</span><h3>ABDI — Abdullah’s Intelligence</h3>
              <p>The identity behind Alipur AI: the project’s owner and direction.</p>
              <a className="link-arrow" style={{ marginTop: 14 }} href={links.abdi} target="_blank" rel="noopener noreferrer">abdi.is-best.net <Icon name="arrowUpRight" size={16} /></a></div></article>
          <article className="creator"><div className="creator-logo"><img src={assets.abdiXCode} alt="ABDI X CODE — website development agency" width="710" height="350" loading="lazy" decoding="async" /></div>
            <div><span className="role blue">Built with ABDI X CODE</span><h3>ABDI X CODE</h3>
              <p>A website development agency that provides web and product engineering.</p>
              <a className="link-arrow" style={{ marginTop: 14 }} href={links.abdiXCode} target="_blank" rel="noopener noreferrer">abdi-x-code.great-site.net <Icon name="arrowUpRight" size={16} /></a></div></article>
        </div>
      </div></section>
      <section className="section"><div className="container container-narrow prose">
        <h2>Principles</h2>
        <ul>
          <li>Local and religious answers use only sources a human reviewer approved.</li>
          <li>Each Marja’s guidance is kept separate; rulings are never blended.</li>
          <li>Answers are information, not fatwas. For a personal ruling, ask your Marja’s office or a qualified scholar.</li>
          <li>When no approved source supports an answer, Alipur AI says so.</li>
        </ul>
      </div></section>
    </PageLayout>
  )
}
