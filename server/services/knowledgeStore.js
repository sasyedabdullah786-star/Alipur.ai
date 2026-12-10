import { createHash } from 'node:crypto'
import { getKnowledgeDb, fieldValue } from './firebaseAdmin.js'
import { AppError } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { DOC_ID } from '../lib/validate.js'
import { rankChunks } from './retrieval.js'
import { chunkEmbeddingText, embedQuery, embedTexts, embeddingInfo, embeddingsConfigured } from './embeddings.js'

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

/* ───────────── approved-set cache + retrieval ───────────── */

let cache = { at: 0, chunks: null }
const ttl = () => Number(process.env.KNOWLEDGE_CACHE_TTL_MS ?? 60_000)
export const invalidateKnowledgeCache = () => { cache = { at: 0, chunks: null } }
export const cacheAgeMs = () => (cache.chunks ? Date.now() - cache.at : null)

/** Approved chunks only (the Firestore query filters, and we re-check in code as defence in depth). */
export async function loadApproved({ force = false } = {}) {
  if (!force && cache.chunks && Date.now() - cache.at < ttl()) return cache.chunks
  const db = await requireDb()
  const snap = await db.collection(COLLECTION).where('review_status', '==', 'approved').limit(MAX_APPROVED_LOADED).get()
  const chunks = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((chunk) => chunk.review_status === 'approved')
  cache = { at: Date.now(), chunks }
  return chunks
}

/** Last line of defence: re-read the chosen records so a chunk un-approved elsewhere never leaks from a stale cache. */
async function stillApproved(ids) {
  if (!ids.length) return new Set()
  const db = await requireDb()
  const docs = await db.getAll(...ids.map((id) => db.collection(COLLECTION).doc(id)))
  return new Set(docs.filter((d) => d.exists && d.data()?.review_status === 'approved').map((d) => d.id))
}

const toSource = ({ chunk, scores }) => ({
  id: chunk.id, score: Number(scores.fused.toFixed(5)), scores, title: chunk.title, excerpt: chunk.content, source_url: chunk.source_url,
  source_name: chunk.source_name, author: chunk.author, published_at: chunk.published_at, language: chunk.language, category: chunk.category,
  authority: chunk.authority, upstream_verification: chunk.upstream_verification, review_status: 'approved',
})

export async function retrieveApproved(query, options = {}) {
  const chunks = await loadApproved()
  let queryEmbedding = null
  if (embeddingsConfigured() && chunks.some((c) => Array.isArray(c.embedding))) {
    try { queryEmbedding = await embedQuery(query.slice(0, 1000)) } catch (error) { logger.warn('query_embedding_failed', { code: error.code }) }
  }
  const ranked = rankChunks({
    query, queryEmbedding, chunks, authority: options.authority || null, category: options.category || null, limit: options.limit || 5,
    semanticMin: Number(process.env.RETRIEVAL_SEMANTIC_MIN) || 0.55,
  })
  const keep = await stillApproved(ranked.results.map((r) => r.chunk.id))
  const results = ranked.results.filter((r) => keep.has(r.chunk.id))
  const sources = results.map(toSource)
  Object.defineProperty(sources, 'method', { value: ranked.method, enumerable: false })
  return sources
}

