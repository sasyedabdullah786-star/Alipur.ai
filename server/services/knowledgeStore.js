import { createHash } from 'node:crypto'
import { getKnowledgeDb, fieldValue } from './firebaseAdmin.js'
import { AppError } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import {
  AUTHORITIES,
  DOC_ID,
  LANGUAGES,
  LEGACY_CATEGORIES,
  QUALITY_STATUSES,
  REVIEW_STATUSES,
  RIGHTS_BASES as VALID_RIGHTS_BASES,
  SAFE_ID,
  oneOf,
  str,
} from '../lib/validate.js'
import { rankChunks } from './retrieval.js'
import { chunkEmbeddingText, embedQuery, embedTexts, embeddingInfo, embeddingsConfigured, getEmbeddingCacheStats } from './embeddings.js'
import { clearGeminiResponseCache } from './geminiManager.js'
import { chunkStructuredDocument, toFirestoreCompatibleChunk } from './chunker.js'
import { evaluateChunkQuality } from './qualityService.js'
import { applyTranslationReview } from './translationService.js'
import { getRestFirestoreStats, isRestFirestoreAvailable, restLoadApproved, restLoadVerifiedSources, restStillApproved } from './firestoreRest.js'

export const COLLECTION = 'alipur_knowledge_chunks'
const MAX_CHUNKS_PER_INGEST = 350
const MAX_WRITES_PER_INGEST = 400
const MAX_APPROVED_LOADED = 2000
const CHUNK_SIZE = 1400
const CHUNK_OVERLAP = 180
export const RIGHTS_BASES = ['public_domain', 'license_allows_rag', 'written_permission', 'user_owned_content']

const sha = (value) => createHash('sha256').update(value).digest('hex')
function clean(value, max = 12000) {
  if (typeof value !== 'string') return ''
  return value.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max)
}

async function requireDb() {
  const db = await getKnowledgeDb()
  if (!db) throw new AppError('Firestore is not configured. Add FIREBASE_PROJECT_ID and server credentials.', { status: 503, code: 'FIRESTORE_NOT_CONFIGURED' })
  return db
}

/* ───────────── ingestion: everything lands as PENDING ───────────── */

export function chunkText(input) {
  const text = clean(input, 30000)
  if (!text) return []
  const chunks = []
  let start = 0
  while (start < text.length && chunks.length < MAX_CHUNKS_PER_INGEST) {
    let end = Math.min(text.length, start + CHUNK_SIZE)
    if (end < text.length) {
      const boundary = text.lastIndexOf(' ', end)
      if (boundary > start + 800) end = boundary
    }
    chunks.push(text.slice(start, end).trim())
    if (end >= text.length) break
    start = Math.max(start + 1, end - CHUNK_OVERLAP)
  }
  return chunks.filter(Boolean)
}

function asString(obj, keys, max = 12000) {
  for (const key of keys) {
    const value = obj?.[key]
    if (typeof value === 'string' && value.trim()) return clean(value, max)
  }
  return ''
}

export function extractRecords(payload) {
  const records = []
  const visited = new Set()
  const candidateKeys = ['records', 'items', 'results', 'pages', 'posts', 'videos', 'resources', 'documents', 'entries', 'data']
  function visit(value, inherited = {}) {
    if (!value || typeof value !== 'object' || visited.has(value)) return
    visited.add(value)
    if (Array.isArray(value)) { for (const item of value) visit(item, inherited); return }
    const title = asString(value, ['title', 'name', 'heading', 'video_title', 'document_title'], 500)
    const content = asString(value, ['content', 'text', 'excerpt', 'description', 'body', 'transcript', 'text_content'], 20000)
    const url = asString(value, ['source_url', 'url', 'canonical_url', 'link', 'web_url'], 1200) || inherited.source_url || ''
    if (content.length >= 60 || (title.length >= 8 && url)) {
      records.push({
        title: title || 'Untitled source',
        content: content || title,
        source_url: url,
        source_name: asString(value, ['source_name', 'author', 'channel_name', 'publisher'], 300) || inherited.source_name || '',
        author: asString(value, ['author', 'byline'], 300) || null,
        published_at: typeof (value.published_at || value.publication_date) === 'string' ? (value.published_at || value.publication_date).slice(0, 120) : null,
        language: asString(value, ['language', 'lang'], 40) || null,
        category: asString(value, ['category', 'source_type', 'type'], 100) || inherited.category || 'general',
        upstream_verification: asString(value, ['verification_status'], 80) || 'NEEDS_REVIEW',
        authority: asString(value, ['authority', 'marja', 'marja_name'], 80) || inherited.authority || null,
      })
    }
    const context = {
      source_url: url || inherited.source_url,
      source_name: asString(value, ['source_name', 'author', 'channel_name', 'publisher'], 300) || inherited.source_name,
      category: asString(value, ['category', 'source_type', 'type'], 100) || inherited.category,
      authority: asString(value, ['authority', 'marja', 'marja_name'], 80) || inherited.authority,
    }
    for (const key of candidateKeys) if (value[key]) visit(value[key], context)
  }
  visit(payload)
  if (!records.length && payload && typeof payload === 'object') {
    const title = asString(payload, ['title'])
    const content = asString(payload, ['content', 'text', 'excerpt', 'body'], 20000)
    if (content.length >= 60) records.push({ title: title || 'Untitled source', content, source_url: asString(payload, ['source_url', 'url'], 1200), source_name: asString(payload, ['source_name'], 300), author: null, published_at: null, language: null, category: 'general', upstream_verification: 'NEEDS_REVIEW', authority: null })
  }
  const unique = new Map()
  for (const record of records) {
    const key = sha(`${record.source_url}|${record.title}|${record.content}`)
    unique.set(key, { ...record, source_hash: key })
  }
  return [...unique.values()]
}

