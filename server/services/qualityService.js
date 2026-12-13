import { createHash } from 'node:crypto'
import { AUTHORITIES, CATEGORIES, QUALITY_STATUSES, httpsUrl } from '../lib/validate.js'
import { normalizeText } from './retrieval.js'

const sha = (value) => createHash('sha256').update(String(value || '')).digest('hex')

const MARJA_TERMS_RE = /\b(sistani|khamenei|makarem|shirazi|wahid\s+khorasani|fatwa|marja|taqlid|risalah)\b/i
const OUTDATED_DAYS = 730 // ~2 years

function parseDateMs(raw) {
  if (!raw || typeof raw !== 'string') return null
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? ms : null
}

function highestSeverity(issues) {
  if (!issues.length) return 'Good'
  if (issues.some((i) => i.severity === 'Failed')) return 'Failed'
  if (issues.some((i) => i.severity === 'Warning')) return 'Warning'
  if (issues.some((i) => i.severity === 'Needs Review')) return 'Needs Review'
  return 'Good'
}

/**
 * Evaluates a single extracted document record against Phase 5 quality checks.
 * Never mutates or deletes records; returns deterministic issues and overall status.
 */
export function evaluateDocumentQuality(doc, {
  source = null,
  chunks = [],
  duplicateHashCount = 1,
  duplicateUrlCount = 1,
  nowMs = Date.now(),
} = {}) {
  const issues = []
  const add = (code, severity, reason) => issues.push({ code, severity, reason })

  if (doc.extraction_status === 'failed') {
    add('EXTRACTION_FAILED', 'Failed', 'Document extraction failed on the latest run.')
  }

  const targetUrl = doc.canonical_url || doc.original_url
  if (!targetUrl || !httpsUrl(targetUrl, { max: 1200 })) {
    add('BROKEN_OR_INVALID_URL', 'Failed', 'Source URL is missing or not a valid public HTTPS URL.')
  }

  const title = String(doc.title || '').trim()
  if (!title || /^untitled/i.test(title)) {
    add('MISSING_TITLE', 'Warning', 'Document title is missing or defaults to "Untitled".')
  }

  if (!doc.language) {
    add('MISSING_LANGUAGE', 'Needs Review', 'Language metadata is missing and should be confirmed.')
  }

  const hasDate = Boolean(doc.publication_date)
  if (!hasDate && ['islamic_reference', 'iranian_institution', 'academic_research', 'alipur'].includes(doc.category || source?.category)) {
    add('MISSING_PUBLICATION_DATE', 'Needs Review', 'Publication date was not detected in document metadata.')
  }

  if (!doc.author && !doc.organization) {
    add('MISSING_AUTHOR_OR_ORG', 'Needs Review', 'Author and organization metadata are both missing.')
  }

  const combinedLen = chunks.reduce((sum, c) => sum + String(c.content || '').trim().length, 0)
  if (doc.extraction_status !== 'failed') {
    if (!chunks.length || combinedLen === 0) {
      add('EMPTY_EXTRACTION', 'Failed', 'Document has zero extracted text chunks.')
    } else if (combinedLen < 120) {
      add('SHORT_OR_INCOMPLETE', 'Warning', `Extracted text is suspiciously short (${combinedLen} characters).`)
    }
  }

  if (duplicateHashCount > 1) {
    add('DUPLICATE_DOCUMENT_CONTENT', 'Warning', `Identical content hash appears in ${duplicateHashCount} documents.`)
  } else if (duplicateUrlCount > 1) {
    add('DUPLICATE_DOCUMENT_URL', 'Warning', `Canonical URL appears across ${duplicateUrlCount} documents.`)
  }

  const dateMs = parseDateMs(doc.publication_date) || parseDateMs(doc.updated_at) || parseDateMs(doc.created_at)
  if (dateMs && (nowMs - dateMs) / 86_400_000 > OUTDATED_DAYS) {
    add('OUTDATED_DOCUMENT', 'Needs Review', 'Document date is over 2 years old; verify whether info is still current.')
  }

  if (source) {
    if (doc.category && source.category && doc.category !== source.category) {
      add('INCONSISTENT_SOURCE_CATEGORY', 'Warning', `Document category (${doc.category}) differs from parent source (${source.category}).`)
    }
    if (source.category === 'marja' && doc.authority !== source.authority) {
      add('INCONSISTENT_MARJA_AUTHORITY', 'Failed', `Document authority (${doc.authority || 'none'}) does not match parent source (${source.authority}).`)
    }
  }

  if (doc.category === 'marja' && (!doc.authority || !AUTHORITIES.includes(doc.authority))) {
    add('MISSING_MARJA_AUTHORITY', 'Failed', 'Marja document lacks a valid explicit authority.')
  }

  const textSample = `${title} ${chunks.slice(0, 2).map((c) => c.content || '').join(' ')}`
  if (doc.category !== 'marja' && MARJA_TERMS_RE.test(textSample) && doc.category !== 'islamic_reference') {
    add('POSSIBLE_MISCLASSIFICATION', 'Needs Review', 'Content mentions Marja or fatwa terminology while assigned to a non-religious category.')
  }

  return {
    target_type: 'document',
    id: doc.document_id,
    title: title || 'Untitled document',
    category: doc.category || source?.category || 'general',
    authority: doc.authority || null,
    language: doc.language || null,
    review_status: doc.review_status || 'pending',
    extraction_status: doc.extraction_status || 'extracted',
    quality_status: highestSeverity(issues),
    issues,
    chunk_count: chunks.length,
    total_chars: combinedLen,
    reviewed: Boolean(doc.quality_reviewed_at),
    quality_reviewed_by: doc.quality_reviewed_by || null,
    quality_reviewed_at: doc.quality_reviewed_at || null,
  }
}

