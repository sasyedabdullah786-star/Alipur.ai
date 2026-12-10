import { useId } from 'react'

/** An orbit ring. Rendered twice: `back` (upper arc, behind the building) and `front` (lower arc, in front). */
export function Ring({ half, motion, tone = 'gold', className = '' }: { half: 'back' | 'front'; motion: boolean; tone?: 'gold' | 'blue'; className?: string }) {
  const id = useId().replace(/:/g, '')
  const gold = tone === 'gold'
  const c1 = gold ? '#fff0a8' : '#bfe6ff', c2 = gold ? '#efbf24' : '#087eff', c3 = gold ? '#a8700a' : '#0a4fa8'
  return (
    <svg className={`ring ring-${half} ring-${tone} ${className}`} viewBox="0 0 800 300" aria-hidden="true" preserveAspectRatio="none">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={c3} stopOpacity="0.1" /><stop offset="0.25" stopColor={c2} /><stop offset="0.5" stopColor={c1} /><stop offset="0.75" stopColor={c2} /><stop offset="1" stopColor={c3} stopOpacity="0.1" />
        </linearGradient>
      </defs>
      <ellipse cx="400" cy="150" rx="392" ry="112" fill="none" stroke={`url(#g${id})`} strokeWidth="16" opacity="0.1" />
      <ellipse cx="400" cy="150" rx="392" ry="112" fill="none" stroke={`url(#g${id})`} strokeWidth="7" opacity="0.18" />
      <ellipse cx="400" cy="150" rx="392" ry="112" fill="none" stroke={`url(#g${id})`} strokeWidth="2.4" className="ring-line" />
      <ellipse cx="400" cy="150" rx="380" ry="104" fill="none" stroke={`url(#g${id})`} strokeWidth="1" opacity="0.55" />
      {motion && <ellipse cx="400" cy="150" rx="392" ry="112" fill="none" stroke={c1} strokeWidth="5" strokeLinecap="round" pathLength="100" strokeDasharray="6 94" className={`ring-spark${gold ? '' : ' rev'}`} />}
    </svg>
  )
}
