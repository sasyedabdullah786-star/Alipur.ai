/** Small, dependency-free input validators. Every value from req.body / req.query goes through one of these. */

export const CATEGORIES = Object.freeze([
  'alipur',
  'islamic_reference',
  'marja',
  'iranian_institution',
  'academic_research',
  'general',
])
export const LEGACY_CATEGORIES = Object.freeze([...CATEGORIES, 'community_media', 'document'])
export const AUTHORITIES = Object.freeze(['sistani', 'shirazi', 'khamenei', 'makarem', 'wahid'])
export const LANGUAGES = Object.freeze(['en', 'kn', 'ur', 'roman-ur', 'ar', 'fa'])
export const SOURCE_TYPES = Object.freeze(['website', 'sitemap', 'rss', 'pdf', 'youtube_channel', 'youtube_video'])
export const TRUST_TIERS = Object.freeze(['candidate', 'reviewed', 'official', 'archived'])
export const VERIFICATION_STATUSES = Object.freeze(['unverified', 'verified', 'rejected', 'archived'])
export const RIGHTS_BASES = Object.freeze(['public_domain', 'license_allows_rag', 'written_permission', 'user_owned_content'])
export const REVIEW_STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'archived'])
export const QUALITY_STATUSES = Object.freeze(['Good', 'Needs Review', 'Warning', 'Failed'])
export const TRANSLATION_LANGUAGES = Object.freeze(['en', 'kn', 'ur', 'roman-ur'])
export const TRANSLATION_REVIEW_STATUSES = Object.freeze(['needs_review', 'approved', 'rejected'])
export const RIGHTS_RESTRICTION_LEVELS = Object.freeze(['none', 'conditional', 'restricted'])
export const DOC_ID = /^[a-f0-9]{64}$/
export const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/

export function str(value, { max = 300, fallback = '' } = {}) {
  if (typeof value !== 'string') return fallback
  const cleaned = value.replace(/\u0000/g, '').trim()
  return cleaned ? cleaned.slice(0, max) : fallback
}
export function int(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback
}
export const bool = (value, fallback = false) => (typeof value === 'boolean' ? value : fallback)
export const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)

/** True for hosts that must never be fetched on a user's behalf (SSRF guard). */
export function isPrivateHost(hostname) {
  const host = String(hostname).toLowerCase().replace(/\.$/, '')
  if (!host || !host.includes('.')) return true // localhost, intranet single-label names
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return true
  if (host.startsWith('[')) return true // IPv6 literals
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true // IPv4 literals: sources must be named hosts
  return false
}

/** Accept only public https URLs without embedded credentials. Returns the normalised URL or null. */
export function httpsUrl(value, { max = 1000 } = {}) {
  const raw = str(value, { max })
  if (!raw) return null
  let url
  try { url = new URL(raw) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || isPrivateHost(url.hostname)) return null
  return url.toString()
}