/**
 * Imports are content-addressed (chunk id = hash of source content + index). A chunk that already
 * exists is left exactly as it is — re-importing never silently flips an approved or rejected
 * chunk back to pending.
 */
export async function ingestPayload(payload, options = {}) {
  const db = await requireDb()
  const FV = await fieldValue()
  const records = extractRecords(payload)
  if (!records.length) return { received: 0, chunks_written: 0, chunks_skipped_existing: 0, pending_review: 0, message: 'The source returned no extractable text records.' }
  const planned = []
  const now = new Date().toISOString()
  for (const record of records) {
    const chunks = chunkText(clean(`${record.title}\n\n${record.content}`, 30000))
    for (let index = 0; index < chunks.length && planned.length < MAX_WRITES_PER_INGEST; index += 1) {
      planned.push({ id: sha(`${record.source_hash}|${index}`), record, index, count: chunks.length, chunk: chunks[index] })
    }
    if (planned.length >= MAX_WRITES_PER_INGEST) break
  }
  const refs = planned.map((p) => db.collection(COLLECTION).doc(p.id))
  const existing = refs.length ? await db.getAll(...refs) : []
  const existingIds = new Set(existing.filter((d) => d.exists).map((d) => d.id))
  const batch = db.batch()
  let written = 0
  planned.forEach((p, i) => {
    if (existingIds.has(p.id)) return
    batch.set(refs[i], {
      title: p.record.title, content: p.chunk, source_url: p.record.source_url || null, source_name: p.record.source_name || null,
      author: p.record.author, published_at: p.record.published_at, language: p.record.language,
      category: options.category || p.record.category || 'general', authority: options.authority || p.record.authority || null,
      source_hash: p.record.source_hash, chunk_index: p.index, chunk_count: p.count, upstream_verification: p.record.upstream_verification,
      review_status: 'pending', rights_status: 'unverified', ingested_at: now, updated_at: FV.serverTimestamp(),
    })
    written += 1
  })
  if (written) await batch.commit()
  return { received: records.length, chunks_written: written, chunks_skipped_existing: planned.length - written, pending_review: written, message: 'Imported content is pending human review and cannot be used in answers yet.' }
}

function isAdminDbUnavailable(error) {
  if (!error) return false
  if (error.code === 'FIRESTORE_NOT_CONFIGURED' || error.code === 7 || error.code === 5 || error.code === 'PERMISSION_DENIED' || error.code === 'NOT_FOUND') {
    return true
  }
  const msg = String(error.message || '').toLowerCase()
  return msg.includes('permission_denied') || msg.includes('could not load the default credentials') || msg.includes('insufficient permissions')
}

export async function ingestStructuredDocument(doc, options = {}) {
  const db = await requireDb()
  const FV = await fieldValue()
  const planned = chunkStructuredDocument(doc, options).slice(0, MAX_WRITES_PER_INGEST)
  if (!planned.length) {
    return { received: 0, chunks_written: 0, chunks_skipped_existing: 0, pending_review: 0, message: 'No extractable text content was found.' }
  }
  const refs = planned.map((p) => db.collection(COLLECTION).doc(p.id))
  const existing = refs.length ? await db.getAll(...refs) : []
  const existingIds = new Set(existing.filter((d) => d.exists).map((d) => d.id))
  const batch = db.batch()
  let written = 0
  planned.forEach((p, i) => {
    if (existingIds.has(p.id)) return
    batch.set(refs[i], { ...toFirestoreCompatibleChunk(p), updated_at: FV.serverTimestamp() })
    written += 1
  })
  if (written) await batch.commit()
  return {
    received: 1,
    chunks_written: written,
    chunks_skipped_existing: planned.length - written,
    pending_review: written,
    message: 'Imported content is pending human review and cannot be used in answers yet.',
  }
}

/* ───────────── approved-set cache + retrieval ───────────── */

let cache = { at: 0, chunks: null, source: null }
let verifiedSourcesCache = { at: 0, sources: null }
let publicSourcesCache = { at: 0, summary: null }
let approvedInFlight = null
let verifiedSourcesInFlight = null
let publicSourcesInFlight = null
const retrievalQueryCache = new Map()
const QUERY_RETRIEVAL_CACHE_MAX = 64

const perfStats = {
  approved_cache_hits: 0,
  approved_cache_misses: 0,
  approved_in_flight_coalesced: 0,
  sources_cache_hits: 0,
  sources_cache_misses: 0,
  sources_in_flight_coalesced: 0,
  query_cache_hits: 0,
  query_cache_misses: 0,
  retrievals_total: 0,
  retrieval_latency_sum_ms: 0,
  last_retrieval_at: null,
  last_indexed_at: null,
  admin_estimated_reads: 0,
  admin_estimated_writes: 0,
}

