import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type FieldValue,
} from 'firebase/firestore'
import { firebaseAuth, firebaseDb, handleFirestoreError, OperationType } from './firebase'
import type { PublicSources } from '../services/api'
import type {
  Diagnosis,
  DocumentRecord,
  IngestionJob,
  Review,
  SourceRecord,
  TranslationEntry,
} from '../services/adminApi'

const COLLECTION = 'alipur_knowledge_chunks'
const SOURCES_COLLECTION = 'alipur_sources'
const DOCUMENTS_COLLECTION = 'alipur_documents'
const JOBS_COLLECTION = 'alipur_ingestion_jobs'
const AUDIT_COLLECTION = 'alipur_audit_log'
const TELEMETRY_COLLECTION = 'alipur_retrieval_telemetry'
const FEEDBACK_COLLECTION = 'alipur_community_feedback'
const RIGHTS_BASES = ['public_domain', 'license_allows_rag', 'written_permission', 'user_owned_content']
const STOP_WORDS = new Set(
  'a an and are as at be by for from has have how i in is it of on or that the their this to was what when where which who why with about into can could do does explain tell me please'.split(' '),
)

const AUTHORITIES = ['sistani', 'shirazi', 'khamenei', 'makarem', 'wahid'] as const

export type PreparedChunk = {
  id: string
  document_id?: string
  source_id?: string
  source_type?: string
  section_heading?: string | null
  page_number?: number | null
  title: string
  content: string
  source_url: string | null
  source_name: string | null
  author: string | null
  published_at: string | null
  language: string | null
  category: string
  authority: string | null
  source_hash: string
  chunk_index: number
  chunk_count: number
  upstream_verification: string
  review_status: 'pending'
  rights_status: 'unverified'
  ingested_at: string
}

export type PreparedIngestionBundle = {
  source_id: string
  source_type: string
  job: IngestionJob
  source_update?: {
    source_id: string
    last_crawled_at: string
    updated_at: string
    last_error_at?: string | null
    last_error_code?: string | null
    last_error_message?: string | null
  } | null
  documents: DocumentRecord[]
  chunks: PreparedChunk[]
}

type StoredChunk = Review & { embedding?: number[]; embedding_model?: string; embedding_dims?: number }

let approvedCache: { at: number; items: StoredChunk[] } = { at: 0, items: [] }
let approvedInFlight: Promise<StoredChunk[]> | null = null
type ClientSnapshot = {
  sources: SourceRecord[]
  documents: DocumentRecord[]
  chunks: Array<StoredChunk & { has_embedding: boolean }>
  jobs: IngestionJob[]
}
let snapshotCache: { at: number; data: ClientSnapshot | null } = { at: 0, data: null }
let snapshotInFlight: Promise<ClientSnapshot> | null = null
const clientPerfStats = {
  approved_cache_hits: 0,
  approved_cache_misses: 0,
  snapshot_cache_hits: 0,
  snapshot_cache_misses: 0,
  snapshot_coalesced: 0,
  estimated_docs_read: 0,
  estimated_docs_written: 0,
}

export function invalidateClientKnowledgeCache() {
  approvedCache = { at: 0, items: [] }
  approvedInFlight = null
  snapshotCache = { at: 0, data: null }
  snapshotInFlight = null
}

export function getClientFirestoreStats() {
  return {
    ...clientPerfStats,
    approved_cached_count: approvedCache.items.length,
    approved_cache_age_ms: approvedCache.at ? Date.now() - approvedCache.at : null,
    snapshot_cache_age_ms: snapshotCache.at ? Date.now() - snapshotCache.at : null,
  }
}

function tokenize(text: string): string[] {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((term) => term.length > 1 && !STOP_WORDS.has(term))
}

export function detectClientAuthority(message: string, history: Array<{ role: string; text: string }> = []): string | null {
  const find = (text: string) => {
    const low = text.toLowerCase()
    const found = new Set<string>()
    if (/\bsistani\b/.test(low)) found.add('sistani')
    if (/\bmakarem\b/.test(low)) found.add('makarem')
    if (/\bshirazi\b/.test(low) && !/\bmakarem\s+shirazi\b/.test(low)) found.add('shirazi')
    if (/\bkhamenei\b/.test(low)) found.add('khamenei')
    if (/\bwahid\b|\bvahid\b/.test(low)) found.add('wahid')
    return [...found]
  }
  const direct = find(message)
  if (direct.length === 1) return direct[0]
  if (direct.length > 1) return null
  const prev = find(history.filter((h) => h.role === 'user').map((h) => h.text).join(' '))
  return prev.length === 1 ? prev[0] : null
}

function cosine(a: number[] | undefined, b: number[] | undefined): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom ? dot / denom : 0
}

export function rankClientChunks(params: {
  queryText: string
  queryEmbedding?: number[] | null
  chunks: StoredChunk[]
  authority?: string | null
  limitCount?: number
}) {
  const { queryText, queryEmbedding = null, chunks, authority = null, limitCount = 5 } = params
  const excluded = { not_approved: 0, authority: 0, category: 0 }
  const eligible: StoredChunk[] = []

  for (const chunk of chunks) {
    if (chunk.review_status !== 'approved') {
      excluded.not_approved += 1
      continue
    }
    if (authority) {
      if (chunk.authority !== authority) {
        excluded.authority += 1
        continue
      }
    } else if (chunk.authority || chunk.category === 'marja') {
      excluded.authority += 1
      continue
    }
    eligible.push(chunk)
  }

  const terms = [...new Set(tokenize(queryText))]
  const lexical = new Map<string, number>()
  if (terms.length && eligible.length) {
    const docs = eligible.map((chunk) => {
      const titleTokens = tokenize(chunk.title)
      const tokens = [...titleTokens, ...titleTokens, ...tokenize(chunk.content)]
      const tf = new Map<string, number>()
      for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1)
      return { id: chunk.id, length: tokens.length || 1, tf }
    })
    const avgLength = docs.reduce((sum, d) => sum + d.length, 0) / docs.length
    const n = docs.length
    const idf = new Map<string, number>()
    for (const term of terms) {
      let df = 0
      for (const d of docs) if (d.tf.has(term)) df += 1
      idf.set(term, Math.log(1 + (n - df + 0.5) / (df + 0.5)))
    }
    for (const d of docs) {
      let score = 0
      for (const term of terms) {
        const f = d.tf.get(term)
        if (!f) continue
        score += (idf.get(term) || 0) * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.length / avgLength))))
      }
      if (score > 0) lexical.set(d.id, score)
    }
  }

  const semantic = new Map<string, number>()
  if (Array.isArray(queryEmbedding) && queryEmbedding.length) {
    for (const chunk of eligible) {
      const s = cosine(queryEmbedding, chunk.embedding)
      if (s >= 0.55) semantic.set(chunk.id, s)
    }
  }

  const rankMap = (scores: Map<string, number>) =>
    new Map([...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id], index) => [id, index + 1]))
  const lexRank = rankMap(lexical)
  const semRank = rankMap(semantic)
  const useSemantic = semantic.size > 0
  const fused = new Map<string, number>()
  for (const id of new Set([...lexRank.keys(), ...semRank.keys()])) {
    const score =
      (lexRank.has(id) ? 1 / (60 + lexRank.get(id)!) : 0) +
      (semRank.has(id) ? 1 / (60 + semRank.get(id)!) : 0)
    fused.set(id, score)
  }

  const byId = new Map(eligible.map((c) => [c.id, c]))
  const ordered = [...fused.entries()].sort((a, b) => b[1] - a[1])
  const perSource = new Map<string, number>()
  const results: Array<{ chunk: StoredChunk; scores: { lexical: number | null; semantic: number | null; fused: number } }> = []

  for (const [id, score] of ordered) {
    const chunk = byId.get(id)
    if (!chunk) continue
    const key = chunk.source_hash || chunk.source_url || id
    const used = perSource.get(key) || 0
    if (used >= 2) continue
    perSource.set(key, used + 1)
    results.push({ chunk, scores: { lexical: lexical.get(id) ?? null, semantic: semantic.get(id) ?? null, fused: score } })
    if (results.length >= limitCount) break
  }

  return {
    method: useSemantic ? 'hybrid_v1' : 'lexical_v1',
    approved_loaded: chunks.length,
    considered: eligible.length,
    excluded,
    matched: { lexical: lexical.size, semantic: semantic.size },
    results,
  }
}

