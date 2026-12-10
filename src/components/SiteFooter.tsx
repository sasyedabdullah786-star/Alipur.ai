import { Link } from '../lib/router'
import { assets, links } from '../lib/brand'
import { Brand } from './Brand'

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div className="footer-about">
          <Brand />
          <p>A community assistant for Alipur, Karnataka. It is an independent project — not a government service — and its answers are not official fatwas.</p>
          <a className="link-arrow" href={links.whatsapp} target="_blank" rel="noopener noreferrer">Report incorrect information</a>
        </div>
        <nav aria-label="Explore" className="footer-col">
          <h2>Explore</h2>
          <Link to="/chat">Ask a question</Link>
          <Link to="/about">About Alipur</Link>
          <Link to="/knowledge">Knowledge</Link>
          <Link to="/sources">Sources</Link>
          <Link to="/faq">Help &amp; FAQ</Link>
        </nav>
        <nav aria-label="Project" className="footer-col">
          <h2>The project</h2>
          <Link to="/project">About Alipur AI</Link>
          <Link to="/abdi">ABDI</Link>
          <Link to="/abdi-x-code">ABDI X CODE</Link>
          <Link to="/contact">Contact</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/settings">Settings</Link>
        </nav>
        <div className="footer-col footer-brands">
          <h2>Behind Alipur AI</h2>
          <a href={links.abdi} target="_blank" rel="noopener noreferrer" className="footer-brand-link">
            <span className="brand-chip"><img src={assets.abdi} alt="ABDI — Abdullah's Intelligence" width="48" height="44" loading="lazy" decoding="async" /></span>
            <span><b>A venture by ABDI</b><small>abdi.is-best.net</small></span>
          </a>
          <a href={links.abdiXCode} target="_blank" rel="noopener noreferrer" className="footer-brand-link">
            <span className="brand-chip brand-chip-wide"><img src={assets.abdiXCode} alt="ABDI X CODE" width="86" height="42" loading="lazy" decoding="async" /></span>
            <span><b>Built with ABDI X CODE</b><small>abdi-x-code.great-site.net</small></span>
          </a>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>© 2026 Alipur AI</span>
        <span>Check important information with a trusted source.</span>
      </div>
    </footer>
  )
}