/** Admin diagnostics: the full ranking with component scores and what was filtered out and why. */
export async function diagnose(query, options = {}) {
  const chunks = await loadApproved({ force: true })
  let queryEmbedding = null
  let embeddingError = null
  if (embeddingsConfigured() && chunks.some((c) => Array.isArray(c.embedding))) {
    try { queryEmbedding = await embedQuery(query.slice(0, 1000)) } catch (error) { embeddingError = error.code || 'EMBEDDING_FAILED' }
  }
  const ranked = rankChunks({ query, queryEmbedding, chunks, authority: options.authority || null, category: options.category || null, limit: 8, semanticMin: Number(process.env.RETRIEVAL_SEMANTIC_MIN) || 0.55 })
  return {
    method: ranked.method,
    approved_loaded: chunks.length,
    considered: ranked.considered,
    excluded: ranked.excluded,
    matched: ranked.matched,
    embedding: { configured: embeddingsConfigured(), query_embedded: Boolean(queryEmbedding), error: embeddingError, chunks_with_embedding: chunks.filter((c) => Array.isArray(c.embedding)).length },
    results: ranked.results.map(({ chunk, scores }) => ({ id: chunk.id, title: chunk.title, category: chunk.category, authority: chunk.authority, source_url: chunk.source_url, excerpt: String(chunk.content).slice(0, 280), scores })),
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
  if (!['approved', 'rejected', 'pending'].includes(status)) throw new AppError('Status must be approved, rejected, or pending.', { status: 400, code: 'INVALID_STATUS' })
  if (status === 'approved' && !RIGHTS_BASES.includes(rightsBasis)) {
    throw new AppError('Approval requires a reviewer-declared rights basis: public_domain, license_allows_rag, written_permission, or user_owned_content.', { status: 400, code: 'RIGHTS_BASIS_REQUIRED' })
  }
  const ref = db.collection(COLLECTION).doc(id)
  const doc = await ref.get()
  if (!doc.exists) throw new AppError('Knowledge record not found.', { status: 404, code: 'KNOWLEDGE_NOT_FOUND' })
  const data = doc.data()
  if (status === 'approved' && !data.source_url) throw new AppError('This record has no source URL and cannot be approved for citation-backed retrieval.', { status: 400, code: 'SOURCE_URL_REQUIRED' })
  if (status === 'approved' && data.category === 'marja' && !data.authority) throw new AppError('Marja material must have a specific authority before approval.', { status: 400, code: 'MARJA_AUTHORITY_REQUIRED' })
  const update = { review_status: status, review_note: clean(note, 1000), reviewed_by: reviewerUid, reviewed_at: FV.serverTimestamp(), updated_at: FV.serverTimestamp() }
  if (status === 'approved') Object.assign(update, { rights_status: 'reviewer_declared_basis', rights_basis: rightsBasis, rights_reviewed_by: reviewerUid, rights_reviewed_at: FV.serverTimestamp() })
  else Object.assign(update, { embedding: FV.delete(), embedding_model: FV.delete(), embedding_dims: FV.delete() }) // unapproved content carries no search vector
  await ref.update(update)
  invalidateKnowledgeCache()
  let embedded = false
  if (status === 'approved' && embeddingsConfigured()) {
    try { embedded = await embedSingle(id) } catch (error) { logger.warn('embed_on_approve_failed', { id, code: error.code }) }
  }
  return { id, review_status: status, embedded }
}

export async function bulkReview(ids, status, reviewerUid, note, rightsBasis) {
  const unique = [...new Set(ids)].slice(0, 50)
  const done = [], failed = []
  for (const id of unique) {
    try { await updateReviewStatus(id, status, reviewerUid, note, rightsBasis); done.push(id) } catch (error) { failed.push({ id, error: error.message, code: error.code }) }
  }
  return { updated: done.length, failed }
}

export async function listByStatus(status, { limit = 40, category = null, authority = null } = {}) {
  const db = await requireDb()
  let query = db.collection(COLLECTION).where('review_status', '==', status)
  if (category) query = query.where('category', '==', category)
  if (authority) query = query.where('authority', '==', authority)
  const snap = await query.limit(Math.min(150, Math.max(1, limit))).get()
  return snap.docs.map((doc) => { const { embedding, ...rest } = doc.data(); return { id: doc.id, has_embedding: Array.isArray(embedding), ...rest } })
}
export const listPendingReview = (limit = 30) => listByStatus('pending', { limit })

export async function knowledgeStats() {
  const db = await requireDb()
  const count = async (status) => (await db.collection(COLLECTION).where('review_status', '==', status).count().get()).data().count
  const [pending, approved, rejected] = await Promise.all([count('pending'), count('approved'), count('rejected')])
  const chunks = await loadApproved({ force: true })
  const info = embeddingInfo()
  const byCategory = {}
  for (const c of chunks) byCategory[c.category || 'general'] = (byCategory[c.category || 'general'] || 0) + 1
  const withEmbedding = chunks.filter((c) => Array.isArray(c.embedding) && c.embedding_model === info.model && c.embedding_dims === info.dimensions).length
  return {
    counts: { pending, approved, rejected }, approved_by_category: byCategory,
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
  return { approved_total: chunks.length, considered: todo.length, embedded, skipped_current: chunks.length - todo.length, failed: failed.slice(0, 20), failed_count: failed.length, model: info.model, dimensions: info.dimensions }
}

/** Public, content-free list of approved sources (for the Sources page). */
export async function publicSourceList() {
  const chunks = await loadApproved()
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
  return { total: sources.length, by_category: byCategory, sources: sources.slice(0, 300) }
}