/**
 * Evaluates an individual knowledge chunk for Phase 5 quality warnings.
 */
export function evaluateChunkQuality(chunk, {
  source = null,
  duplicateContentCount = 1,
  nowMs = Date.now(),
} = {}) {
  const issues = []
  const add = (code, severity, reason) => issues.push({ code, severity, reason })

  const content = String(chunk.content || '').trim()
  if (!content) {
    add('EMPTY_CHUNK', 'Failed', 'Chunk content is empty.')
  } else if (content.length < 40) {
    add('NEARLY_EMPTY_CHUNK', 'Warning', `Chunk content is very short (${content.length} chars).`)
  }

  if (!chunk.source_url || !httpsUrl(chunk.source_url, { max: 1200 })) {
    add('MISSING_OR_BROKEN_SOURCE_URL', 'Failed', 'Chunk has no valid HTTPS source reference URL.')
  }

  const title = String(chunk.title || '').trim()
  if (!title || /^untitled/i.test(title)) {
    add('MISSING_TITLE', 'Warning', 'Chunk title is missing or defaults to "Untitled".')
  }

  if (!chunk.language) {
    add('MISSING_LANGUAGE', 'Needs Review', 'Chunk language metadata is unset.')
  }

  if (!chunk.source_name && !chunk.author) {
    add('MISSING_ATTRIBUTION', 'Needs Review', 'Publisher/source_name and author are missing.')
  }

  if (!chunk.published_at && ['alipur', 'islamic_reference', 'iranian_institution', 'academic_research'].includes(chunk.category)) {
    add('MISSING_PUBLICATION_DATE', 'Needs Review', 'Publication date metadata is missing.')
  }

  if (duplicateContentCount > 1) {
    add('DUPLICATE_CHUNK', 'Warning', `Normalized chunk text duplicates ${duplicateContentCount - 1} other chunk(s).`)
  }

  const dateMs = parseDateMs(chunk.published_at) || parseDateMs(chunk.ingested_at)
  if (dateMs && (nowMs - dateMs) / 86_400_000 > OUTDATED_DAYS) {
    add('OUTDATED_CHUNK', 'Needs Review', 'Chunk reference is older than 2 years.')
  }

  if (chunk.category === 'marja' && (!chunk.authority || !AUTHORITIES.includes(chunk.authority))) {
    add('INVALID_MARJA_AUTHORITY', 'Failed', 'Marja chunk must specify one valid authority.')
  }

  if (source && source.category && chunk.category && source.category !== chunk.category) {
    add('INCONSISTENT_SOURCE_METADATA', 'Warning', `Chunk category (${chunk.category}) differs from parent source (${source.category}).`)
  }

  if (chunk.category && !CATEGORIES.includes(chunk.category) && chunk.category !== 'general') {
    add('LEGACY_CATEGORY', 'Needs Review', `Uses legacy category "${chunk.category}".`)
  }

  if (chunk.category !== 'marja' && chunk.category !== 'islamic_reference' && MARJA_TERMS_RE.test(`${title} ${content}`)) {
    add('POSSIBLE_MISCLASSIFICATION', 'Needs Review', 'Chunk mentions Marja/fatwa terms outside religious categories.')
  }

  return {
    target_type: 'chunk',
    id: chunk.id,
    document_id: chunk.document_id || null,
    source_id: chunk.source_id || null,
    title: title || 'Untitled chunk',
    category: chunk.category || 'general',
    authority: chunk.authority || null,
    language: chunk.language || null,
    review_status: chunk.review_status || 'pending',
    source_url: chunk.source_url || null,
    quality_status: highestSeverity(issues),
    issues,
    reviewed: Boolean(chunk.quality_reviewed_at),
    quality_reviewed_by: chunk.quality_reviewed_by || null,
    quality_reviewed_at: chunk.quality_reviewed_at || null,
  }
}

