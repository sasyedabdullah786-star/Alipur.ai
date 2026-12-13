import { rankChunks } from './retrieval.js'

/**
 * Curated, pre-reviewed baseline knowledge drawn strictly from the attributed
 * sources already published on Alipur AI's own pages (About Alipur, Project, ABDI).
 * Used only as a fallback when Firestore has no approved matches for a query, and
 * never used for Marja-specific religious rulings.
 */
const BASELINE_CHUNKS = [
  {
    id: 'baseline-alipur-location',
    title: 'Alipur (Allipura), Karnataka — Wikipedia Overview, Location & Travel',
    content: [
      'Alipur (also spelled Allipura or Alipura; Kannada: ಅಲೀಪುರ; Urdu: علی پور) is a village in Gauribidanur taluk, Chikkaballapur district, Karnataka, India.',
      'Location and getting to Alipur from Bengaluru (Bangalore / ಬಂಗಳೂರು / بنگلورو): Alipur lies off State Highway 94, about 70 km from Bengaluru and about 55 km from Kempegowda International Airport.',
      'Postal PIN code of Alipur: 561230. Local languages spoken in Alipur include Kannada, Telugu, and Urdu.',
      'Note: These location and basic facts are summarised from the community-edited Wikipedia article on Allipura; important details should be confirmed locally.',
    ].join(' '),
    source_url: 'https://en.wikipedia.org/wiki/Allipura',
    source_name: 'Wikipedia — Allipura',
    author: null,
    published_at: null,
    language: 'en',
    category: 'alipur',
    authority: null,
    upstream_verification: 'REVIEWED_BASELINE',
    review_status: 'approved',
    source_hash: 'baseline-alipur-location',
  },
  {
    id: 'baseline-alipur-community',
    title: 'Alipur — Community, History, Gem Trade & Institutions (Attributed News Summary)',
    content: [
      'According to a community news feature summarised on the About Alipur page (Alipur / Allipura, Karnataka):',
      'Community: Alipur is described as a close-knit Shia community enclave with onion-domed mosques, where many residents have studied in Iranian seminaries. The feature mentions the Behisht-e-Ali graveyard and the Anjuman-e-Jafria Trust.',
      'Early settlement: The feature states that Moulana Syed Mustafa Hussain is believed to be the earliest settler, likely arriving from Bijapur around 1700 AD (presented as a local belief rather than an established historical record).',
      'Gem trade: It describes Alipur as a gem-trading hub over about sixty years, with trade links to Bangkok, Dubai, and Iran, and notes that an Alipur Gems & Jewellery Traders Association was formed in 2023.',
      'Institutions: It names Imam Khomeini Hospital and states that its foundation was laid in 1980 (not independently confirmed).',
      'Coverage gap: Exact population figures, official coordinates, a full documented history, and specific Muharram traditions are not claimed here because no primary verified source for them has been added yet.',
    ].join(' '),
    source_url: 'https://en.wikipedia.org/wiki/Allipura',
    source_name: 'Alipur AI — About Alipur (attributed news summary)',
    author: null,
    published_at: null,
    language: 'en',
    category: 'alipur',
    authority: null,
    upstream_verification: 'REVIEWED_BASELINE',
    review_status: 'approved',
    source_hash: 'baseline-alipur-community',
  },
  {
    id: 'baseline-alipur-ai-project',
    title: 'Project Ownership & Engineering — ABDI and ABDI X CODE',
    content: [
      'This community AI assistant is an independent project and is not a government service or endorsed by any religious office or institution.',
      'Ownership and development: It is a venture by ABDI (Abdullah’s Intelligence, https://abdi.is-best.net) and is built with ABDI X CODE (https://abdi-x-code.great-site.net), a web and software development studio.',
      'Languages and principles: It supports English, Kannada, Urdu, and Roman Urdu, cites approved sources when answering local or religious questions, keeps each Marja’s guidance separate without blending rulings, and states clearly when information is general or unverified.',
    ].join(' '),
    source_url: 'https://abdi.is-best.net',
    source_name: 'ABDI — Alipur AI Project',
    author: null,
    published_at: null,
    language: 'en',
    category: 'general',
    authority: null,
    upstream_verification: 'REVIEWED_BASELINE',
    review_status: 'approved',
    source_hash: 'baseline-alipur-ai-project',
  },
]

export function retrieveBaseline(query, { authority = null, limit = 5 } = {}) {
  if (authority) {
    const empty = []
    Object.defineProperty(empty, 'method', { value: 'baseline_v1', enumerable: false })
    return empty
  }
  const ranked = rankChunks({ query, chunks: BASELINE_CHUNKS, authority: null, limit })
  const sources = ranked.results.map(({ chunk, scores }) => ({
    id: chunk.id,
    score: Number(scores.fused.toFixed(5)),
    scores,
    title: chunk.title,
    excerpt: chunk.content,
    source_url: chunk.source_url,
    source_name: chunk.source_name,
    author: chunk.author,
    published_at: chunk.published_at,
    language: chunk.language,
    category: chunk.category,
    authority: chunk.authority,
    upstream_verification: chunk.upstream_verification,
    review_status: 'approved',
  }))
  Object.defineProperty(sources, 'method', { value: 'baseline_v1', enumerable: false })
  return sources
}

export function baselinePublicSources() {
  const sources = BASELINE_CHUNKS.map((c) => ({
    title: c.title,
    publisher: c.source_name,
    url: c.source_url,
    category: c.category,
    authority: c.authority,
    language: c.language,
    chunks: 1,
  }))
  const byCategory = {}
  for (const s of sources) byCategory[s.category] = (byCategory[s.category] || 0) + 1
  return { available: true, total: sources.length, by_category: byCategory, sources }
}