const ttl = () => Number(process.env.KNOWLEDGE_CACHE_TTL_MS ?? 60_000)
export const invalidateKnowledgeCache = () => {
  cache = { at: 0, chunks: null, source: null }
  verifiedSourcesCache = { at: 0, sources: null }
  publicSourcesCache = { at: 0, summary: null }
  approvedInFlight = null
  verifiedSourcesInFlight = null
  publicSourcesInFlight = null
  retrievalQueryCache.clear()
  clearGeminiResponseCache()
}
export const cacheAgeMs = () => (cache.chunks ? Date.now() - cache.at : null)

export function getKnowledgePerformanceStats() {
  const approvedTotal = perfStats.approved_cache_hits + perfStats.approved_cache_misses
  const queryTotal = perfStats.query_cache_hits + perfStats.query_cache_misses
  const restStats = getRestFirestoreStats()
  const approxChunksBytes = Array.isArray(cache.chunks)
    ? cache.chunks.reduce((sum, c) => sum + Buffer.byteLength(String(c.content || '')) + Buffer.byteLength(String(c.title || '')) + (Array.isArray(c.embedding) ? c.embedding.length * 8 : 0) + 320, 0)
    : 0
  return {
    cache: {
      ttl_ms: ttl(),
      approved_chunks_cached: Array.isArray(cache.chunks) ? cache.chunks.length : 0,
      approved_cache_source: cache.source,
      approved_cache_age_ms: cacheAgeMs(),
      approved_hits: perfStats.approved_cache_hits,
      approved_misses: perfStats.approved_cache_misses,
      approved_hit_rate: approvedTotal ? Number((perfStats.approved_cache_hits / approvedTotal).toFixed(3)) : 0,
      approved_in_flight_coalesced: perfStats.approved_in_flight_coalesced,
      verified_sources_cached: Array.isArray(verifiedSourcesCache.sources) ? verifiedSourcesCache.sources.length : 0,
      sources_hits: perfStats.sources_cache_hits,
      sources_misses: perfStats.sources_cache_misses,
      sources_in_flight_coalesced: perfStats.sources_in_flight_coalesced,
      query_cache_entries: retrievalQueryCache.size,
      query_cache_max: QUERY_RETRIEVAL_CACHE_MAX,
      query_hits: perfStats.query_cache_hits,
      query_misses: perfStats.query_cache_misses,
      query_hit_rate: queryTotal ? Number((perfStats.query_cache_hits / queryTotal).toFixed(3)) : 0,
      embedding_query_cache: getEmbeddingCacheStats(),
    },
    retrieval: {
      total_queries: perfStats.retrievals_total,
      avg_latency_ms: perfStats.retrievals_total ? Math.round(perfStats.retrieval_latency_sum_ms / perfStats.retrievals_total) : null,
      last_retrieval_at: perfStats.last_retrieval_at,
      last_indexed_at: perfStats.last_indexed_at,
    },
    firestore_estimated: {
      measurement: 'estimated_server_process_only',
      reads: perfStats.admin_estimated_reads + restStats.estimated_docs_read,
      writes: perfStats.admin_estimated_writes,
      rest_queries: restStats.run_queries,
      rest_doc_gets: restStats.doc_gets,
      rest_errors: restStats.errors,
      approx_approved_cache_bytes: approxChunksBytes,
    },
  }
}

/** Loads enabled + verified source registry entries for trust-tier weighting & live search. */
export async function loadVerifiedSources({ force = false } = {}) {
  if (!force && verifiedSourcesCache.sources && Date.now() - verifiedSourcesCache.at < ttl()) {
    perfStats.sources_cache_hits += 1
    return verifiedSourcesCache.sources
  }
  if (!force && verifiedSourcesInFlight) {
    perfStats.sources_in_flight_coalesced += 1
    return verifiedSourcesInFlight
  }
  perfStats.sources_cache_misses += 1

  const task = (async () => {
    try {
      const db = await requireDb()
      const snap = await db.collection('alipur_sources').where('verification_status', '==', 'verified').limit(200).get()
      perfStats.admin_estimated_reads += Math.max(1, snap.docs.length)
      const sources = snap.docs
        .map((doc) => ({ source_id: doc.id, ...doc.data() }))
        .filter((s) => s.verification_status === 'verified' && s.enabled === true)
      verifiedSourcesCache = { at: Date.now(), sources }
      return sources
    } catch (error) {
      if (!isAdminDbUnavailable(error) || !isRestFirestoreAvailable()) {
        logger.warn('load_verified_sources_failed', { code: error.code || 'UNKNOWN' })
        return []
      }
      try {
        const sources = await restLoadVerifiedSources({ collection: 'alipur_sources', limit: 200 })
        verifiedSourcesCache = { at: Date.now(), sources }
        return sources
      } catch (restError) {
        logger.warn('rest_verified_sources_failed', { code: restError.code || 'UNKNOWN' })
        return []
      }
    }
  })()

  if (!force) {
    verifiedSourcesInFlight = task.finally(() => {
      if (verifiedSourcesInFlight === task) verifiedSourcesInFlight = null
    })
    return verifiedSourcesInFlight
  }
  return task
}

export function buildSourceRegistryMap(sources) {
  const map = new Map()
  for (const s of sources || []) {
    if (s.source_id) map.set(s.source_id, s)
    if (s.domain) map.set(s.domain, s)
  }
  return map
}