export async function loadClientApproved(force = false): Promise<StoredChunk[]> {
  if (!firebaseDb) return []
  if (!force && approvedCache.items.length && Date.now() - approvedCache.at < 60_000) {
    clientPerfStats.approved_cache_hits += 1
    return approvedCache.items
  }
  if (!force && approvedInFlight) return approvedInFlight
  const db = firebaseDb
  clientPerfStats.approved_cache_misses += 1
  approvedInFlight = (async () => {
    try {
      const q = query(collection(db, COLLECTION), where('review_status', '==', 'approved'), limit(500))
      const snap = await getDocs(q)
      clientPerfStats.estimated_docs_read += snap.size
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StoredChunk, 'id'>) }))
        .filter((c) => c.review_status === 'approved')
      approvedCache = { at: Date.now(), items }
      return items
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, COLLECTION)
    } finally {
      approvedInFlight = null
    }
  })()
  return approvedInFlight
}

export async function fetchClientPublicSources(): Promise<PublicSources> {
  if (!firebaseDb) return { available: false, total: 0, by_category: {}, sources: [] }
  const chunks = await loadClientApproved()
  const groups = new Map<
    string,
    { title: string; publisher: string | null; url: string | null; category: string; authority: string | null; language: string | null; chunks: number }
  >()
  for (const c of chunks) {
    const key = c.source_hash || c.source_url || c.id
    const g = groups.get(key) || {
      title: c.title,
      publisher: c.source_name || null,
      url: c.source_url || null,
      category: c.category || 'general',
      authority: c.authority || null,
      language: c.language || null,
      chunks: 0,
    }
    g.chunks += 1
    groups.set(key, g)
  }
  const sources = [...groups.values()].sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title))
  const byCategory: Record<string, number> = {}
  for (const s of sources) byCategory[s.category] = (byCategory[s.category] || 0) + 1
  return { available: true, total: sources.length, by_category: byCategory, sources: sources.slice(0, 300) }
}

export async function retrieveClientApprovedForChat(message: string, history: Array<{ role: 'user' | 'assistant'; text: string }>) {
  if (!firebaseDb) return { available: false, sources: [], method: null as string | null }
  const chunks = await loadClientApproved()
  const authority = detectClientAuthority(message, history)
  const trimmed = message.trim()
  const prevUser = [...history].reverse().find((t) => t.role === 'user')?.text || ''
  const queryText = trimmed.split(/\s+/).length <= 5 && prevUser ? `${prevUser} ${trimmed}` : trimmed
  const ranked = rankClientChunks({ queryText, chunks, authority, limitCount: 5 })
  return {
    available: true,
    method: ranked.method,
    sources: ranked.results.map(({ chunk }) => ({
      id: chunk.id,
      title: chunk.title,
      excerpt: chunk.content,
      source_url: chunk.source_url,
      source_name: chunk.source_name,
      category: chunk.category,
      authority: chunk.authority,
      language: chunk.language,
      page_number: chunk.page_number ?? null,
      section_heading: chunk.section_heading ?? null,
    })),
  }
}

export async function clientKnowledgeStats(embeddingInfo: { configured: boolean; model: string; dimensions: number }) {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    const col = collection(firebaseDb, COLLECTION)
    const [pendingSnap, approvedSnap, rejectedSnap, archivedSnap, approved] = await Promise.all([
      getCountFromServer(query(col, where('review_status', '==', 'pending'))),
      getCountFromServer(query(col, where('review_status', '==', 'approved'))),
      getCountFromServer(query(col, where('review_status', '==', 'rejected'))),
      getCountFromServer(query(col, where('review_status', '==', 'archived'))),
      loadClientApproved(true),
    ])
    const byCategory: Record<string, number> = {}
    for (const c of approved) byCategory[c.category || 'general'] = (byCategory[c.category || 'general'] || 0) + 1
    const withEmbedding = approved.filter(
      (c) => Array.isArray(c.embedding) && c.embedding_model === embeddingInfo.model && c.embedding_dims === embeddingInfo.dimensions,
    ).length
    return {
      counts: {
        pending: pendingSnap.data().count,
        approved: approvedSnap.data().count,
        rejected: rejectedSnap.data().count,
        archived: archivedSnap.data().count,
      },
      approved_by_category: byCategory,
      sources_approved: new Set(approved.map((c) => c.source_hash || c.source_url || c.id)).size,
      embeddings: {
        configured: embeddingInfo.configured,
        model: embeddingInfo.model,
        dimensions: embeddingInfo.dimensions,
        approved_with_current_embedding: withEmbedding,
        approved_missing_embedding: approved.length - withEmbedding,
      },
      cache_age_ms: Date.now() - approvedCache.at,
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COLLECTION)
  }
}

function clientEvaluateChunkQualityInline(chunk: StoredChunk, duplicateCount = 1) {
  const issues: Array<{ code: string; severity: string; reason: string }> = []
  const content = String(chunk.content || '').trim()
  if (!content) issues.push({ code: 'EMPTY_CHUNK', severity: 'Failed', reason: 'Chunk content is empty.' })
  else if (content.length < 40) issues.push({ code: 'NEARLY_EMPTY_CHUNK', severity: 'Warning', reason: `Chunk content is very short (${content.length} chars).` })
  if (!chunk.source_url || !/^https:\/\/.+\..+/i.test(chunk.source_url)) {
    issues.push({ code: 'MISSING_OR_BROKEN_SOURCE_URL', severity: 'Failed', reason: 'Chunk has no valid HTTPS source reference URL.' })
  }
  const title = String(chunk.title || '').trim()
  if (!title || /^untitled/i.test(title)) {
    issues.push({ code: 'MISSING_TITLE', severity: 'Warning', reason: 'Chunk title is missing or defaults to "Untitled".' })
  }
  if (!chunk.language) {
    issues.push({ code: 'MISSING_LANGUAGE', severity: 'Needs Review', reason: 'Chunk language metadata is unset.' })
  }
  if (!chunk.source_name && !chunk.author) {
    issues.push({ code: 'MISSING_ATTRIBUTION', severity: 'Needs Review', reason: 'Publisher/source_name and author are missing.' })
  }
  if (duplicateCount > 1) {
    issues.push({ code: 'DUPLICATE_CHUNK', severity: 'Warning', reason: `Duplicates ${duplicateCount - 1} other chunk(s).` })
  }
  if (chunk.category === 'marja' && (!chunk.authority || !AUTHORITIES.includes(chunk.authority as (typeof AUTHORITIES)[number]))) {
    issues.push({ code: 'INVALID_MARJA_AUTHORITY', severity: 'Failed', reason: 'Marja chunk must specify one valid authority.' })
  }
  const quality_status: 'Good' | 'Needs Review' | 'Warning' | 'Failed' = !issues.length
    ? 'Good'
    : issues.some((i) => i.severity === 'Failed')
      ? 'Failed'
      : issues.some((i) => i.severity === 'Warning')
        ? 'Warning'
        : 'Needs Review'
  return { quality_status, issues }
}

