/**
 * A stylised, clearly artistic golden-domed complex. It is NOT a depiction of any real building or of
 * a landmark in Alipur — it is an original illustration used as the centrepiece of the hero.
 */
const windows = Array.from({ length: 9 }, (_, i) => 196 + i * 31)

function Building() {
  return (
    <g>
      {/* outer minarets */}
      {[96, 544].map((x) => (
        <g key={x}>
          <rect x={x - 9} y={92} width={18} height={238} fill="url(#stoneV)" />
          <rect x={x - 13} y={150} width={26} height={7} rx={2} fill="url(#goldH)" />
          <rect x={x - 12} y={118} width={24} height={6} rx={2} fill="url(#goldH)" />
          <path d={`M${x - 10} 92 Q${x} 50 ${x + 10} 92Z`} fill="url(#goldV)" />
          <rect x={x - 1} y={36} width={2} height={20} fill="#f1c84a" />
          <circle cx={x} cy={34} r={3.2} fill="#ffe28a" />
          {[190, 230, 270].map((y) => <rect key={y} x={x - 2.5} y={y} width={5} height={14} rx={2.5} fill="#ffd36b" opacity={0.85} />)}
        </g>
      ))}
      {/* inner minarets */}
      {[228, 412].map((x) => (
        <g key={x}>
          <rect x={x - 7} y={150} width={14} height={180} fill="url(#stoneV)" />
          <rect x={x - 10} y={186} width={20} height={5} rx={2} fill="url(#goldH)" />
          <path d={`M${x - 8} 150 Q${x} 118 ${x + 8} 150Z`} fill="url(#goldV)" />
          <rect x={x - 0.8} y={104} width={1.6} height={18} fill="#f1c84a" />
        </g>
      ))}
      {/* wings */}
      <rect x={120} y={232} width={400} height={98} fill="url(#stoneV)" />
      <rect x={116} y={226} width={408} height={9} rx={2} fill="url(#goldH)" />
      {windows.map((x) => (x > 280 && x < 360 ? null : <path key={x} d={`M${x} 316 V288 Q${x + 7} 274 ${x + 14} 288 V316Z`} fill="url(#win)" />))}
      {/* side domes */}
      {[168, 472].map((x) => (
        <g key={x}>
          <rect x={x - 26} y={206} width={52} height={22} fill="url(#stoneV)" />
          <path d={`M${x - 28} 208 C${x - 28} 168 ${x} 156 ${x} 156 C${x} 156 ${x + 28} 168 ${x + 28} 208Z`} fill="url(#goldV)" />
          <path d={`M${x - 14} 206 C${x - 15} 178 ${x - 4} 166 ${x - 1} 163 C${x - 6} 176 ${x - 8} 190 ${x - 8} 206Z`} fill="#fff6c8" opacity={0.45} />
          <rect x={x - 0.8} y={138} width={1.6} height={20} fill="#f1c84a" /><circle cx={x} cy={137} r={2.6} fill="#ffe28a" />
        </g>
      ))}
      {/* central iwan */}
      <rect x={262} y={196} width={116} height={134} fill="url(#stoneV)" />
      <path d="M262 196 H378 V204 H262Z" fill="url(#goldH)" />
      <path d="M278 330 V262 Q278 216 320 196 Q362 216 362 262 V330Z" fill="#2a1604" />
      <path d="M286 330 V266 Q286 228 320 210 Q354 228 354 266 V330Z" fill="url(#iwan)" />
      <path d="M298 330 V274 Q298 244 320 232 Q342 244 342 274 V330Z" fill="#ffe6a3" opacity={0.55} />
      {[300, 320, 340].map((x) => <rect key={x} x={x - 2} y={262} width={4} height={68} fill="#7b4a0d" opacity={0.35} />)}
      {/* central drum + dome */}
      <rect x={274} y={160} width={92} height={40} fill="url(#stoneV)" />
      {[290, 310, 330, 350].map((x) => <path key={x} d={`M${x - 4} 192 V176 Q${x} 168 ${x + 4} 176 V192Z`} fill="url(#win)" />)}
      <rect x={270} y={154} width={100} height={9} rx={2} fill="url(#goldH)" />
      <path d="M272 156 C268 96 300 66 320 54 C340 66 372 96 368 156Z" fill="url(#goldV)" />
      <path d="M292 152 C290 106 306 84 316 74 C304 98 302 124 304 152Z" fill="#fff6c8" opacity={0.5} />
      <path d="M338 150 C344 116 340 94 330 78 C352 98 356 124 352 150Z" fill="#7a5100" opacity={0.25} />
      <rect x={319} y={24} width={2} height={34} fill="#f1c84a" /><ellipse cx={320} cy={22} rx={4} ry={5} fill="#ffe28a" />
      <rect x={110} y={328} width={420} height={6} fill="#c28a22" />
    </g>
  )
}

export function Architecture() {
  return (
    <svg className="arch" viewBox="0 0 640 440" role="img" aria-label="Stylised illustration of a golden-domed building with tall minarets, glowing at dusk" preserveAspectRatio="xMidYMax meet">
      <defs>
        <linearGradient id="goldV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff3b0" /><stop offset="0.35" stopColor="#f6cd4c" /><stop offset="1" stopColor="#a8700a" /></linearGradient>
        <linearGradient id="goldH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#ffe38a" /><stop offset="1" stopColor="#c58a14" /></linearGradient>
        <linearGradient id="stoneV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3d896" /><stop offset="0.55" stopColor="#d6a653" /><stop offset="1" stopColor="#8d5f1e" /></linearGradient>
        <linearGradient id="win" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff0a8" /><stop offset="1" stopColor="#f0a82a" /></linearGradient>
        <linearGradient id="iwan" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c9741a" /><stop offset="1" stopColor="#ffd77a" /></linearGradient>
        <radialGradient id="floor" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stopColor="#ffc860" stopOpacity="0.9" /><stop offset="0.5" stopColor="#d08a20" stopOpacity="0.25" /><stop offset="1" stopColor="#d08a20" stopOpacity="0" /></radialGradient>
        <radialGradient id="halo" cx="0.5" cy="0.6" r="0.55"><stop offset="0" stopColor="#ffd36b" stopOpacity="0.5" /><stop offset="1" stopColor="#ffd36b" stopOpacity="0" /></radialGradient>
        <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.5" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <mask id="reflMask"><rect x="0" y="334" width="640" height="106" fill="url(#fade)" /></mask>
        <linearGradient id="tree" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1f5a3a" /><stop offset="1" stopColor="#0a2417" /></linearGradient>
      </defs>
      <ellipse cx="320" cy="200" rx="320" ry="190" fill="url(#halo)" />
      <ellipse cx="320" cy="338" rx="300" ry="34" fill="url(#floor)" />
      {/* trees */}
      {[[62, 318, 30], [36, 326, 22], [588, 318, 30], [610, 326, 22], [158, 326, 18], [482, 326, 18]].map(([x, y, r], i) => (
        <g key={i}><ellipse cx={x} cy={y} rx={r} ry={r * 1.15} fill="url(#tree)" /><ellipse cx={x} cy={y - r * 0.55} rx={r * 0.5} ry={r * 0.45} fill="#3a8a5a" opacity={0.35} /></g>
      ))}
      <Building />
      {/* soft mirrored reflection on the water */}
      <g mask="url(#reflMask)" opacity="0.55"><g transform="translate(0 668) scale(1 -1)"><Building /></g></g>
    </svg>
  )
}
