import alipurLogo from '../assets/alipur-logo.webp'
import abdiLogo from '../assets/abdi-logo.webp'
import abdiXCodeLockup from '../assets/abdi-x-code-lockup.webp'
import abdiXCodeBanner from '../assets/abdi-x-code-banner.webp'
import abdiAgencyMark from '../assets/abdi-agency-mark.webp'

/** Official brand assets. Each identity is separate — never combine them into one mark. */
export const assets = {
  /** Alipur logo (navy + gold wordmark). */
  alipur: alipurLogo,
  /** ABDI — Abdullah's Intelligence (official identity). */
  abdi: abdiLogo,
  /** ABDI X CODE lockup (cropped from the official banner). */
  abdiXCode: abdiXCodeLockup,
  /** Full ABDI X CODE banner. */
  abdiXCodeBanner,
  /** Circular "ABDI — Website Development Agency" mark. */
  abdiAgencyMark,
}

export const links = {
  abdi: 'https://abdi.is-best.net',
  abdiXCode: 'https://abdi-x-code.great-site.net',
  whatsapp: 'https://wa.me/919945485104',
  alipurInfo: 'https://alipur.info',
}

export const marjas = [
  { id: 'sistani', name: 'Ayatollah Sistani' },
  { id: 'shirazi', name: 'Ayatollah Shirazi' },
  { id: 'khamenei', name: 'Ayatollah Khamenei' },
  { id: 'makarem', name: 'Ayatollah Makarem Shirazi' },
  { id: 'wahid', name: 'Ayatollah Wahid Khorasani' },
] as const
