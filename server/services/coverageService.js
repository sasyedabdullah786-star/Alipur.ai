import { AUTHORITIES } from '../lib/validate.js'

export const COVERAGE_NOTE =
  'Zero or low counts reflect available indexed material in this library, not the importance or truth of a subject. Marja authorities remain strictly separated.'

export const LOCAL_ALIPUR_TOPICS = Object.freeze([
  { key: 'village_info', label: 'Village Info', keywords: ['alipur', 'alipura', 'karnataka', 'chikkaballapur', 'population', 'geography', 'village'] },
  { key: 'local_history', label: 'Local History', keywords: ['history', 'founded', 'heritage', 'origin', 'century', 'ancestors'] },
  { key: 'education', label: 'Education', keywords: ['school', 'college', 'madrasa', 'education', 'library', 'student', 'academy'] },
  { key: 'institutions', label: 'Institutions', keywords: ['anjuman', 'hospital', 'clinic', 'trust', 'committee', 'society', 'organization', 'office'] },
  { key: 'community_info', label: 'Community Information', keywords: ['community', 'welfare', 'charity', 'youth', 'women', 'social', 'directory'] },
  { key: 'local_services', label: 'Local Services', keywords: ['service', 'transport', 'bus', 'water', 'electricity', 'health', 'medical', 'bank', 'post'] },
  { key: 'important_places', label: 'Important Places', keywords: ['masjid', 'mosque', 'imambara', 'imambargah', 'qabrastan', 'graveyard', 'shrine', 'landmark'] },
  { key: 'local_events', label: 'Local Events', keywords: ['event', 'muharram', 'ashura', 'arbaeen', 'majlis', 'juloos', 'eid', 'anniversary', 'program'] },
])

export const ISLAMIC_REFERENCE_TOPICS = Object.freeze([
  { key: 'quran', label: 'Quran', keywords: ['quran', 'qur\'an', 'surah', 'ayah', 'tafsir', 'verse', 'revelation'] },
  { key: 'hadith', label: 'Hadith', keywords: ['hadith', 'narration', 'riwayah', 'kafi', 'bihar', 'nahj', 'balagha', 'sunnah'] },
  { key: 'ahlul_bayt', label: 'Ahlul Bayt', keywords: ['ahlul bayt', 'imam', 'fatimah', 'zahra', 'hussain', 'husayn', 'karbala', 'masoom', 'prophet'] },
  { key: 'islamic_history', label: 'Islamic History', keywords: ['islamic history', 'ghadir', 'medina', 'mecca', 'seerah', 'migration', 'hijrah', 'siffin'] },
  { key: 'theology', label: 'Theology', keywords: ['theology', 'aqidah', 'tawhid', 'adl', 'nubuwwah', 'imamah', 'imamate', 'qiyamah', 'kalam'] },
  { key: 'fiqh_education', label: 'Fiqh Education', keywords: ['fiqh', 'jurisprudence', 'wudu', 'salah', 'prayer', 'sawm', 'fasting', 'hajj', 'khums', 'zakat', 'taharah'] },
  { key: 'ethics', label: 'Ethics', keywords: ['ethics', 'akhlaq', 'morality', 'virtue', 'dua', 'supplication', 'spirituality', 'character'] },
])

const MARJA_LABELS = Object.freeze({
  sistani: 'Ayatollah Sayyid Ali al-Sistani',
  shirazi: 'Ayatollah Sayyid Sadiq al-Shirazi',
  khamenei: 'Ayatollah Sayyid Ali Khamenei',
  makarem: 'Ayatollah Naser Makarem Shirazi',
  wahid: 'Ayatollah Hossein Wahid Khorasani',
})

function matchSubtopic(item, topics) {
  const hay = `${item.subcategory || ''} ${item.title || ''} ${item.section_heading || ''} ${(item.content || '').slice(0, 300)}`.toLowerCase()
  const subKey = String(item.subcategory || '').toLowerCase().replace(/[\s-]+/g, '_')
  for (const t of topics) {
    if (subKey && subKey.includes(t.key)) return t.key
  }
  for (const t of topics) {
    if (t.keywords.some((kw) => hay.includes(kw))) return t.key
  }
  return topics[0].key
}

function emptyBucket(key, label) {
  return {
    key,
    label,
    sources_total: 0,
    verified_sources: 0,
    documents_total: 0,
    approved_documents: 0,
    pending_documents: 0,
    approved_chunks: 0,
    pending_chunks: 0,
    needs_review_count: 0,
  }
}

/**
 * Computes deterministic, non-fabricated coverage across Alipur, Islamic Reference,
 * strictly isolated Marja authorities, and Other Knowledge.
 */