export async function clientListByStatus(
  status: string,
  params: {
    category?: string
    authority?: string
    language?: string
    source_id?: string
    extraction_status?: string
    quality_status?: string
    date_from?: string
    date_to?: string
  } = {},
): Promise<Review[]> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    const constraints = [where('review_status', '==', status)]
    if (params.category) constraints.push(where('category', '==', params.category))
    if (params.authority && AUTHORITIES.includes(params.authority as (typeof AUTHORITIES)[number])) {
      constraints.push(where('authority', '==', params.authority))
    }
    const q = query(collection(firebaseDb, COLLECTION), ...constraints, limit(140))
    const [snap, docSnap] = await Promise.all([
      getDocs(q),
      getDocs(query(collection(firebaseDb, DOCUMENTS_COLLECTION), limit(150))).catch(() => null),
    ])
    const docsById = new Map<string, DocumentRecord>()
    if (docSnap) {
      docSnap.docs.forEach((d) => docsById.set(d.id, { document_id: d.id, ...(d.data() as Omit<DocumentRecord, 'document_id'>) }))
    }

    const fromMs = params.date_from ? Date.parse(params.date_from) : NaN
    const toMs = params.date_to ? Date.parse(params.date_to) : NaN

    return snap.docs
      .map((d) => {
        const data = d.data() as Omit<StoredChunk, 'id'>
        const item: Review = {
          ...data,
          id: d.id,
          has_embedding: Array.isArray(data.embedding),
        }
        const parentDoc = item.document_id ? docsById.get(item.document_id) : undefined
        const inlineQ = clientEvaluateChunkQualityInline(item as StoredChunk)
        return {
          ...item,
          extraction_status: parentDoc?.extraction_status || 'extracted',
          quality_status: item.quality_status || inlineQ.quality_status,
          quality_issues: Array.isArray(item.quality_issues) && item.quality_issues.length ? item.quality_issues : inlineQ.issues,
        }
      })
      .filter((item) => {
        if (params.language && item.language !== params.language) return false
        if (params.source_id && item.source_id !== params.source_id) return false
        if (params.extraction_status && item.extraction_status !== params.extraction_status) return false
        if (params.quality_status && item.quality_status !== params.quality_status) return false
        const itemMs = Date.parse(item.published_at || item.ingested_at || '')
        if (Number.isFinite(fromMs) && (!Number.isFinite(itemMs) || itemMs < fromMs)) return false
        if (Number.isFinite(toMs) && (!Number.isFinite(itemMs) || itemMs > toMs + 86_400_000)) return false
        return true
      })
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COLLECTION)
  }
}

export async function clientWriteAudit(action: string, target: string | null = null, detail: Record<string, unknown> = {}) {
  if (!firebaseDb || !firebaseAuth?.currentUser) return
  try {
    await addDoc(collection(firebaseDb, AUDIT_COLLECTION), {
      actor: firebaseAuth.currentUser.uid,
      action: action.slice(0, 100),
      target: target ? target.slice(0, 300) : null,
      detail,
      at: new Date().toISOString(),
      ts: serverTimestamp(),
    })
  } catch {
    // Best-effort audit logging
  }
}

export async function clientBulkReview(
  ids: string[],
  status: string,
  rightsBasis?: string,
  note?: string,
): Promise<{ updated: number; failed: Array<{ id: string; error: string }> }> {
  if (!firebaseDb || !firebaseAuth?.currentUser) throw new Error('Sign in as an admin first.')
  if (!['approved', 'rejected', 'pending', 'archived'].includes(status)) {
    throw new Error('Status must be approved, rejected, pending, or archived.')
  }
  if (status === 'approved' && (!rightsBasis || !RIGHTS_BASES.includes(rightsBasis))) {
    throw new Error('Choose a valid rights basis before approving.')
  }
  const uid = firebaseAuth.currentUser.uid
  const unique = [...new Set(ids)].slice(0, 50)
  let updated = 0
  const failed: Array<{ id: string; error: string }> = []
  const nowIso = new Date().toISOString()

  for (const id of unique) {
    try {
      const ref = doc(firebaseDb, COLLECTION, id)
      const snap = await getDoc(ref)
      if (!snap.exists()) {
        failed.push({ id, error: 'Record not found.' })
        continue
      }
      const data = snap.data() as StoredChunk
      if (status === 'approved' && !data.source_url) {
        failed.push({ id, error: 'This record has no source URL and cannot be approved.' })
        continue
      }
      if (status === 'approved' && data.category === 'marja' && !data.authority) {
        failed.push({ id, error: 'Marja material must have a specific authority before approval.' })
        continue
      }
      const patch: Record<string, FieldValue | string> = {
        review_status: status,
        review_note: (note || '').slice(0, 1000),
        reviewed_by: uid,
        reviewed_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      }
      if (status === 'approved' && rightsBasis) {
        patch.rights_status = 'reviewer_declared_basis'
        patch.rights_basis = rightsBasis
        patch.rights_reviewed_by = uid
        patch.rights_reviewed_at = serverTimestamp()
      } else {
        patch.embedding = deleteField()
        patch.embedding_model = deleteField()
        patch.embedding_dims = deleteField()
        if (status === 'archived') patch.archived_at = nowIso
      }
      await updateDoc(ref, patch)

      if (data.document_id) {
        try {
          const docRef = doc(firebaseDb, DOCUMENTS_COLLECTION, data.document_id)
          const docSnap = await getDoc(docRef)
          if (docSnap.exists()) {
            await updateDoc(docRef, {
              review_status: status,
              updated_at: nowIso,
              ...(status === 'approved' && rightsBasis ? { rights_basis: rightsBasis } : {}),
              ...(status === 'archived' ? { extraction_status: 'archived', archived_at: nowIso } : {}),
            })
          }
        } catch {
          // Best-effort sync
        }
      }

      updated += 1
    } catch (error) {
      failed.push({ id, error: error instanceof Error ? error.message : 'Update failed.' })
    }
  }

  invalidateClientKnowledgeCache()
  await clientWriteAudit(`bulk_${status}`, `${unique.length} records`, { updated, failed: failed.length })
  return { updated, failed }
}

export async function clientUpdateReviewMetadata(
  id: string,
  metadata: { title?: string; category?: string; authority?: string | null; language?: string | null; source_name?: string | null; rights_basis?: string; review_note?: string },
) {
  if (!firebaseDb || !firebaseAuth?.currentUser) throw new Error('Sign in as an admin first.')
  const ref = doc(firebaseDb, COLLECTION, id)
  const snap = await getDoc(ref)
  if (!snap.exists()) throw new Error('Knowledge record not found.')
  const current = snap.data() as StoredChunk

  const nextCategory = metadata.category ?? current.category
  const nextAuthority = nextCategory === 'marja' ? (metadata.authority ?? current.authority ?? null) : null
  if (nextCategory === 'marja' && !nextAuthority) {
    throw new Error('Marja material requires one explicit authority.')
  }

  const patch: Record<string, FieldValue | string | null> = {
    title: (metadata.title ?? current.title).trim().slice(0, 500),
    category: nextCategory,
    authority: nextAuthority,
    language: metadata.language !== undefined ? (metadata.language || null) : (current.language ?? null),
    source_name: metadata.source_name !== undefined ? (metadata.source_name || null) : (current.source_name ?? null),
    reviewed_by: firebaseAuth.currentUser.uid,
    updated_at: serverTimestamp(),
  }
  if (metadata.rights_basis) patch.rights_basis = metadata.rights_basis
  if (metadata.review_note !== undefined) patch.review_note = metadata.review_note.slice(0, 1000)

  await updateDoc(ref, patch)

  if (current.document_id) {
    try {
      const docRef = doc(firebaseDb, DOCUMENTS_COLLECTION, current.document_id)
      const docSnap = await getDoc(docRef)
      if (docSnap.exists()) {
        await updateDoc(docRef, {
          title: patch.title as string,
          category: nextCategory,
          authority: nextAuthority,
          language: patch.language as string | null,
          ...(patch.source_name ? { organization: patch.source_name as string } : {}),
          updated_at: new Date().toISOString(),
        })
      }
    } catch {
      // Best-effort sync
    }
  }

  invalidateClientKnowledgeCache()
  await clientWriteAudit('review_metadata_edit', id)
  return { id, ...patch }
}