/** Approved chunks only (the Firestore query filters, and we re-check in code as defence in depth). */
export async function loadApproved({ force = false } = {}) {
  if (!force && cache.chunks && Date.now() - cache.at < ttl()) {
    perfStats.approved_cache_hits += 1
    return cache.chunks
  }
  if (!force && approvedInFlight) {
    perfStats.approved_in_flight_coalesced += 1
    return approvedInFlight
  }
  perfStats.approved_cache_misses += 1

  const task = (async () => {
    try {
      const db = await requireDb()
      const snap = await db.collection(COLLECTION).where('review_status', '==', 'approved').limit(MAX_APPROVED_LOADED).get()
      perfStats.admin_estimated_reads += Math.max(1, snap.docs.length)
      const chunks = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((chunk) => chunk.review_status === 'approved')
      cache = { at: Date.now(), chunks, source: 'admin' }
      return chunks
    } catch (error) {
      if (!isAdminDbUnavailable(error) || !isRestFirestoreAvailable()) throw error
      const chunks = await restLoadApproved({ collection: COLLECTION, limit: MAX_APPROVED_LOADED })
      cache = { at: Date.now(), chunks, source: 'rest' }
      return chunks
    }
  })()

  if (!force) {
    approvedInFlight = task.finally(() => {
      if (approvedInFlight === task) approvedInFlight = null
    })
    return approvedInFlight
  }
  return task
}

/** Last line of defence: re-read the chosen records so a chunk un-approved elsewhere never leaks from a stale cache. */
async function stillApproved(ids) {
  if (!ids.length) return new Set()
  try {
    const db = await requireDb()
    const docs = await db.getAll(...ids.map((id) => db.collection(COLLECTION).doc(id)))
    return new Set(docs.filter((d) => d.exists && d.data()?.review_status === 'approved').map((d) => d.id))
  } catch (error) {
    if (!isAdminDbUnavailable(error) || !isRestFirestoreAvailable()) throw error
    return restStillApproved(ids, { collection: COLLECTION })
  }
}

const toSource = ({ chunk, scores }) => ({
  id: chunk.id,
  score: Number((scores.rerank ?? scores.fused ?? 0).toFixed(5)),
  scores,
  title: chunk.title,
  excerpt: chunk.content,
  source_url: chunk.source_url,
  source_name: chunk.source_name,
  author: chunk.author,
  published_at: chunk.published_at,
  ingested_at: chunk.ingested_at || null,
  language: chunk.language,
  category: chunk.category,
  authority: chunk.authority,
  upstream_verification: chunk.upstream_verification,
  review_status: 'approved',
  ...(chunk.document_id ? { document_id: chunk.document_id } : {}),
  ...(chunk.source_id ? { source_id: chunk.source_id } : {}),
  ...(chunk.source_type ? { source_type: chunk.source_type } : {}),
  ...(chunk.source_hash ? { source_hash: chunk.source_hash } : {}),
  ...(chunk.trust_tier ? { trust_tier: chunk.trust_tier } : {}),
  ...(chunk.verification_status ? { verification_status: chunk.verification_status } : {}),
  ...(chunk.page_number != null ? { page_number: chunk.page_number } : {}),
  ...(chunk.section_heading ? { section_heading: chunk.section_heading } : {}),
  ...(chunk.live ? { live: true } : {}),
})

export async function retrieveApproved(query, options = {}) {
  const startedAt = Date.now()
  const limit = options.limit || 5
  const authority = options.authority || null
  const category = options.category || null
  const cacheKey = `${String(query).slice(0, 300)}|${authority || ''}|${category || ''}|${limit}`
  const cached = retrievalQueryCache.get(cacheKey)

  let ranked
  if (cached && cached.expiresAt > Date.now()) {
    perfStats.query_cache_hits += 1
    retrievalQueryCache.delete(cacheKey)
    retrievalQueryCache.set(cacheKey, cached)
    ranked = cached.ranked
  } else {
    perfStats.query_cache_misses += 1
    const [chunks, verifiedSources] = await Promise.all([loadApproved(), loadVerifiedSources()])
    const sourceMap = buildSourceRegistryMap(verifiedSources)
    let queryEmbedding = null
    if (embeddingsConfigured() && chunks.some((c) => Array.isArray(c.embedding))) {
      try { queryEmbedding = await embedQuery(query.slice(0, 1000)) } catch (error) { logger.warn('query_embedding_failed', { code: error.code }) }
    }
    ranked = rankChunks({
      query,
      queryEmbedding,
      chunks,
      authority,
      category,
      limit,
      semanticMin: Number(process.env.RETRIEVAL_SEMANTIC_MIN) || 0.55,
      sourceMap,
    })
    if (retrievalQueryCache.size >= QUERY_RETRIEVAL_CACHE_MAX) {
      const oldest = retrievalQueryCache.keys().next().value
      if (oldest !== undefined) retrievalQueryCache.delete(oldest)
    }
    retrievalQueryCache.set(cacheKey, { ranked, expiresAt: Date.now() + ttl() })
  }

  const keep = await stillApproved(ranked.results.map((r) => r.chunk.id))
  const results = ranked.results.filter((r) => keep.has(r.chunk.id))
  const sources = results.map(toSource)
  perfStats.retrievals_total += 1
  perfStats.retrieval_latency_sum_ms += Math.max(0, Date.now() - startedAt)
  perfStats.last_retrieval_at = new Date().toISOString()
  Object.defineProperty(sources, 'method', { value: ranked.method, enumerable: false })
  Object.defineProperty(sources, 'confidence', { value: ranked.confidence, enumerable: false })
  return sources
}