export function computeCoverageReport({ sources = [], documents = [], chunks = [], jobs = [] } = {}) {
  const localMap = new Map(LOCAL_ALIPUR_TOPICS.map((t) => [t.key, emptyBucket(t.key, t.label)]))
  const islamicMap = new Map(ISLAMIC_REFERENCE_TOPICS.map((t) => [t.key, emptyBucket(t.key, t.label)]))
  const marjaMap = new Map(AUTHORITIES.map((a) => [a, emptyBucket(a, MARJA_LABELS[a] || a)]))
  const otherMap = new Map([
    ['academic_research', emptyBucket('academic_research', 'Academic Research')],
    ['iranian_institution', emptyBucket('iranian_institution', 'Iranian Institutions')],
    ['general', emptyBucket('general', 'General Educational References')],
  ])

  let unassignedMarjaBlocked = 0

  const pickBucket = (item) => {
    const cat = item.category || 'general'
    if (cat === 'alipur') {
      return localMap.get(matchSubtopic(item, LOCAL_ALIPUR_TOPICS))
    }
    if (cat === 'islamic_reference') {
      return islamicMap.get(matchSubtopic(item, ISLAMIC_REFERENCE_TOPICS))
    }
    if (cat === 'marja') {
      const auth = String(item.authority || '').toLowerCase()
      if (!AUTHORITIES.includes(auth)) {
        unassignedMarjaBlocked += 1
        return null
      }
      return marjaMap.get(auth)
    }
    if (cat === 'academic_research') return otherMap.get('academic_research')
    if (cat === 'iranian_institution') return otherMap.get('iranian_institution')
    return otherMap.get('general')
  }

  for (const s of sources) {
    if (s.verification_status === 'archived') continue
    const b = pickBucket(s)
    if (!b) continue
    b.sources_total += 1
    if (s.verification_status === 'verified') b.verified_sources += 1
  }

  let docsNeedingReview = 0
  for (const d of documents) {
    if (d.review_status === 'archived') continue
    const b = pickBucket(d)
    if (!b) continue
    b.documents_total += 1
    if (d.review_status === 'approved') b.approved_documents += 1
    else if (d.review_status === 'pending') {
      b.pending_documents += 1
      b.needs_review_count += 1
      docsNeedingReview += 1
    }
  }

  let indexedChunks = 0
  let approvedChunks = 0
  let pendingChunks = 0
  for (const c of chunks) {
    if (c.review_status === 'archived') continue
    if (c.review_status === 'approved') {
      approvedChunks += 1
      if (Array.isArray(c.embedding) && c.embedding.length > 0) indexedChunks += 1
    } else if (c.review_status === 'pending') {
      pendingChunks += 1
    }
    const b = pickBucket(c)
    if (!b) continue
    if (c.review_status === 'approved') b.approved_chunks += 1
    else if (c.review_status === 'pending') b.pending_chunks += 1
  }

  const completedJobs = jobs
    .filter((j) => j.status === 'completed' || j.status === 'partial')
    .sort((a, b) => String(b.finished_at || b.started_at || '').localeCompare(String(a.finished_at || a.started_at || '')))

  const lastChunkTimestamp = chunks
    .map((c) => c.ingested_at)
    .filter(Boolean)
    .sort((a, b) => String(b).localeCompare(String(a)))[0] || null

  const lastSuccessfulIndexingAt = completedJobs[0]?.finished_at || completedJobs[0]?.started_at || lastChunkTimestamp || null

  const local_alipur = [...localMap.values()]
  const islamic_reference = [...islamicMap.values()]
  const marja_isolated = [...marjaMap.values()]
  const other_knowledge = [...otherMap.values()]

  const insufficient_categories = [
    ...local_alipur.map((b) => ({ group: 'Local Alipur', ...b })),
    ...islamic_reference.map((b) => ({ group: 'Islamic Educational References', ...b })),
    ...marja_isolated.map((b) => ({ group: 'Marja-Specific (Isolated)', ...b })),
    ...other_knowledge.map((b) => ({ group: 'Other Knowledge', ...b })),
  ].filter((b) => b.approved_documents === 0 && b.approved_chunks === 0)

  return {
    generated_at: new Date().toISOString(),
    coverage_note: COVERAGE_NOTE,
    marja_isolation_enforced: true,
    unassigned_marja_blocked: unassignedMarjaBlocked,
    totals: {
      sources_total: sources.filter((s) => s.verification_status !== 'archived').length,
      verified_sources: sources.filter((s) => s.verification_status === 'verified').length,
      enabled_sources: sources.filter((s) => s.enabled === true && s.verification_status !== 'archived').length,
      documents_total: documents.filter((d) => d.review_status !== 'archived').length,
      approved_documents: documents.filter((d) => d.review_status === 'approved').length,
      pending_documents: documents.filter((d) => d.review_status === 'pending').length,
      rejected_documents: documents.filter((d) => d.review_status === 'rejected').length,
      approved_chunks: approvedChunks,
      pending_chunks: pendingChunks,
      indexed_chunks: indexedChunks,
      documents_needing_review: docsNeedingReview,
      last_successful_indexing_at: lastSuccessfulIndexingAt,
    },
    sections: {
      local_alipur,
      islamic_reference,
      marja_isolated,
      other_knowledge,
    },
    insufficient_categories,
  }
}