/**
 * Runs a non-destructive library-wide quality evaluation across sources, documents, and chunks.
 */
export function analyzeLibraryQuality({ sources = [], documents = [], chunks = [], nowMs = Date.now() } = {}) {
  const sourceById = new Map(sources.map((s) => [s.source_id, s]))

  // Map chunks by document_id and compute normalized chunk duplicates
  const chunksByDoc = new Map()
  const chunkNormCounts = new Map()
  for (const c of chunks) {
    if (c.document_id) {
      const list = chunksByDoc.get(c.document_id) || []
      list.push(c)
      chunksByDoc.set(c.document_id, list)
    }
    const norm = sha(normalizeText(c.content || '').replace(/\s+/g, ' ').trim())
    chunkNormCounts.set(norm, (chunkNormCounts.get(norm) || 0) + 1)
  }

  const docHashCounts = new Map()
  const docUrlCounts = new Map()
  for (const d of documents) {
    if (d.content_hash) docHashCounts.set(d.content_hash, (docHashCounts.get(d.content_hash) || 0) + 1)
    const u = d.canonical_url || d.original_url
    if (u) docUrlCounts.set(u, (docUrlCounts.get(u) || 0) + 1)
  }

  const documentReports = documents.map((d) =>
    evaluateDocumentQuality(d, {
      source: sourceById.get(d.source_id) || null,
      chunks: chunksByDoc.get(d.document_id) || [],
      duplicateHashCount: docHashCounts.get(d.content_hash) || 1,
      duplicateUrlCount: docUrlCounts.get(d.canonical_url || d.original_url) || 1,
      nowMs,
    }),
  )

  const chunkReports = chunks.map((c) => {
    const norm = sha(normalizeText(c.content || '').replace(/\s+/g, ' ').trim())
    return evaluateChunkQuality(c, {
      source: sourceById.get(c.source_id) || null,
      duplicateContentCount: chunkNormCounts.get(norm) || 1,
      nowMs,
    })
  })

  const countStatuses = (items) => {
    const counts = Object.fromEntries(QUALITY_STATUSES.map((s) => [s, 0]))
    for (const item of items) counts[item.quality_status] = (counts[item.quality_status] || 0) + 1
    return counts
  }

  const issueCounts = {}
  for (const report of [...documentReports, ...chunkReports]) {
    for (const iss of report.issues) {
      issueCounts[iss.code] = (issueCounts[iss.code] || 0) + 1
    }
  }

  return {
    checked_at: new Date(nowMs).toISOString(),
    summary: {
      documents_total: documentReports.length,
      chunks_total: chunkReports.length,
      documents_by_status: countStatuses(documentReports),
      chunks_by_status: countStatuses(chunkReports),
      issue_counts: issueCounts,
    },
    documents: documentReports,
    chunks: chunkReports,
  }
}