export async function clientPersistPreparedIngestion(bundle: PreparedIngestionBundle) {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  let docsCreated = 0
  let existingDuplicates = 0
  let chunksWritten = 0
  let chunksSkipped = 0
  const unchangedDocIds = new Set<string>()

  try {
    for (const d of bundle.documents || []) {
      const ref = doc(firebaseDb, DOCUMENTS_COLLECTION, d.document_id)
      const snap = await getDoc(ref)
      if (snap.exists() && snap.data()?.content_hash === d.content_hash) {
        unchangedDocIds.add(d.document_id)
        existingDuplicates += 1
        continue
      }
      const prev = snap.exists() ? snap.data() : null
      await setDoc(ref, {
        ...d,
        ...(prev ? { review_status: prev.review_status || 'pending', created_at: prev.created_at || d.created_at } : {}),
      })
      docsCreated += 1
    }

    const toWrite: PreparedChunk[] = []
    for (const chunk of bundle.chunks || []) {
      if (chunk.document_id && unchangedDocIds.has(chunk.document_id)) {
        chunksSkipped += 1
        continue
      }
      const snap = await getDoc(doc(firebaseDb, COLLECTION, chunk.id))
      if (snap.exists()) {
        chunksSkipped += 1
      } else {
        toWrite.push(chunk)
      }
    }

    for (let i = 0; i < toWrite.length; i += 200) {
      const batch = writeBatch(firebaseDb)
      const slice = toWrite.slice(i, i + 200)
      for (const item of slice) {
        const { id, ...rest } = item
        batch.set(doc(firebaseDb, COLLECTION, id), { ...rest, updated_at: serverTimestamp() })
      }
      await batch.commit()
      chunksWritten += slice.length
    }

    const jobInBatchDupes = bundle.job?.duplicate_documents ?? 0
    const jobShortSkipped = Math.max(0, (bundle.job?.documents_skipped ?? 0) - jobInBatchDupes)
    const totalDuplicateDocs = jobInBatchDupes + existingDuplicates
    const totalDocsSkipped = totalDuplicateDocs + jobShortSkipped

    if (bundle.job?.job_id) {
      const actorUid = firebaseAuth?.currentUser?.uid || bundle.job.actor_uid
      await setDoc(doc(firebaseDb, JOBS_COLLECTION, bundle.job.job_id), {
        ...bundle.job,
        actor_uid: actorUid,
        documents_created: docsCreated,
        documents_skipped: totalDocsSkipped,
        duplicate_documents: totalDuplicateDocs,
        chunks_created: chunksWritten,
        chunks_skipped: chunksSkipped,
      })
      bundle.job.documents_created = docsCreated
      bundle.job.documents_skipped = totalDocsSkipped
      bundle.job.duplicate_documents = totalDuplicateDocs
      bundle.job.chunks_created = chunksWritten
      bundle.job.chunks_skipped = chunksSkipped
    }

    if (bundle.source_update?.source_id) {
      const srcRef = doc(firebaseDb, SOURCES_COLLECTION, bundle.source_update.source_id)
      const srcSnap = await getDoc(srcRef)
      if (srcSnap.exists()) {
        await updateDoc(srcRef, {
          last_crawled_at: bundle.source_update.last_crawled_at,
          updated_at: bundle.source_update.updated_at,
          ...(bundle.source_update.last_error_at !== undefined ? { last_error_at: bundle.source_update.last_error_at } : {}),
          ...(bundle.source_update.last_error_code !== undefined ? { last_error_code: bundle.source_update.last_error_code } : {}),
          ...(bundle.source_update.last_error_message !== undefined ? { last_error_message: bundle.source_update.last_error_message } : {}),
        })
      }
    }

    invalidateClientKnowledgeCache()
    await clientWriteAudit('ingest', bundle.source_type, {
      run_mode: bundle.job?.run_mode || 'full_ingest',
      urls_discovered: bundle.job?.urls_discovered ?? 0,
      urls_fetched: bundle.job?.urls_fetched ?? 0,
      documents_created: docsCreated,
      duplicate_documents: totalDuplicateDocs,
      chunks_written: chunksWritten,
      skipped: chunksSkipped,
    })
    return {
      received: bundle.documents?.length || bundle.chunks?.length || 0,
      urls_discovered: bundle.job?.urls_discovered ?? 0,
      urls_queued: bundle.job?.urls_queued ?? bundle.job?.urls_fetched ?? 0,
      urls_fetched: bundle.job?.urls_fetched ?? 0,
      pages_extracted: bundle.job?.pages_extracted ?? bundle.job?.urls_fetched ?? 0,
      documents_created: docsCreated,
      documents_skipped: totalDocsSkipped,
      duplicate_documents: totalDuplicateDocs,
      failed_urls: bundle.job?.failed_urls ?? (bundle.job?.errors?.length || 0),
      chunks_written: chunksWritten,
      chunks_skipped_existing: chunksSkipped,
      message: 'Imported content is pending human review and cannot be used in answers yet.',
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, COLLECTION)
  }
}

export async function clientListSources(includeArchived = false): Promise<SourceRecord[]> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    const snap = await getDocs(query(collection(firebaseDb, SOURCES_COLLECTION), limit(200)))
    return snap.docs
      .map((d) => ({ source_id: d.id, ...(d.data() as Omit<SourceRecord, 'source_id'>) }))
      .filter((s) => includeArchived || s.verification_status !== 'archived')
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, SOURCES_COLLECTION)
  }
}

export async function clientSaveSource(source: SourceRecord, action = 'source_save'): Promise<SourceRecord> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    await setDoc(doc(firebaseDb, SOURCES_COLLECTION, source.source_id), source)
    clientPerfStats.estimated_docs_written += 1
    invalidateClientKnowledgeCache()
    await clientWriteAudit(action, source.source_id, { domain: source.domain, category: source.category })
    return source
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, SOURCES_COLLECTION)
  }
}

export async function clientArchiveSource(sourceId: string): Promise<SourceRecord> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    const ref = doc(firebaseDb, SOURCES_COLLECTION, sourceId)
    const snap = await getDoc(ref)
    if (!snap.exists()) throw new Error('Source not found.')
    const now = new Date().toISOString()
    const updated: SourceRecord = {
      ...(snap.data() as SourceRecord),
      source_id: snap.id,
      enabled: false,
      verification_status: 'archived',
      trust_tier: 'archived',
      archived_at: now,
      updated_at: now,
    }
    await setDoc(ref, updated)
    clientPerfStats.estimated_docs_written += 1
    invalidateClientKnowledgeCache()
    await clientWriteAudit('source_archive', sourceId)
    return updated
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, SOURCES_COLLECTION)
  }
}

export async function clientDeleteSource(sourceId: string, force = false): Promise<{ deleted: boolean; source_id: string }> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    if (!force) {
      const linked = await getDocs(query(collection(firebaseDb, DOCUMENTS_COLLECTION), where('source_id', '==', sourceId), limit(1)))
      if (!linked.empty) {
        throw new Error('This source already has extracted documents. Archive it to preserve provenance, or force delete.')
      }
    }
    await deleteDoc(doc(firebaseDb, SOURCES_COLLECTION, sourceId))
    clientPerfStats.estimated_docs_written += 1
    invalidateClientKnowledgeCache()
    await clientWriteAudit('source_delete', sourceId)
    return { deleted: true, source_id: sourceId }
  } catch (error) {
    if (error instanceof Error && error.message.includes('already has extracted documents')) throw error
    handleFirestoreError(error, OperationType.DELETE, SOURCES_COLLECTION)
  }
}

export async function clientListJobs(sourceId?: string): Promise<IngestionJob[]> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    const q = sourceId
      ? query(collection(firebaseDb, JOBS_COLLECTION), where('source_id', '==', sourceId), limit(50))
      : query(collection(firebaseDb, JOBS_COLLECTION), limit(60))
    const snap = await getDocs(q)
    return snap.docs
      .map((d) => ({ job_id: d.id, ...(d.data() as Omit<IngestionJob, 'job_id'>) }))
      .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, JOBS_COLLECTION)
  }
}

export async function clientListDocuments(sourceId?: string): Promise<DocumentRecord[]> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  try {
    const q = sourceId
      ? query(collection(firebaseDb, DOCUMENTS_COLLECTION), where('source_id', '==', sourceId), limit(80))
      : query(collection(firebaseDb, DOCUMENTS_COLLECTION), limit(80))
    const snap = await getDocs(q)
    return snap.docs
      .map((d) => ({ document_id: d.id, ...(d.data() as Omit<DocumentRecord, 'document_id'>) }))
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, DOCUMENTS_COLLECTION)
  }
}

export async function clientGetSourceHistory(sourceId: string) {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  const snap = await getDoc(doc(firebaseDb, SOURCES_COLLECTION, sourceId))
  if (!snap.exists()) throw new Error('Source not found.')
  const [jobs, documents] = await Promise.all([clientListJobs(sourceId), clientListDocuments(sourceId)])
  return {
    source: { source_id: snap.id, ...(snap.data() as Omit<SourceRecord, 'source_id'>) },
    jobs,
    documents,
  }
}