/** Admin diagnostics: the full ranking with component scores and what was filtered out and why. */
export async function diagnose(query, options = {}) {
  const [chunks, verifiedSources] = await Promise.all([loadApproved({ force: true }), loadVerifiedSources({ force: true })])
  const sourceMap = buildSourceRegistryMap(verifiedSources)
  let queryEmbedding = null
  let embeddingError = null
  if (embeddingsConfigured() && chunks.some((c) => Array.isArray(c.embedding))) {
    try { queryEmbedding = await embedQuery(query.slice(0, 1000)) } catch (error) { embeddingError = error.code || 'EMBEDDING_FAILED' }
  }
  const ranked = rankChunks({
    query,
    queryEmbedding,
    chunks,
    authority: options.authority || null,
    category: options.category || null,
    limit: 8,
    semanticMin: Number(process.env.RETRIEVAL_SEMANTIC_MIN) || 0.55,
    sourceMap,
  })
  return {
    method: ranked.method,
    confidence: ranked.confidence,
    approved_loaded: chunks.length,
    verified_sources_loaded: verifiedSources.length,
    considered: ranked.considered,
    excluded: ranked.excluded,
    matched: ranked.matched,
    embedding: { configured: embeddingsConfigured(), query_embedded: Boolean(queryEmbedding), error: embeddingError, chunks_with_embedding: chunks.filter((c) => Array.isArray(c.embedding)).length },
    results: ranked.results.map(({ chunk, scores }) => ({
      id: chunk.id,
      title: chunk.title,
      category: chunk.category,
      authority: chunk.authority,
      source_url: chunk.source_url,
      document_id: chunk.document_id || null,
      section_heading: chunk.section_heading || null,
      page_number: chunk.page_number ?? null,
      trust_tier: chunk.trust_tier || null,
      excerpt: String(chunk.content).slice(0, 280),
      scores,
    })),
  }
}

/* ───────────── review workflow ───────────── */

async function embedSingle(id) {
  const db = await requireDb()
  const doc = await db.collection(COLLECTION).doc(id).get()
  const data = doc.data()
  if (!doc.exists || data.review_status !== 'approved') return false
  const [vector] = await embedTexts([chunkEmbeddingText(data)], 'RETRIEVAL_DOCUMENT')
  const info = embeddingInfo()
  await db.collection(COLLECTION).doc(id).update({ embedding: vector, embedding_model: info.model, embedding_dims: vector.length })
  return true
}

