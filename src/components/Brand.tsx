import { assets } from '../lib/brand'
import { Link } from '../lib/router'

export function Brand({ to = '/', tone = 'auto', compact = false }: { to?: string; tone?: 'auto' | 'light'; compact?: boolean }) {
  return (
    <Link to={to} className={`brand brand-${tone}`} aria-label="Alipur AI — home">
      <span className="brand-tile"><img src={assets.alipur} alt="" width="40" height="34" decoding="async" /></span>
      {!compact && <span className="brand-word">Alipur <b>AI</b></span>}
    </Link>
  )
}