export async function clientDiagnose(
  queryText: string,
  authority?: string,
  embedQueryFn?: (text: string) => Promise<{ model: string; dimensions: number; vectors: number[][] } | null>,
): Promise<Diagnosis> {
  const chunks = await loadClientApproved(true)
  let queryEmbedding: number[] | null = null
  let embeddingError: string | null = null
  const hasAnyVectors = chunks.some((c) => Array.isArray(c.embedding))
  if (embedQueryFn && hasAnyVectors) {
    try {
      const res = await embedQueryFn(queryText.slice(0, 1000))
      queryEmbedding = res?.vectors?.[0] ?? null
    } catch (e) {
      embeddingError = e instanceof Error ? e.message : 'EMBEDDING_FAILED'
    }
  }
  const ranked = rankClientChunks({ queryText, queryEmbedding, chunks, authority: authority || null, limitCount: 8 })
  return {
    method: ranked.method,
    approved_loaded: ranked.approved_loaded,
    considered: ranked.considered,
    excluded: ranked.excluded,
    matched: ranked.matched.lexical + ranked.matched.semantic,
    embedding: {
      configured: Boolean(embedQueryFn),
      query_embedded: Boolean(queryEmbedding),
      error: embeddingError,
      chunks_with_embedding: chunks.filter((c) => Array.isArray(c.embedding)).length,
    },
    results: ranked.results.map(({ chunk, scores }) => ({
      id: chunk.id,
      title: chunk.title,
      category: chunk.category,
      authority: chunk.authority,
      source_url: chunk.source_url,
      excerpt: String(chunk.content).slice(0, 280),
      scores,
    })),
  }
}

export async function clientReindex(
  force: boolean,
  embedTextsFn: (texts: string[]) => Promise<{ model: string; dimensions: number; vectors: number[][] }>,
) {
  const db = firebaseDb
  if (!db) throw new Error('Firestore is not initialized.')
  const chunks = await loadClientApproved(true)
  const sample = await embedTextsFn(['warmup'])
  const model = sample.model
  const dims = sample.dimensions
  const todo = chunks.filter((c) => force || !Array.isArray(c.embedding) || c.embedding_model !== model || c.embedding_dims !== dims)
  let embedded = 0
  let failedCount = 0

  for (let i = 0; i < todo.length; i += 24) {
    const slice = todo.slice(i, i + 24)
    try {
      const texts = slice.map((c) => `${c.title}\n${c.category || ''}\n${c.content}`.slice(0, 3000))
      const res = await embedTextsFn(texts)
      const batch = writeBatch(db)
      slice.forEach((chunk, idx) => {
        const vec = res.vectors[idx]
        if (Array.isArray(vec)) {
          batch.update(doc(db, COLLECTION, chunk.id), {
            embedding: vec,
            embedding_model: res.model,
            embedding_dims: vec.length,
          })
        }
      })
      await batch.commit()
      embedded += slice.length
    } catch {
      failedCount += slice.length
    }
  }
  invalidateClientKnowledgeCache()
  await clientWriteAudit('reindex', null, { embedded, failed: failedCount, force })
  return {
    approved_total: chunks.length,
    embedded,
    skipped_current: chunks.length - todo.length,
    failed_count: failedCount,
    model,
  }
}

export async function clientListAudit() {
  if (!firebaseDb) return { events: [] }
  try {
    const q = query(collection(firebaseDb, AUDIT_COLLECTION), orderBy('at', 'desc'), limit(50))
    const snap = await getDocs(q)
    return {
      events: snap.docs.map((d) => {
        const data = d.data() as { actor: string; action: string; target?: string | null; at: string }
        return { id: d.id, actor: data.actor, action: data.action, target: data.target || null, at: data.at }
      }),
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, AUDIT_COLLECTION)
  }
}

/* ── Phase 5 Starter-Tier Firestore Helpers ── */

export async function clientLoadSnapshot(force = false): Promise<ClientSnapshot> {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  if (!force && snapshotCache.data && Date.now() - snapshotCache.at < 30_000) {
    clientPerfStats.snapshot_cache_hits += 1
    return snapshotCache.data
  }
  if (!force && snapshotInFlight) {
    clientPerfStats.snapshot_coalesced += 1
    return snapshotInFlight
  }
  const db = firebaseDb
  clientPerfStats.snapshot_cache_misses += 1
  snapshotInFlight = (async () => {
    try {
      const [srcSnap, docSnap, chunkSnap, jobSnap] = await Promise.all([
        getDocs(query(collection(db, SOURCES_COLLECTION), limit(200))),
        getDocs(query(collection(db, DOCUMENTS_COLLECTION), limit(250))),
        getDocs(query(collection(db, COLLECTION), limit(400))),
        getDocs(query(collection(db, JOBS_COLLECTION), limit(120))),
      ])
      clientPerfStats.estimated_docs_read += srcSnap.size + docSnap.size + chunkSnap.size + jobSnap.size
      const data: ClientSnapshot = {
        sources: srcSnap.docs.map((d) => ({ source_id: d.id, ...(d.data() as Omit<SourceRecord, 'source_id'>) })),
        documents: docSnap.docs.map((d) => ({ document_id: d.id, ...(d.data() as Omit<DocumentRecord, 'document_id'>) })),
        chunks: chunkSnap.docs.map((d) => {
          const dData = d.data() as Omit<StoredChunk, 'id'>
          return { ...dData, id: d.id, has_embedding: Array.isArray(dData.embedding) }
        }),
        jobs: jobSnap.docs.map((d) => ({ job_id: d.id, ...(d.data() as Omit<IngestionJob, 'job_id'>) })),
      }
      snapshotCache = { at: Date.now(), data }
      return data
    } finally {
      snapshotInFlight = null
    }
  })()
  return snapshotInFlight
}

export async function clientSourcesIntelligence() {
  const { sources, documents, chunks, jobs } = await clientLoadSnapshot()
  const nowMs = Date.now()
  const docsBySource = new Map<string, DocumentRecord[]>()
  for (const d of documents) {
    if (!d.source_id) continue
    docsBySource.set(d.source_id, [...(docsBySource.get(d.source_id) || []), d])
  }
  const chunksBySource = new Map<string, Array<StoredChunk & { has_embedding: boolean }>>()
  for (const c of chunks) {
    if (!c.source_id) continue
    chunksBySource.set(c.source_id, [...(chunksBySource.get(c.source_id) || []), c])
  }
  const jobsBySource = new Map<string, IngestionJob[]>()
  for (const j of jobs) {
    if (!j.source_id) continue
    jobsBySource.set(j.source_id, [...(jobsBySource.get(j.source_id) || []), j])
  }

  const views: Record<string, number> = {
    all: 0,
    unverified: 0,
    verified: 0,
    disabled: 0,
    archived: 0,
    restricted_rights: 0,
    extraction_errors: 0,
    needs_reverification: 0,
  }

  const items = sources.map((src) => {
    const srcDocs = docsBySource.get(src.source_id) || []
    const srcChunks = chunksBySource.get(src.source_id) || []
    const srcJobs = (jobsBySource.get(src.source_id) || []).sort((a, b) =>
      String(b.started_at || '').localeCompare(String(a.started_at || '')),
    )
    const latestJob = srcJobs[0] || null
    const latestErrors = Array.isArray(latestJob?.errors) ? latestJob.errors : []
    const failedDocs = srcDocs.filter((d) => d.extraction_status === 'failed').length
    const hasErrors = Boolean(src.last_error_at || latestJob?.status === 'failed' || latestErrors.length > 0 || failedDocs > 0)
    const hasRestricted = src.rights_restriction === 'restricted' || src.rights_restriction === 'conditional'
    const needsReverify =
      src.verification_status === 'verified' &&
      ((src.reverify_after && Date.parse(src.reverify_after) <= nowMs) ||
        !src.verified_at ||
        nowMs - Date.parse(src.verified_at) > 180 * 86_400_000)

    const tags: string[] = []
    if (src.verification_status === 'unverified') tags.push('unverified')
    if (src.verification_status === 'verified') tags.push('verified')
    if (src.verification_status === 'archived') tags.push('archived')
    if (!src.enabled && src.verification_status !== 'archived') tags.push('disabled')
    if (hasRestricted) tags.push('restricted_rights')
    if (hasErrors) tags.push('extraction_errors')
    if (needsReverify) tags.push('needs_reverification')
    views.all += 1
    for (const t of tags) views[t] = (views[t] || 0) + 1

    const publishedChunks = srcChunks.filter((c) => c.review_status === 'approved').length
    const pendingChunks = srcChunks.filter((c) => c.review_status === 'pending').length

    return {
      ...src,
      intelligence: {
        total_documents: srcDocs.length,
        approved_documents: srcDocs.filter((d) => d.review_status === 'approved').length,
        pending_documents: srcDocs.filter((d) => d.review_status === 'pending').length,
        rejected_documents: srcDocs.filter((d) => d.review_status === 'rejected').length,
        failed_documents: failedDocs,
        total_chunks: srcChunks.length,
        published_chunks: publishedChunks,
        pending_chunks: pendingChunks,
        latest_job_status: latestJob?.status || null,
        latest_job_at: latestJob?.finished_at || latestJob?.started_at || null,
        latest_job: latestJob
          ? {
              job_id: latestJob.job_id,
              trigger: latestJob.trigger,
              run_mode: latestJob.run_mode || (latestJob.trigger === 'test_ingest' ? 'test_ingest' : 'full_ingest'),
              status: latestJob.status,
              urls_discovered: latestJob.urls_discovered ?? 0,
              urls_queued: latestJob.urls_queued ?? latestJob.urls_fetched ?? 0,
              urls_fetched: latestJob.urls_fetched ?? 0,
              pages_extracted: latestJob.pages_extracted ?? latestJob.urls_fetched ?? 0,
              documents_created: latestJob.documents_created ?? 0,
              documents_skipped: latestJob.documents_skipped ?? 0,
              duplicate_documents: latestJob.duplicate_documents ?? 0,
              failed_urls: latestJob.failed_urls ?? latestErrors.length,
              chunks_created: latestJob.chunks_created ?? 0,
              chunks_skipped: latestJob.chunks_skipped ?? 0,
            }
          : null,
        latest_errors: latestErrors.slice(0, 5),
        has_extraction_errors: hasErrors,
        has_restricted_rights: hasRestricted,
        needs_reverification: needsReverify,
        view_tags: tags,
      },
    }
  })

  return { count: items.length, view_counts: views, items }
}

