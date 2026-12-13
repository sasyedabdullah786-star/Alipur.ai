import type { SVGProps, ReactNode } from 'react'

/**
 * Local icon set (24×24 grid, 1.75 stroke, round caps). Replaces the previous
 * lucide-react dependency so the bundle carries only the glyphs we use.
 */
const p = (d: string) => <path d={d} />
const paths = {
  arrowUpRight: p('M7 17 17 7M7 7h10v10'),
  arrowRight: p('M5 12h14M12 5l7 7-7 7'),
  arrowLeft: p('M19 12H5M12 19l-7-7 7-7'),
  arrowUp: p('M12 19V5M5 12l7-7 7 7'),
  arrowDown: p('M12 5v14M19 12l-7 7-7-7'),
  menu: p('M4 6h16M4 12h16M4 18h16'),
  close: p('M18 6 6 18M6 6l12 12'),
  sun: <><circle cx="12" cy="12" r="4" />{p('M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41')}</>,
  moon: p('M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'),
  monitor: <><rect x="2" y="3" width="20" height="14" rx="2" />{p('M8 21h8M12 17v4')}</>,
  shield: p('M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z'),
  shieldCheck: <>{p('M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z')}{p('m9 12 2 2 4-4')}</>,
  book: p('M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z'),
  globe: <><circle cx="12" cy="12" r="10" />{p('M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z')}</>,
  languages: p('m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6'),
  send: p('m22 2-7 20-4-9-9-4ZM22 2 11 13'),
  plus: p('M12 5v14M5 12h14'),
  chat: p('M7.9 20A9 9 0 1 0 4 16.1L2 22Z'),
  check: p('m20 6-11 11-5-5'),
  checkCircle: p('M22 11.08V12a10 10 0 1 1-5.93-9.14M22 4 12 14l-3-3'),
  alert: <><circle cx="12" cy="12" r="10" />{p('M12 8v4M12 16h.01')}</>,
  info: <><circle cx="12" cy="12" r="10" />{p('M12 16v-4M12 8h.01')}</>,
  xCircle: <><circle cx="12" cy="12" r="10" />{p('m15 9-6 6M9 9l6 6')}</>,
  copy: <><rect x="9" y="9" width="13" height="13" rx="2" />{p('M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1')}</>,
  trash: p('M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'),
  refresh: p('M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5'),
  search: <><circle cx="11" cy="11" r="8" />{p('m21 21-4.3-4.3')}</>,
  upload: p('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12'),
  file: p('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8'),
  users: p('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8'),
  activity: p('M22 12h-4l-3 9L9 3l-3 9H2'),
  database: <><ellipse cx="12" cy="5" rx="9" ry="3" />{p('M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4 3 9 3s9-1.34 9-3')}</>,
  lock: <><rect x="3" y="11" width="18" height="11" rx="2" />{p('M7 11V7a5 5 0 0 1 10 0v4')}</>,
  mail: <><rect x="2" y="4" width="20" height="16" rx="2" />{p('m22 7-10 6L2 7')}</>,
  eye: <>{p('M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z')}<circle cx="12" cy="12" r="3" /></>,
  eyeOff: p('M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20'),
  chevronDown: p('m6 9 6 6 6-6'),
  chevronRight: p('m9 18 6-6-6-6'),
  chevronLeft: p('m15 18-6-6 6-6'),
  sliders: p('M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'),
  logout: p('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9'),
  sparkles: <>{p('m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z')}{p('M19 15v4M21 17h-4')}</>,
  mapPin: <>{p('M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z')}<circle cx="12" cy="10" r="3" /></>,
  clock: <><circle cx="12" cy="12" r="10" />{p('M12 6v6l4 2')}</>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />,
  key: p('m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4'),
  layers: p('m12 2 10 5-10 5L2 7zM2 17l10 5 10-5M2 12l10 5 10-5'),
  list: p('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'),
  filter: p('M22 3H2l8 9.46V19l4 2v-8.54z'),
  home: p('m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 22V12h6v10'),
  loader: p('M21 12a9 9 0 1 1-6.2-8.56'),
  dashboard: p('M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z'),
  link: p('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'),
  code: p('m16 18 6-6-6-6M8 6l-6 6 6 6'),
  phone: <><rect x="5" y="2" width="14" height="20" rx="2" />{p('M12 18h.01')}</>,
  landmark: p('M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M2 10l10-7 10 7'),
  quote: p('M3 21c3 0 7-1 7-8V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h4M15 21c3 0 7-1 7-8V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h4'),
  wifiOff: p('M12 20h.01M8.5 16.43a5 5 0 0 1 7 0M5 12.86a10 10 0 0 1 5.17-2.69M19 12.86a10 10 0 0 0-2.01-1.83M2 8.82a15 15 0 0 1 4.18-2.38M22 8.82a15 15 0 0 0-11.29-3.76M2 2l20 20'),
  thumbsUp: p('M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z'),
  thumbsDown: p('M17 14V2M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z'),
  flag: p('M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7'),
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof paths

type Props = { name: IconName; size?: number; stroke?: number } & Omit<SVGProps<SVGSVGElement>, 'name' | 'stroke'>

export function Icon({ name, size = 20, stroke = 1.75, ...rest }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {paths[name]}
    </svg>
  )
}