export async function updateReviewStatus(id, status, reviewerUid, note = '', rightsBasis = '') {
  const db = await requireDb()
  const FV = await fieldValue()
  if (!DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
  if (!REVIEW_STATUSES.includes(status)) throw new AppError('Status must be approved, rejected, pending, or archived.', { status: 400, code: 'INVALID_STATUS' })
  if (status === 'approved' && !RIGHTS_BASES.includes(rightsBasis)) {
    throw new AppError('Approval requires a reviewer-declared rights basis: public_domain, license_allows_rag, written_permission, or user_owned_content.', { status: 400, code: 'RIGHTS_BASIS_REQUIRED' })
  }
  const ref = db.collection(COLLECTION).doc(id)
  const doc = await ref.get()
  if (!doc.exists) throw new AppError('Knowledge record not found.', { status: 404, code: 'KNOWLEDGE_NOT_FOUND' })
  const data = doc.data()
  if (status === 'approved' && !data.source_url) throw new AppError('This record has no source URL and cannot be approved for citation-backed retrieval.', { status: 400, code: 'SOURCE_URL_REQUIRED' })
  if (status === 'approved' && data.category === 'marja' && !data.authority) throw new AppError('Marja material must have a specific authority before approval.', { status: 400, code: 'MARJA_AUTHORITY_REQUIRED' })
  const nowIso = new Date().toISOString()
  const update = { review_status: status, review_note: clean(note, 1000), reviewed_by: reviewerUid, reviewed_at: FV.serverTimestamp(), updated_at: FV.serverTimestamp() }
  if (status === 'approved') {
    Object.assign(update, { rights_status: 'reviewer_declared_basis', rights_basis: rightsBasis, rights_reviewed_by: reviewerUid, rights_reviewed_at: FV.serverTimestamp() })
  } else {
    Object.assign(update, { embedding: FV.delete(), embedding_model: FV.delete(), embedding_dims: FV.delete() }) // unapproved content carries no search vector
    if (status === 'archived') update.archived_at = nowIso
  }
  await ref.update(update)

  if (data.document_id) {
    try {
      const docRef = db.collection('alipur_documents').doc(data.document_id)
      const docSnap = await docRef.get()
      if (docSnap.exists) {
        const docPatch = {
          review_status: status,
          updated_at: nowIso,
          ...(status === 'approved' && rightsBasis ? { rights_basis: rightsBasis } : {}),
          ...(status === 'archived' ? { extraction_status: 'archived', archived_at: nowIso } : {}),
        }
        await docRef.update(docPatch)
      }
    } catch {
      // Best-effort sync to alipur_documents
    }
  }

  invalidateKnowledgeCache()
  let embedded = false
  if (status === 'approved' && embeddingsConfigured()) {
    try { embedded = await embedSingle(id) } catch (error) { logger.warn('embed_on_approve_failed', { id, code: error.code }) }
  }
  return { id, review_status: status, embedded }
}

export async function updateReviewMetadata(id, patch = {}, actorUid = 'admin') {
  const db = await requireDb()
  const FV = await fieldValue()
  if (!DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
  const ref = db.collection(COLLECTION).doc(id)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Knowledge record not found.', { status: 404, code: 'KNOWLEDGE_NOT_FOUND' })
  const current = snap.data()

  const nextTitle = patch.title !== undefined ? str(patch.title, { max: 500 }) : current.title
  if (!nextTitle) throw new AppError('Title cannot be empty.', { status: 400, code: 'TITLE_REQUIRED' })

  const nextCategory = patch.category !== undefined ? oneOf(patch.category, LEGACY_CATEGORIES, null) : (current.category || 'general')
  if (!nextCategory) throw new AppError('Unsupported category.', { status: 400, code: 'INVALID_CATEGORY' })

  let nextAuthority = current.authority ?? null
  if (patch.authority !== undefined || patch.category !== undefined) {
    const candidateAuth = str((patch.authority !== undefined ? patch.authority : current.authority) || '', { max: 80 }).toLowerCase()
    if (nextCategory === 'marja') {
      if (!AUTHORITIES.includes(candidateAuth)) {
        throw new AppError('Marja material requires one explicit authority.', { status: 400, code: 'MARJA_AUTHORITY_REQUIRED' })
      }
      nextAuthority = candidateAuth
    } else {
      nextAuthority = null
    }
  }

  const nextLanguage = patch.language !== undefined
    ? (patch.language ? oneOf(patch.language, LANGUAGES, str(patch.language, { max: 40 })) : null)
    : (current.language ?? null)
  const nextSourceName = patch.source_name !== undefined
    ? (patch.source_name ? str(patch.source_name, { max: 300 }) : null)
    : (current.source_name ?? null)

  let nextRightsBasis = current.rights_basis
  if (patch.rights_basis !== undefined && patch.rights_basis !== '') {
    const validBasis = oneOf(patch.rights_basis, VALID_RIGHTS_BASES, null)
    if (!validBasis) throw new AppError('Invalid rights_basis value.', { status: 400, code: 'INVALID_RIGHTS_BASIS' })
    nextRightsBasis = validBasis
  }

  const update = {
    title: nextTitle,
    category: nextCategory,
    authority: nextAuthority,
    language: nextLanguage,
    source_name: nextSourceName,
    updated_at: FV.serverTimestamp(),
    ...(nextRightsBasis ? { rights_basis: nextRightsBasis } : {}),
    ...(patch.review_note !== undefined ? { review_note: clean(patch.review_note, 1000) } : {}),
    reviewed_by: actorUid,
  }
  await ref.update(update)

  if (current.document_id) {
    try {
      const docRef = db.collection('alipur_documents').doc(current.document_id)
      const docSnap = await docRef.get()
      if (docSnap.exists) {
        await docRef.update({
          title: nextTitle,
          category: nextCategory,
          authority: nextAuthority,
          language: nextLanguage,
          ...(nextSourceName ? { organization: nextSourceName } : {}),
          ...(nextRightsBasis ? { rights_basis: nextRightsBasis } : {}),
          updated_at: new Date().toISOString(),
        })
      }
    } catch {
      // Best-effort metadata sync
    }
  }

  invalidateKnowledgeCache()
  if (current.review_status === 'approved' && embeddingsConfigured()) {
    try { await embedSingle(id) } catch (error) { logger.warn('embed_on_edit_failed', { id, code: error.code }) }
  }
  return { id, title: nextTitle, category: nextCategory, authority: nextAuthority, language: nextLanguage, source_name: nextSourceName }
}

export async function bulkReview(ids, status, reviewerUid, note, rightsBasis) {
  const unique = [...new Set(ids)].slice(0, 50)
  const done = [], failed = []
  for (const id of unique) {
    try { await updateReviewStatus(id, status, reviewerUid, note, rightsBasis); done.push(id) } catch (error) { failed.push({ id, error: error.message, code: error.code }) }
  }
  return { updated: done.length, failed }
}

export async function listByStatus(
  status,
  {
    limit = 40,
    category = null,
    authority = null,
    language = null,
    source_id = null,
    extraction_status = null,
    quality_status = null,
    date_from = null,
    date_to = null,
  } = {},
) {
  const db = await requireDb()
  let query = db.collection(COLLECTION).where('review_status', '==', status)
  if (category) query = query.where('category', '==', category)
  if (authority) query = query.where('authority', '==', authority)
  const fetchCap = Math.min(250, Math.max(limit * 2, 120))
  const snap = await query.limit(fetchCap).get()

  let docsById = new Map()
  try {
    const docSnap = await db.collection('alipur_documents').limit(250).get()
    docsById = new Map(docSnap.docs.map((d) => [d.id, d.data()]))
  } catch {
    docsById = new Map()
  }

  const fromMs = date_from ? Date.parse(date_from) : NaN
  const toMs = date_to ? Date.parse(date_to) : NaN

  return snap.docs
    .map((doc) => {
      const { embedding, ...rest } = doc.data()
      const parentDoc = rest.document_id ? docsById.get(rest.document_id) : null
      const qReport = evaluateChunkQuality({ id: doc.id, ...rest })
      return {
        id: doc.id,
        has_embedding: Array.isArray(embedding),
        ...rest,
        extraction_status: parentDoc?.extraction_status || 'extracted',
        quality_status: rest.quality_status || qReport.quality_status,
        quality_issues: Array.isArray(rest.quality_issues) && rest.quality_issues.length ? rest.quality_issues : qReport.issues,
      }
    })
    .filter((item) => {
      if (language && item.language !== language) return false
      if (source_id && item.source_id !== source_id) return false
      if (extraction_status && item.extraction_status !== extraction_status) return false
      if (quality_status && item.quality_status !== quality_status) return false
      const itemMs = Date.parse(item.published_at || item.ingested_at || '')
      if (Number.isFinite(fromMs) && (!Number.isFinite(itemMs) || itemMs < fromMs)) return false
      if (Number.isFinite(toMs) && (!Number.isFinite(itemMs) || itemMs > toMs + 86_400_000)) return false
      return true
    })
    .slice(0, Math.min(150, Math.max(1, limit)))
}
export const listPendingReview = (limit = 30) => listByStatus('pending', { limit })

export async function markQualityReviewed({ targetType = 'chunk', id, qualityStatus = 'Good', issues = [], actorUid = 'admin', note = '' }) {
  const db = await requireDb()
  const nowIso = new Date().toISOString()
  const status = oneOf(qualityStatus, QUALITY_STATUSES, 'Good')
  const cleanIssues = Array.isArray(issues)
    ? issues.slice(0, 20).map((i) => (typeof i === 'string' ? i.slice(0, 80) : str(i?.code || '', { max: 80 }))).filter(Boolean)
    : []

  if (targetType === 'document') {
    if (!SAFE_ID.test(id)) throw new AppError('Invalid document_id.', { status: 400, code: 'INVALID_DOCUMENT_ID' })
    const ref = db.collection('alipur_documents').doc(id)
    const snap = await ref.get()
    if (!snap.exists) throw new AppError('Document not found.', { status: 404, code: 'DOCUMENT_NOT_FOUND' })
    const patch = {
      quality_status: status,
      quality_issues: cleanIssues,
      quality_reviewed_by: actorUid,
      quality_reviewed_at: nowIso,
      updated_at: nowIso,
    }
    await ref.update(patch)
    return { target_type: 'document', id, ...patch }
  }

  if (!DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
  const FV = await fieldValue()
  const ref = db.collection(COLLECTION).doc(id)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Knowledge record not found.', { status: 404, code: 'KNOWLEDGE_NOT_FOUND' })
  const patch = {
    quality_status: status,
    quality_issues: cleanIssues,
    quality_reviewed_by: actorUid,
    quality_reviewed_at: nowIso,
    ...(note ? { review_note: clean(note, 1000) } : {}),
  }
  await ref.update({ ...patch, updated_at: FV.serverTimestamp() })
  return { target_type: 'chunk', id, ...patch }
}

export async function saveChunkTranslation({ id, translationEntry }) {
  if (!DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
  const db = await requireDb()
  const FV = await fieldValue()
  const ref = db.collection(COLLECTION).doc(id)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Knowledge record not found.', { status: 404, code: 'KNOWLEDGE_NOT_FOUND' })
  const data = snap.data()
  const originalLanguage = data.original_language || data.language || null
  const translations = {
    ...(data.translations && typeof data.translations === 'object' ? data.translations : {}),
    [translationEntry.language]: translationEntry,
  }
  await ref.update({
    original_language: originalLanguage,
    translations,
    updated_at: FV.serverTimestamp(),
  })
  return { id, original_language: originalLanguage, translations }
}

export async function updateChunkTranslationReview({ id, targetLanguage, status, reviewerUid, note = '', editedText = null }) {
  if (!DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
  const db = await requireDb()
  const FV = await fieldValue()
  const ref = db.collection(COLLECTION).doc(id)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Knowledge record not found.', { status: 404, code: 'KNOWLEDGE_NOT_FOUND' })
  const data = snap.data()
  const translations = applyTranslationReview(data.translations || {}, {
    targetLanguage,
    status,
    reviewerUid,
    note,
    editedText,
  })
  await ref.update({
    translations,
    updated_at: FV.serverTimestamp(),
  })
  return { id, original_language: data.original_language || data.language || null, translations }
}

export async function loadLibrarySnapshot() {
  const db = await requireDb()
  const [srcSnap, docSnap, chunkSnap, jobSnap] = await Promise.all([
    db.collection('alipur_sources').limit(250).get(),
    db.collection('alipur_documents').limit(400).get(),
    db.collection(COLLECTION).limit(600).get(),
    db.collection('alipur_ingestion_jobs').limit(150).get(),
  ])
  return {
    sources: srcSnap.docs.map((d) => ({ source_id: d.id, ...d.data() })),
    documents: docSnap.docs.map((d) => ({ document_id: d.id, ...d.data() })),
    chunks: chunkSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    jobs: jobSnap.docs.map((d) => ({ job_id: d.id, ...d.data() })),
  }
}

export async function knowledgeStats() {
  const db = await requireDb()
  const count = async (status) => (await db.collection(COLLECTION).where('review_status', '==', status).count().get()).data().count
  const [pending, approved, rejected, archived] = await Promise.all([count('pending'), count('approved'), count('rejected'), count('archived')])
  const chunks = await loadApproved({ force: true })
  const info = embeddingInfo()
  const byCategory = {}
  for (const c of chunks) byCategory[c.category || 'general'] = (byCategory[c.category || 'general'] || 0) + 1
  const withEmbedding = chunks.filter((c) => Array.isArray(c.embedding) && c.embedding_model === info.model && c.embedding_dims === info.dimensions).length
  return {
    counts: { pending, approved, rejected, archived }, approved_by_category: byCategory,
    sources_approved: new Set(chunks.map((c) => c.source_hash || c.source_url)).size,
    embeddings: { configured: embeddingsConfigured(), model: info.model, dimensions: info.dimensions, approved_with_current_embedding: withEmbedding, approved_missing_embedding: chunks.length - withEmbedding },
    cache_age_ms: cacheAgeMs(),
  }
}

/** Embed approved chunks that lack a current-model vector. Never touches pending/rejected content. */
export async function reindexApproved({ force = false } = {}) {
  if (!embeddingsConfigured()) throw new AppError('Embeddings are not configured. Add GEMINI_API_KEY to the server secrets.', { status: 503, code: 'EMBEDDINGS_NOT_CONFIGURED' })
  const db = await requireDb()
  const chunks = await loadApproved({ force: true })
  const info = embeddingInfo()
  const todo = chunks.filter((c) => force || !Array.isArray(c.embedding) || c.embedding_model !== info.model || c.embedding_dims !== info.dimensions)
  let embedded = 0
  const failed = []
  for (let i = 0; i < todo.length; i += 32) {
    const slice = todo.slice(i, i + 32)
    try {
      const vectors = await embedTexts(slice.map(chunkEmbeddingText), 'RETRIEVAL_DOCUMENT')
      const batch = db.batch()
      slice.forEach((chunk, j) => batch.update(db.collection(COLLECTION).doc(chunk.id), { embedding: vectors[j], embedding_model: info.model, embedding_dims: vectors[j].length }))
      await batch.commit()
      embedded += slice.length
    } catch (error) {
      for (const chunk of slice) failed.push({ id: chunk.id, code: error.code || 'EMBEDDING_FAILED' })
    }
  }
  invalidateKnowledgeCache()
  perfStats.last_indexed_at = new Date().toISOString()
  perfStats.admin_estimated_writes += embedded
  return { approved_total: chunks.length, considered: todo.length, embedded, skipped_current: chunks.length - todo.length, failed: failed.slice(0, 20), failed_count: failed.length, model: info.model, dimensions: info.dimensions }
}

const PUBLIC_SOURCE_FIELDS = ['title', 'source_name', 'source_url', 'category', 'authority', 'language', 'source_hash', 'review_status']

async function loadLightweightPublicChunks() {
  if (cache.chunks && Date.now() - cache.at < ttl()) return cache.chunks
  try {
    const db = await requireDb()
    const col = db.collection(COLLECTION).where('review_status', '==', 'approved')
    const snap = typeof col.select === 'function'
      ? await col.select(...PUBLIC_SOURCE_FIELDS).limit(MAX_APPROVED_LOADED).get()
      : await col.limit(MAX_APPROVED_LOADED).get()
    perfStats.admin_estimated_reads += Math.max(1, snap.docs.length)
    return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((c) => c.review_status === 'approved')
  } catch (error) {
    if (!isAdminDbUnavailable(error) || !isRestFirestoreAvailable()) throw error
    return restLoadApproved({ collection: COLLECTION, limit: MAX_APPROVED_LOADED, selectFields: PUBLIC_SOURCE_FIELDS })
  }
}

/** Public, content-free list of approved sources (for the Sources page). */
export async function publicSourceList() {
  if (publicSourcesCache.summary && Date.now() - publicSourcesCache.at < ttl()) {
    return publicSourcesCache.summary
  }
  if (publicSourcesInFlight) return publicSourcesInFlight
  publicSourcesInFlight = (async () => {
    const chunks = await loadLightweightPublicChunks()
    const groups = new Map()
    for (const c of chunks) {
      const key = c.source_hash || c.source_url
      const g = groups.get(key) || { title: c.title, publisher: c.source_name || null, url: c.source_url || null, category: c.category || 'general', authority: c.authority || null, language: c.language || null, chunks: 0 }
      g.chunks += 1
      groups.set(key, g)
    }
    const sources = [...groups.values()].sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title))
    const byCategory = {}
    for (const s of sources) byCategory[s.category] = (byCategory[s.category] || 0) + 1
    const summary = { total: sources.length, by_category: byCategory, sources: sources.slice(0, 300) }
    publicSourcesCache = { at: Date.now(), summary }
    return summary
  })().finally(() => {
    publicSourcesInFlight = null
  })
  return publicSourcesInFlight
}