export async function clientAnalyzeQuality() {
  const { sources, documents, chunks } = await clientLoadSnapshot()
  const sourceById = new Map(sources.map((s) => [s.source_id, s]))
  const chunksByDoc = new Map<string, StoredChunk[]>()
  const normCounts = new Map<string, number>()
  for (const c of chunks) {
    if (c.document_id) chunksByDoc.set(c.document_id, [...(chunksByDoc.get(c.document_id) || []), c])
    const norm = String(c.content || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 300)
    normCounts.set(norm, (normCounts.get(norm) || 0) + 1)
  }

  const docUrlCounts = new Map<string, number>()
  const docHashCounts = new Map<string, number>()
  for (const d of documents) {
    if (d.content_hash) docHashCounts.set(d.content_hash, (docHashCounts.get(d.content_hash) || 0) + 1)
    const u = d.canonical_url || d.original_url
    if (u) docUrlCounts.set(u, (docUrlCounts.get(u) || 0) + 1)
  }

  const documentReports = documents.map((d) => {
    const src = sourceById.get(d.source_id)
    const docChunks = chunksByDoc.get(d.document_id) || []
    const issues: Array<{ code: string; severity: string; reason: string }> = []
    if (d.extraction_status === 'failed') issues.push({ code: 'EXTRACTION_FAILED', severity: 'Failed', reason: 'Extraction failed.' })
    if (!d.original_url || !/^https:\/\/.+/i.test(d.original_url)) issues.push({ code: 'BROKEN_OR_INVALID_URL', severity: 'Failed', reason: 'Broken or missing URL.' })
    if (!d.title || /^untitled/i.test(d.title)) issues.push({ code: 'MISSING_TITLE', severity: 'Warning', reason: 'Title missing or untitled.' })
    if (!d.language) issues.push({ code: 'MISSING_LANGUAGE', severity: 'Needs Review', reason: 'Language metadata missing.' })
    if (!d.author && !d.organization) issues.push({ code: 'MISSING_AUTHOR_OR_ORG', severity: 'Needs Review', reason: 'Author and organization missing.' })
    const chars = docChunks.reduce((sum, c) => sum + String(c.content || '').trim().length, 0)
    if (d.extraction_status !== 'failed') {
      if (!docChunks.length || chars === 0) issues.push({ code: 'EMPTY_EXTRACTION', severity: 'Failed', reason: 'No extracted chunks.' })
      else if (chars < 120) issues.push({ code: 'SHORT_OR_INCOMPLETE', severity: 'Warning', reason: `Short text (${chars} chars).` })
    }
    if ((docHashCounts.get(d.content_hash) || 1) > 1) issues.push({ code: 'DUPLICATE_DOCUMENT_CONTENT', severity: 'Warning', reason: 'Duplicate document content hash.' })
    if (src && d.category && src.category && d.category !== src.category) issues.push({ code: 'INCONSISTENT_SOURCE_CATEGORY', severity: 'Warning', reason: 'Category differs from source.' })
    if (d.category === 'marja' && (!d.authority || !AUTHORITIES.includes(d.authority as (typeof AUTHORITIES)[number]))) {
      issues.push({ code: 'MISSING_MARJA_AUTHORITY', severity: 'Failed', reason: 'Marja document missing authority.' })
    }
    const qs: 'Good' | 'Needs Review' | 'Warning' | 'Failed' = !issues.length
      ? 'Good'
      : issues.some((i) => i.severity === 'Failed')
        ? 'Failed'
        : issues.some((i) => i.severity === 'Warning')
          ? 'Warning'
          : 'Needs Review'
    return {
      target_type: 'document' as const,
      id: d.document_id,
      title: d.title || 'Untitled document',
      category: d.category || src?.category || 'general',
      authority: d.authority || null,
      language: d.language || null,
      review_status: d.review_status,
      extraction_status: d.extraction_status,
      quality_status: qs,
      issues,
      chunk_count: docChunks.length,
      total_chars: chars,
      reviewed: Boolean(d.quality_reviewed_at),
      quality_reviewed_by: d.quality_reviewed_by || null,
      quality_reviewed_at: d.quality_reviewed_at || null,
    }
  })

  const chunkReports = chunks.map((c) => {
    const norm = String(c.content || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 300)
    const inline = clientEvaluateChunkQualityInline(c, normCounts.get(norm) || 1)
    return {
      target_type: 'chunk' as const,
      id: c.id,
      document_id: c.document_id || null,
      source_id: c.source_id || null,
      title: c.title || 'Untitled chunk',
      category: c.category || 'general',
      authority: c.authority || null,
      language: c.language || null,
      review_status: c.review_status,
      source_url: c.source_url,
      quality_status: inline.quality_status,
      issues: inline.issues,
      reviewed: Boolean(c.quality_reviewed_at),
      quality_reviewed_by: c.quality_reviewed_by || null,
      quality_reviewed_at: c.quality_reviewed_at || null,
    }
  })

  const countStatus = (list: Array<{ quality_status: string }>) => {
    const out: Record<string, number> = { Good: 0, 'Needs Review': 0, Warning: 0, Failed: 0 }
    for (const item of list) out[item.quality_status] = (out[item.quality_status] || 0) + 1
    return out
  }
  const issueCounts: Record<string, number> = {}
  for (const r of [...documentReports, ...chunkReports]) {
    for (const iss of r.issues) issueCounts[iss.code] = (issueCounts[iss.code] || 0) + 1
  }

  return {
    checked_at: new Date().toISOString(),
    summary: {
      documents_total: documentReports.length,
      chunks_total: chunkReports.length,
      documents_by_status: countStatus(documentReports),
      chunks_by_status: countStatus(chunkReports),
      issue_counts: issueCounts,
    },
    documents: documentReports,
    chunks: chunkReports,
  }
}

