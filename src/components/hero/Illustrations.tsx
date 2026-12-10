/** Original 3D-style illustrations for the knowledge cards (gradients + soft glows; no stock art). */
const common = { viewBox: '0 0 120 96', 'aria-hidden': true as const, className: 'illus' }

export function MapIllustration() {
  return (
    <svg {...common}>
      <defs>
        <linearGradient id="mapA" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8fd0ff" /><stop offset="1" stopColor="#2f7bf0" /></linearGradient>
        <linearGradient id="mapB" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5fb0ff" /><stop offset="1" stopColor="#1a54c4" /></linearGradient>
        <linearGradient id="pin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe28a" /><stop offset="1" stopColor="#e0a410" /></linearGradient>
        <radialGradient id="pinGlow"><stop offset="0" stopColor="#ffd45a" stopOpacity=".8" /><stop offset="1" stopColor="#ffd45a" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="60" cy="84" rx="44" ry="7" fill="#000" opacity=".28" />
      <path d="M12 38 L42 28 L78 38 L108 28 V66 L78 76 L42 66 L12 76Z" fill="url(#mapB)" />
      <path d="M12 38 L42 28 V66 L12 76Z" fill="url(#mapA)" opacity=".9" />
      <path d="M78 38 L108 28 V66 L78 76Z" fill="url(#mapA)" opacity=".75" />
      <path d="M42 28 V66 M78 38 V76" stroke="#fff" strokeOpacity=".5" strokeWidth="1" />
      <path d="M20 58 Q40 46 58 56 T100 44" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="1.6" strokeDasharray="3 3" />
      <circle cx="60" cy="38" r="22" fill="url(#pinGlow)" />
      <path d="M60 14 C50 14 43 21 43 30 C43 42 60 58 60 58 C60 58 77 42 77 30 C77 21 70 14 60 14Z" fill="url(#pin)" />
      <circle cx="60" cy="30" r="7" fill="#fff6d0" />
    </svg>
  )
}

export function DomesIllustration() {
  return (
    <svg {...common}>
      <defs>
        <linearGradient id="dG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff3b0" /><stop offset=".5" stopColor="#f4c63f" /><stop offset="1" stopColor="#a8700a" /></linearGradient>
        <linearGradient id="dS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3d896" /><stop offset="1" stopColor="#9a6a22" /></linearGradient>
      </defs>
      <ellipse cx="60" cy="84" rx="46" ry="7" fill="#000" opacity=".28" />
      <rect x="22" y="40" width="9" height="42" fill="url(#dS)" /><path d="M21 40 Q26.5 22 32 40Z" fill="url(#dG)" /><rect x="26" y="14" width="1.2" height="10" fill="#f1c84a" />
      <rect x="89" y="40" width="9" height="42" fill="url(#dS)" /><path d="M88 40 Q93.5 22 99 40Z" fill="url(#dG)" /><rect x="93" y="14" width="1.2" height="10" fill="#f1c84a" />
      <rect x="36" y="56" width="48" height="26" fill="url(#dS)" />
      <path d="M52 82 V68 Q60 56 68 68 V82Z" fill="#ffd36b" opacity=".85" />
      <rect x="46" y="44" width="28" height="14" fill="url(#dS)" />
      <path d="M44 46 C44 22 60 14 60 14 C60 14 76 22 76 46Z" fill="url(#dG)" />
      <path d="M52 44 C51 30 56 22 59 19 C56 28 56 36 57 44Z" fill="#fff6c8" opacity=".5" />
      <rect x="59.3" y="5" width="1.4" height="11" fill="#f1c84a" />
    </svg>
  )
}

export function BooksIllustration() {
  return (
    <svg {...common}>
      <defs>
        <linearGradient id="b1" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#c9a46a" /><stop offset="1" stopColor="#7a5528" /></linearGradient>
        <linearGradient id="b2" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#3b6fd6" /><stop offset="1" stopColor="#1a3a8a" /></linearGradient>
        <linearGradient id="b3" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#b08a52" /><stop offset="1" stopColor="#5e4220" /></linearGradient>
      </defs>
      <ellipse cx="60" cy="84" rx="44" ry="7" fill="#000" opacity=".28" />
      <g><path d="M18 66 L86 56 L102 62 L34 74Z" fill="#f7efd8" /><path d="M18 66 L34 74 V82 L18 74Z" fill="url(#b3)" /><path d="M34 74 L102 62 V70 L34 82Z" fill="url(#b1)" /><path d="M34 77 L102 65" stroke="#efbf24" strokeWidth="1.4" /></g>
      <g><path d="M24 52 L90 43 L104 48 L38 58Z" fill="#f7efd8" /><path d="M24 52 L38 58 V66 L24 60Z" fill="#14307a" /><path d="M38 58 L104 48 V56 L38 66Z" fill="url(#b2)" /><path d="M38 61 L104 51" stroke="#efbf24" strokeWidth="1.4" /></g>
      <g><path d="M30 38 L88 30 L100 34 L42 43Z" fill="#f7efd8" /><path d="M30 38 L42 43 V51 L30 46Z" fill="#5e4220" /><path d="M42 43 L100 34 V42 L42 51Z" fill="url(#b3)" /><path d="M42 46 L100 37" stroke="#efbf24" strokeWidth="1.4" /></g>
    </svg>
  )
}

export function BrainIllustration() {
  return (
    <svg {...common}>
      <defs>
        <radialGradient id="brG" cx=".5" cy=".4" r=".7"><stop offset="0" stopColor="#9fdcff" /><stop offset=".55" stopColor="#2f86ff" /><stop offset="1" stopColor="#123c9a" /></radialGradient>
        <radialGradient id="brGlow"><stop offset="0" stopColor="#4da3ff" stopOpacity=".55" /><stop offset="1" stopColor="#4da3ff" stopOpacity="0" /></radialGradient>
      </defs>
      <circle cx="60" cy="46" r="42" fill="url(#brGlow)" />
      <path d="M60 14 C46 8 28 18 30 34 C18 38 16 56 28 62 C28 74 42 80 52 72 C55 78 60 80 60 80 C60 80 65 78 68 72 C78 80 92 74 92 62 C104 56 102 38 90 34 C92 18 74 8 60 14Z" fill="url(#brG)" stroke="#bfe6ff" strokeOpacity=".7" strokeWidth="1.2" />
      <path d="M60 16 V78" stroke="#d8f0ff" strokeOpacity=".55" strokeWidth="1.2" />
      <path d="M36 32 Q46 36 44 46 M32 52 Q44 50 48 60 M84 32 Q74 36 76 46 M88 52 Q76 50 72 60 M50 24 Q54 30 60 28 M70 24 Q66 30 60 28" fill="none" stroke="#d8f0ff" strokeOpacity=".6" strokeWidth="1.1" strokeLinecap="round" />
      {[[44, 46], [76, 46], [48, 62], [72, 62], [60, 40]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.2" fill="#fff6c8" />)}
    </svg>
  )
}