export async function clientPersistQualityReview(targetType: 'document' | 'chunk', id: string, patch: Record<string, unknown>) {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  const col = targetType === 'document' ? DOCUMENTS_COLLECTION : COLLECTION
  await updateDoc(doc(firebaseDb, col, id), {
    ...patch,
    updated_at: targetType === 'document' ? new Date().toISOString() : serverTimestamp(),
  })
  clientPerfStats.estimated_docs_written += 1
  invalidateClientKnowledgeCache()
  await clientWriteAudit('quality_mark_reviewed', id, { target_type: targetType, quality_status: patch.quality_status })
  return { target_type: targetType, id, ...patch }
}

export async function clientPersistChunkTranslation(
  id: string,
  originalLanguage: string | null,
  translationEntry: TranslationEntry,
) {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  const ref = doc(firebaseDb, COLLECTION, id)
  const snap = await getDoc(ref)
  if (!snap.exists()) throw new Error('Knowledge record not found.')
  const existing = (snap.data().translations as Record<string, unknown> | undefined) || {}
  const nextTranslations = { ...existing, [translationEntry.language]: translationEntry }
  const origLang = (snap.data().original_language as string | undefined) || originalLanguage || null
  await updateDoc(ref, {
    original_language: origLang,
    translations: nextTranslations,
    updated_at: serverTimestamp(),
  })
  invalidateClientKnowledgeCache()
  await clientWriteAudit('translation_generate', id, { target_language: translationEntry.language })
  return { id, original_language: origLang, translation: translationEntry, translations: nextTranslations }
}

export async function clientPersistTranslationReview(id: string, translations: Record<string, unknown>, targetLanguage: string, status: string) {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  await updateDoc(doc(firebaseDb, COLLECTION, id), {
    translations,
    updated_at: serverTimestamp(),
  })
  invalidateClientKnowledgeCache()
  await clientWriteAudit(`translation_${status}`, id, { target_language: targetLanguage })
  return { id, translations }
}

export async function clientCoverageReport() {
  const { sources, documents, chunks, jobs } = await clientLoadSnapshot()
  const localTopics = [
    { key: 'village_info', label: 'Village Info', kw: ['alipur', 'alipura', 'karnataka', 'chikkaballapur', 'population', 'geography', 'village'] },
    { key: 'local_history', label: 'Local History', kw: ['history', 'heritage', 'founded', 'origin', 'century'] },
    { key: 'education', label: 'Education', kw: ['school', 'college', 'madrasa', 'education', 'library', 'student'] },
    { key: 'institutions', label: 'Institutions', kw: ['anjuman', 'hospital', 'clinic', 'trust', 'committee', 'society', 'office'] },
    { key: 'community_info', label: 'Community Information', kw: ['community', 'welfare', 'charity', 'youth', 'women', 'social'] },
    { key: 'local_services', label: 'Local Services', kw: ['service', 'transport', 'bus', 'water', 'health', 'bank', 'post'] },
    { key: 'important_places', label: 'Important Places', kw: ['masjid', 'mosque', 'imambara', 'imambargah', 'qabrastan', 'graveyard', 'landmark'] },
    { key: 'local_events', label: 'Local Events', kw: ['event', 'muharram', 'ashura', 'arbaeen', 'majlis', 'juloos', 'eid', 'program'] },
  ]
  const islamicTopics = [
    { key: 'quran', label: 'Quran', kw: ['quran', 'surah', 'ayah', 'tafsir', 'verse'] },
    { key: 'hadith', label: 'Hadith', kw: ['hadith', 'riwayah', 'kafi', 'bihar', 'nahj', 'sunnah'] },
    { key: 'ahlul_bayt', label: 'Ahlul Bayt', kw: ['ahlul bayt', 'imam', 'fatimah', 'hussain', 'husayn', 'karbala', 'masoom'] },
    { key: 'islamic_history', label: 'Islamic History', kw: ['islamic history', 'ghadir', 'medina', 'mecca', 'seerah', 'siffin'] },
    { key: 'theology', label: 'Theology', kw: ['theology', 'aqidah', 'tawhid', 'adl', 'nubuwwah', 'imamah', 'imamate', 'qiyamah'] },
    { key: 'fiqh_education', label: 'Fiqh Education', kw: ['fiqh', 'wudu', 'salah', 'prayer', 'sawm', 'fasting', 'hajj', 'khums', 'zakat', 'taharah'] },
    { key: 'ethics', label: 'Ethics', kw: ['ethics', 'akhlaq', 'virtue', 'dua', 'character'] },
  ]
  const marjaNames: Record<string, string> = {
    sistani: 'Ayatollah Sayyid Ali al-Sistani',
    shirazi: 'Ayatollah Sayyid Sadiq al-Shirazi',
    khamenei: 'Ayatollah Sayyid Ali Khamenei',
    makarem: 'Ayatollah Naser Makarem Shirazi',
    wahid: 'Ayatollah Hossein Wahid Khorasani',
  }
  const makeBucket = (key: string, label: string) => ({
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
  })
  const localMap = new Map(localTopics.map((t) => [t.key, makeBucket(t.key, t.label)]))
  const islamicMap = new Map(islamicTopics.map((t) => [t.key, makeBucket(t.key, t.label)]))
  const marjaMap = new Map(AUTHORITIES.map((a) => [a, makeBucket(a, marjaNames[a] || a)]))
  const otherMap = new Map([
    ['academic_research', makeBucket('academic_research', 'Academic Research')],
    ['iranian_institution', makeBucket('iranian_institution', 'Iranian Institutions')],
    ['general', makeBucket('general', 'General Educational References')],
  ])

  const matchTopic = (item: { subcategory?: string | null; title?: string; content?: string }, topics: typeof localTopics) => {
    const hay = `${item.subcategory || ''} ${item.title || ''} ${(item.content || '').slice(0, 250)}`.toLowerCase()
    for (const t of topics) if (t.kw.some((k) => hay.includes(k))) return t.key
    return topics[0].key
  }
  let unassignedMarjaBlocked = 0
  const pickBucket = (item: { category?: string; authority?: string | null; subcategory?: string | null; title?: string; content?: string }) => {
    const cat = item.category || 'general'
    if (cat === 'alipur') return localMap.get(matchTopic(item, localTopics))
    if (cat === 'islamic_reference') return islamicMap.get(matchTopic(item, islamicTopics))
    if (cat === 'marja') {
      const a = String(item.authority || '').toLowerCase() as (typeof AUTHORITIES)[number]
      if (!AUTHORITIES.includes(a)) {
        unassignedMarjaBlocked += 1
        return null
      }
      return marjaMap.get(a)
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
  for (const d of documents) {
    if (d.review_status === 'archived') continue
    const b = pickBucket(d)
    if (!b) continue
    b.documents_total += 1
    if (d.review_status === 'approved') b.approved_documents += 1
    else if (d.review_status === 'pending') {
      b.pending_documents += 1
      b.needs_review_count += 1
    }
  }
  let indexedChunks = 0
  for (const c of chunks) {
    if (c.review_status === 'archived') continue
    if (c.review_status === 'approved' && c.has_embedding) indexedChunks += 1
    const b = pickBucket(c)
    if (!b) continue
    if (c.review_status === 'approved') b.approved_chunks += 1
    else if (c.review_status === 'pending') b.pending_chunks += 1
  }
  const completedJob = jobs
    .filter((j) => j.status === 'completed' || j.status === 'partial')
    .sort((a, b) => String(b.finished_at || b.started_at || '').localeCompare(String(a.finished_at || a.started_at || '')))[0]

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
    coverage_note:
      'Zero or low counts reflect available indexed material in this library, not the importance or truth of a subject. Marja authorities remain strictly separated.',
    marja_isolation_enforced: true,
    unassigned_marja_blocked: unassignedMarjaBlocked,
    totals: {
      sources_total: sources.filter((s) => s.verification_status !== 'archived').length,
      verified_sources: sources.filter((s) => s.verification_status === 'verified').length,
      enabled_sources: sources.filter((s) => s.enabled && s.verification_status !== 'archived').length,
      documents_total: documents.filter((d) => d.review_status !== 'archived').length,
      approved_documents: documents.filter((d) => d.review_status === 'approved').length,
      pending_documents: documents.filter((d) => d.review_status === 'pending').length,
      rejected_documents: documents.filter((d) => d.review_status === 'rejected').length,
      approved_chunks: chunks.filter((c) => c.review_status === 'approved').length,
      pending_chunks: chunks.filter((c) => c.review_status === 'pending').length,
      indexed_chunks: indexedChunks,
      documents_needing_review: documents.filter((d) => d.review_status === 'pending').length,
      last_successful_indexing_at: completedJob?.finished_at || completedJob?.started_at || null,
    },
    sections: { local_alipur, islamic_reference, marja_isolated, other_knowledge },
    insufficient_categories,
  }
}

/* ── Phase 6 Starter-Tier Telemetry Sync & Non-Destructive Backup Helpers ── */

export async function clientLoadPersistedTelemetry(): Promise<Array<Record<string, unknown>>> {
  if (!firebaseDb) return []
  try {
    const snap = await getDocs(query(collection(firebaseDb, TELEMETRY_COLLECTION), limit(300)))
    clientPerfStats.estimated_docs_read += snap.size
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
  } catch {
    return []
  }
}

export async function clientSyncTelemetry(events: Array<Record<string, unknown>>): Promise<string[]> {
  if (!firebaseDb || !events.length) return []
  const syncedIds: string[] = []
  for (let i = 0; i < events.length; i += 100) {
    const slice = events.slice(i, i + 100)
    const batch = writeBatch(firebaseDb)
    for (const evt of slice) {
      const id = String(evt.id || '')
      if (!id) continue
      batch.set(doc(firebaseDb, TELEMETRY_COLLECTION, id), evt)
      syncedIds.push(id)
    }
    if (syncedIds.length) {
      await batch.commit()
      clientPerfStats.estimated_docs_written += slice.length
    }
  }
  return syncedIds
}

export async function clientCleanupExpiredTelemetry(nowMs = Date.now()): Promise<{ firestore_deleted: number }> {
  if (!firebaseDb) return { firestore_deleted: 0 }
  const cutoffIso = new Date(nowMs).toISOString()
  const snap = await getDocs(
    query(collection(firebaseDb, TELEMETRY_COLLECTION), where('expires_at', '<=', cutoffIso), limit(200)),
  )
  clientPerfStats.estimated_docs_read += snap.size
  if (snap.empty) return { firestore_deleted: 0 }
  const batch = writeBatch(firebaseDb)
  snap.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
  clientPerfStats.estimated_docs_written += snap.size
  return { firestore_deleted: snap.size }
}

export async function clientResolveTelemetryQueueItem(queueId: string, status: 'open' | 'reviewed' | 'resolved', note = '') {
  if (!firebaseDb || !firebaseAuth?.currentUser) throw new Error('Sign in as an admin first.')
  const snap = await getDocs(
    query(collection(firebaseDb, TELEMETRY_COLLECTION), where('queue_item.id', '==', queueId), limit(1)),
  )
  clientPerfStats.estimated_docs_read += snap.size
  if (snap.empty) throw new Error('Queue item not found in Firestore telemetry.')
  const d = snap.docs[0]
  const current = (d.data().queue_item as Record<string, unknown>) || {}
  const updated = {
    ...current,
    status,
    reviewed_by: firebaseAuth.currentUser.uid,
    reviewed_at: new Date().toISOString(),
    note: note.slice(0, 500) || null,
  }
  await updateDoc(d.ref, { queue_item: updated })
  clientPerfStats.estimated_docs_written += 1
  return updated
}

export async function clientGetBackupSnapshot() {
  return clientLoadSnapshot(true)
}

export async function clientApplyPreparedRestorePlan(plan: {
  sources_to_create?: SourceRecord[]
  documents_to_create?: DocumentRecord[]
  chunks_to_create?: Array<{ id: string; record: Record<string, unknown> }>
}) {
  if (!firebaseDb) throw new Error('Firestore is not initialized.')
  let sourcesInserted = 0
  let documentsInserted = 0
  let chunksInserted = 0

  for (const s of plan.sources_to_create || []) {
    const ref = doc(firebaseDb, SOURCES_COLLECTION, s.source_id)
    const snap = await getDoc(ref)
    if (snap.exists()) continue
    await setDoc(ref, s)
    sourcesInserted += 1
  }

  for (const d of plan.documents_to_create || []) {
    const ref = doc(firebaseDb, DOCUMENTS_COLLECTION, d.document_id)
    const snap = await getDoc(ref)
    if (snap.exists()) continue
    await setDoc(ref, d)
    documentsInserted += 1
  }

  const chunkItems = plan.chunks_to_create || []
  for (let i = 0; i < chunkItems.length; i += 100) {
    const batch = writeBatch(firebaseDb)
    let count = 0
    for (const item of chunkItems.slice(i, i + 100)) {
      const ref = doc(firebaseDb, COLLECTION, item.id)
      const snap = await getDoc(ref)
      if (snap.exists()) continue
      batch.set(ref, { ...item.record, updated_at: serverTimestamp() })
      count += 1
    }
    if (count) {
      await batch.commit()
      chunksInserted += count
    }
  }

  clientPerfStats.estimated_docs_written += sourcesInserted + documentsInserted + chunksInserted
  invalidateClientKnowledgeCache()
  await clientWriteAudit('backup_restore', 'client_non_destructive', {
    sources_inserted: sourcesInserted,
    documents_inserted: documentsInserted,
    chunks_inserted: chunksInserted,
  })

  return {
    sources_inserted: sourcesInserted,
    documents_inserted: documentsInserted,
    chunks_inserted: chunksInserted,
  }
}

/* ── Phase 7 Admin-Only Community Feedback Firestore Helpers ── */

export async function clientLoadPersistedFeedback(): Promise<Array<Record<string, unknown>>> {
  if (!firebaseDb) return []
  try {
    const snap = await getDocs(query(collection(firebaseDb, FEEDBACK_COLLECTION), limit(300)))
    clientPerfStats.estimated_docs_read += snap.size
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
  } catch {
    return []
  }
}

export async function clientSyncFeedback(items: Array<Record<string, unknown>>): Promise<string[]> {
  if (!firebaseDb || !items.length) return []
  const syncedIds: string[] = []
  for (let i = 0; i < items.length; i += 100) {
    const slice = items.slice(i, i + 100)
    const batch = writeBatch(firebaseDb)
    for (const item of slice) {
      const id = String(item.id || '')
      if (!id) continue
      batch.set(doc(firebaseDb, FEEDBACK_COLLECTION, id), item)
      syncedIds.push(id)
    }
    if (syncedIds.length) {
      await batch.commit()
      clientPerfStats.estimated_docs_written += slice.length
    }
  }
  return syncedIds
}

export async function clientCleanupExpiredFeedback(nowMs = Date.now()): Promise<{ firestore_deleted: number }> {
  if (!firebaseDb) return { firestore_deleted: 0 }
  const cutoffIso = new Date(nowMs).toISOString()
  const snap = await getDocs(
    query(collection(firebaseDb, FEEDBACK_COLLECTION), where('expires_at', '<=', cutoffIso), limit(200)),
  )
  clientPerfStats.estimated_docs_read += snap.size
  if (snap.empty) return { firestore_deleted: 0 }
  const batch = writeBatch(firebaseDb)
  snap.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
  clientPerfStats.estimated_docs_written += snap.size
  return { firestore_deleted: snap.size }
}

export async function clientUpdateFeedbackStatus(
  feedbackId: string,
  status: 'open' | 'reviewed' | 'resolved',
  note = '',
) {
  if (!firebaseDb || !firebaseAuth?.currentUser) throw new Error('Sign in as an admin first.')
  const ref = doc(firebaseDb, FEEDBACK_COLLECTION, feedbackId)
  const snap = await getDoc(ref)
  clientPerfStats.estimated_docs_read += 1
  if (!snap.exists()) throw new Error('Feedback item not found in Firestore.')
  const patch = {
    status,
    reviewed_by: firebaseAuth.currentUser.uid,
    reviewed_at: new Date().toISOString(),
    review_note: note.slice(0, 400) || null,
  }
  await updateDoc(ref, patch)
  clientPerfStats.estimated_docs_written += 1
  await clientWriteAudit(`feedback_${status}`, feedbackId)
  return { id: snap.id, ...(snap.data() as Record<string, unknown>), ...patch }
}
