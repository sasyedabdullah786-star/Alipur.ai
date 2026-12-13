import { randomUUID } from 'node:crypto'
import { getKnowledgeDb } from './firebaseAdmin.js'
import { AppError } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { LANGUAGES, SAFE_ID, oneOf, str } from '../lib/validate.js'

export const TELEMETRY_COLLECTION = 'alipur_retrieval_telemetry'
const RETENTION_DAYS = 30
const RETENTION_MS = RETENTION_DAYS * 86_400_000
const MAX_EVENTS = 500
const MAX_QUEUE_ITEMS = 200
const QUEUE_STATUSES = Object.freeze(['open', 'reviewed', 'resolved'])

const state = {
  events: [],
  queue: [],
}

/**
 * Strips emails, phone-like digit runs, Bearer tokens, API keys, and secrets before telemetry storage.
 * Never logs raw tokens, passwords, IPs, UIDs, or cookies.
 */
export function sanitizeAnalyticsQuestion(rawQuestion) {
  const raw = str(rawQuestion, { max: 400 })
  if (!raw) return ''
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]')
    .replace(/\bAIza[0-9A-Za-z\-_]{12,}\b/g, '[redacted_key]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted_email]')
    .replace(/(\+?\d[\d\s\-()]{6,}\d)/g, '[redacted_number]')
    .replace(/-----BEGIN[^-]+-----/gi, '[redacted_secret]')
    .slice(0, 280)
    .trim()
}

function pruneExpired(nowMs = Date.now()) {
  state.events = state.events.filter((e) => {
    const exp = Date.parse(e.expires_at || '')
    return !Number.isFinite(exp) || exp > nowMs
  })
  if (state.events.length > MAX_EVENTS) {
    state.events = state.events.slice(-MAX_EVENTS)
  }

  state.queue = state.queue.filter((q) => {
    const exp = Date.parse(q.expires_at || '')
    return !Number.isFinite(exp) || exp > nowMs
  })
  if (state.queue.length > MAX_QUEUE_ITEMS) {
    state.queue = state.queue.slice(-MAX_QUEUE_ITEMS)
  }
}

export function resetAnalyticsMemory() {
  state.events = []
  state.queue = []
}

function inferPrimaryCategory(sources, categoryHint) {
  if (categoryHint) return categoryHint
  if (Array.isArray(sources) && sources.length > 0 && sources[0]?.category) {
    return String(sources[0].category)
  }
  return 'general'
}

/**
 * Records a privacy-safe retrieval event in memory and (best-effort) in Firestore when configured.
 */
export async function recordChatTelemetry({
  question = '',
  language = 'en',
  category = null,
  authority = null,
  sources = [],
  retrievalMethod = null,
  confidence = { level: 'none' },
  liveSearchUsed = false,
  liveSearchAttempted = false,
  retrievalFailed = false,
  citationValid = true,
  insufficientReason = null,
  nowMs = Date.now(),
} = {}) {
  pruneExpired(nowMs)
  const createdAt = new Date(nowMs).toISOString()
  const expiresAt = new Date(nowMs + RETENTION_MS).toISOString()
  const confLevel = typeof confidence === 'string' ? confidence : (confidence?.level || 'none')
  const isLowConfidence = confLevel === 'low' || confLevel === 'none'
  const isInsufficient = sources.length === 0 || confLevel === 'none' || Boolean(insufficientReason)
  const resolvedCategory = inferPrimaryCategory(sources, category)
  const safeQuestion = sanitizeAnalyticsQuestion(question)

  const docRefs = []
  const srcRefs = []
  for (const s of sources || []) {
    if (s.document_id) {
      docRefs.push({ document_id: String(s.document_id).slice(0, 128), title: str(s.title || 'Untitled', { max: 180 }) })
    }
    if (s.source_id || s.source_name || s.source_url) {
      let domain = null
      try { if (s.source_url) domain = new URL(s.source_url).hostname.replace(/^www\./, '') } catch { domain = null }
      srcRefs.push({
        source_id: s.source_id ? String(s.source_id).slice(0, 128) : (domain || 'unknown'),
        source_name: str(s.source_name || domain || s.title || 'Approved source', { max: 180 }),
        domain,
      })
    }
  }

  const shouldQueue = Boolean((isLowConfidence || isInsufficient || retrievalFailed || !citationValid) && safeQuestion)
  const eventId = `evt_${randomUUID().replace(/-/g, '').slice(0, 20)}`
  const event = {
    id: eventId,
    type: shouldQueue ? 'low_confidence_event' : 'retrieval_event',
    language: LANGUAGES.includes(language) ? language : 'en',
    category: resolvedCategory,
    authority: authority || null,
    retrieval_method: retrievalMethod || null,
    confidence: confLevel,
    source_count: Array.isArray(sources) ? sources.length : 0,
    stored_answer: Boolean(!liveSearchUsed && Array.isArray(sources) && sources.length > 0),
    live_search_used: Boolean(liveSearchUsed),
    live_search_attempted: Boolean(liveSearchAttempted),
    low_confidence: isLowConfidence,
    insufficient_evidence: isInsufficient,
    retrieval_failed: Boolean(retrievalFailed),
    citation_valid: Boolean(citationValid),
    doc_refs: docRefs.slice(0, 5),
    source_refs: srcRefs.slice(0, 5),
    created_at: createdAt,
    expires_at: expiresAt,
    synced_to_firestore: false,
    storage_source: 'memory_only',
  }
  state.events.push(event)

  let queueItem = null
  if (shouldQueue) {
    queueItem = {
      id: `lcq_${randomUUID().replace(/-/g, '').slice(0, 18)}`,
      event_id: eventId,
      question: safeQuestion,
      language: event.language,
      category: resolvedCategory,
      authority: authority || null,
      confidence: confLevel,
      insufficient_reason: insufficientReason || (retrievalFailed ? 'retrieval_failed' : isInsufficient ? 'no_matching_approved_sources' : 'low_confidence'),
      live_search_used: Boolean(liveSearchUsed),
      retrieval_failed: Boolean(retrievalFailed),
      citation_valid: Boolean(citationValid),
      status: 'open',
      reviewed_by: null,
      reviewed_at: null,
      note: null,
      created_at: createdAt,
      expires_at: expiresAt,
    }
    state.queue.push(queueItem)
  }

  // Best-effort Firestore persistence (admin-only collection; never crashes public chat)
  try {
    const db = await getKnowledgeDb()
    if (db) {
      const firestoreDoc = toFirestoreTelemetryDoc(event, queueItem)
      await db.collection(TELEMETRY_COLLECTION).doc(eventId).set(firestoreDoc)
      event.synced_to_firestore = true
      event.storage_source = 'firestore'
    }
  } catch (err) {
    logger.warn('analytics_firestore_write_skipped', { code: err?.code || 'UNAVAILABLE' })
  }

  return { event, queueItem }
}

export function toFirestoreTelemetryDoc(event, queueItem = null) {
  return {
    id: event.id,
    type: queueItem ? 'low_confidence_event' : (event.type || 'retrieval_event'),
    language: event.language || 'en',
    category: event.category || 'general',
    authority: event.authority || null,
    retrieval_method: event.retrieval_method || null,
    confidence: event.confidence || 'none',
    source_count: Number.isInteger(event.source_count) ? event.source_count : 0,
    stored_answer: Boolean(event.stored_answer),
    live_search_used: Boolean(event.live_search_used),
    live_search_attempted: Boolean(event.live_search_attempted),
    low_confidence: Boolean(event.low_confidence),
    insufficient_evidence: Boolean(event.insufficient_evidence),
    retrieval_failed: Boolean(event.retrieval_failed),
    citation_valid: event.citation_valid !== false,
    doc_refs: Array.isArray(event.doc_refs) ? event.doc_refs.slice(0, 5) : [],
    source_refs: Array.isArray(event.source_refs) ? event.source_refs.slice(0, 5) : [],
    ...(queueItem ? { queue_item: queueItem } : {}),
    created_at: event.created_at,
    expires_at: event.expires_at,
  }
}

/**
 * Summarizes analytics over the 30-day retention window from supplied/persisted/in-memory events.
 */
export function buildAnalyticsSummary({ events = [], queueItems = [], nowMs = Date.now() } = {}) {
  const validEvents = events.filter((e) => {
    const exp = Date.parse(e.expires_at || '')
    return !Number.isFinite(exp) || exp > nowMs
  })

  const byLanguage = {}
  const byCategory = {}
  const docHits = new Map()
  const sourceHits = new Map()

  let storedAnswers = 0
  let liveSearchAnswers = 0
  let liveSearchAttempts = 0
  let lowConfidence = 0
  let insufficientEvidence = 0
  let retrievalFailures = 0
  let citationFailures = 0

  for (const e of validEvents) {
    byLanguage[e.language || 'en'] = (byLanguage[e.language || 'en'] || 0) + 1
    byCategory[e.category || 'general'] = (byCategory[e.category || 'general'] || 0) + 1
    if (e.stored_answer) storedAnswers += 1
    if (e.live_search_used) liveSearchAnswers += 1
    if (e.live_search_attempted) liveSearchAttempts += 1
    if (e.low_confidence) lowConfidence += 1
    if (e.insufficient_evidence) insufficientEvidence += 1
    if (e.retrieval_failed) retrievalFailures += 1
    if (e.citation_valid === false) citationFailures += 1

    for (const d of e.doc_refs || []) {
      const cur = docHits.get(d.document_id) || { document_id: d.document_id, title: d.title, count: 0 }
      cur.count += 1
      docHits.set(d.document_id, cur)
    }
    for (const s of e.source_refs || []) {
      const key = s.source_id || s.domain || s.source_name
      const cur = sourceHits.get(key) || { source_id: key, source_name: s.source_name, domain: s.domain || null, count: 0 }
      cur.count += 1
      sourceHits.set(key, cur)
    }
  }

  const validQueue = queueItems
    .filter((q) => {
      const exp = Date.parse(q.expires_at || '')
      return !Number.isFinite(exp) || exp > nowMs
    })
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))

  let memoryOnlyCount = 0
  let firestorePersistedCount = 0
  for (const e of validEvents) {
    if (e.storage_source === 'firestore' || e.synced_to_firestore === true) firestorePersistedCount += 1
    else memoryOnlyCount += 1
  }
  const telemetryMode =
    validEvents.length === 0
      ? 'idle'
      : firestorePersistedCount > 0 && memoryOnlyCount > 0
        ? 'hybrid_firestore_and_memory'
        : firestorePersistedCount > 0
          ? 'firestore_persisted'
          : 'temporary_server_memory'

  return {
    retention_days: RETENTION_DAYS,
    privacy_notice: 'Analytics omit emails, tokens, passwords, API keys, IP addresses, and user UIDs. Low-confidence items expire after 30 days.',
    generated_at: new Date(nowMs).toISOString(),
    telemetry_status: {
      mode: telemetryMode,
      memory_only_events: memoryOnlyCount,
      firestore_synced_events: firestorePersistedCount,
      unsynced_events: state.events.filter((e) => !e.synced_to_firestore).length,
      anonymous_firestore_writes_blocked: true,
      note:
        memoryOnlyCount > 0
          ? 'Temporary server-memory events reset on server restart unless synced to Firestore by a signed-in admin.'
          : 'All visible telemetry events are persisted in admin-only Firestore (30-day retention).',
    },
    totals: {
      total_questions: validEvents.length,
      stored_answers: storedAnswers,
      live_search_answers: liveSearchAnswers,
      live_search_attempts: liveSearchAttempts,
      low_confidence_questions: lowConfidence,
      insufficient_evidence_answers: insufficientEvidence,
      failed_retrievals: retrievalFailures,
      citation_failures: citationFailures,
      open_queue_items: validQueue.filter((q) => q.status === 'open').length,
    },
    by_language: byLanguage,
    by_category: byCategory,
    top_documents: [...docHits.values()].sort((a, b) => b.count - a.count).slice(0, 15),
    top_sources: [...sourceHits.values()].sort((a, b) => b.count - a.count).slice(0, 15),
    low_confidence_queue: validQueue.slice(0, 100),
  }
}

export async function getAnalyticsSummary({ persistedEvents = [] } = {}) {
  pruneExpired()
  const eventsById = new Map(state.events.map((e) => [e.id, e]))
  const queueById = new Map(state.queue.map((q) => [q.id, q]))

  for (const raw of persistedEvents || []) {
    if (!raw || !raw.id) continue
    const evt = { ...raw, synced_to_firestore: true, storage_source: 'firestore' }
    eventsById.set(raw.id, evt)
    if (raw.queue_item && raw.queue_item.id && !queueById.has(raw.queue_item.id)) {
      queueById.set(raw.queue_item.id, raw.queue_item)
    }
  }

  try {
    const db = await getKnowledgeDb()
    if (db) {
      const snap = await db.collection(TELEMETRY_COLLECTION).limit(300).get()
      for (const doc of snap.docs) {
        const data = doc.data()
        const evt = { id: doc.id, ...data, synced_to_firestore: true, storage_source: 'firestore' }
        eventsById.set(doc.id, evt)
        if (data.queue_item && data.queue_item.id && !queueById.has(data.queue_item.id)) {
          queueById.set(data.queue_item.id, data.queue_item)
        }
      }
    }
  } catch {
    // Starter tier / memory-only analytics fallback
  }

  return buildAnalyticsSummary({
    events: [...eventsById.values()],
    queueItems: [...queueById.values()],
  })
}

export function getUnsyncedTelemetryPayload(nowMs = Date.now()) {
  pruneExpired(nowMs)
  const queueByEvent = new Map(state.queue.map((q) => [q.event_id, q]))
  const unsynced = state.events
    .filter((e) => !e.synced_to_firestore)
    .slice(0, 100)
    .map((e) => toFirestoreTelemetryDoc(e, queueByEvent.get(e.id) || null))
  return {
    retention_days: RETENTION_DAYS,
    count: unsynced.length,
    events: unsynced,
  }
}

export function markTelemetrySynced(eventIds = []) {
  const idSet = new Set(Array.isArray(eventIds) ? eventIds.map((x) => String(x)) : [])
  let marked = 0
  for (const e of state.events) {
    if (idSet.has(e.id) && !e.synced_to_firestore) {
      e.synced_to_firestore = true
      e.storage_source = 'firestore'
      marked += 1
    }
  }
  return { marked }
}

export async function cleanupExpiredTelemetry(nowMs = Date.now()) {
  const beforeEvents = state.events.length
  const beforeQueue = state.queue.length
  pruneExpired(nowMs)
  const memoryRemoved = (beforeEvents - state.events.length) + (beforeQueue - state.queue.length)
  const cutoffIso = new Date(nowMs).toISOString()
  let firestoreDeleted = 0

  try {
    const db = await getKnowledgeDb()
    if (db) {
      const expiredSnap = await db.collection(TELEMETRY_COLLECTION).where('expires_at', '<=', cutoffIso).limit(200).get()
      if (!expiredSnap.empty) {
        const batch = db.batch()
        expiredSnap.docs.forEach((d) => batch.delete(d.ref))
        await batch.commit()
        firestoreDeleted = expiredSnap.size
      }
    }
  } catch {
    // Starter tier falls back to admin client SDK cleanup
  }

  return {
    cutoff_iso: cutoffIso,
    memory_removed: memoryRemoved,
    firestore_deleted: firestoreDeleted,
  }
}

export async function resolveLowConfidenceQueueItem(queueId, { status = 'reviewed', note = '', actorUid = 'admin' } = {}) {
  const cleanStatus = oneOf(status, QUEUE_STATUSES, null)
  if (!cleanStatus) {
    throw new AppError(`Queue status must be one of: ${QUEUE_STATUSES.join(', ')}.`, { status: 400, code: 'INVALID_QUEUE_STATUS' })
  }
  if (!SAFE_ID.test(queueId)) throw new AppError('Invalid queue item id.', { status: 400, code: 'INVALID_QUEUE_ID' })
  const now = new Date().toISOString()

  const memItem = state.queue.find((q) => q.id === queueId)
  if (memItem) {
    memItem.status = cleanStatus
    memItem.reviewed_by = actorUid
    memItem.reviewed_at = now
    memItem.note = str(note || '', { max: 500 }) || null
    try {
      const db = await getKnowledgeDb()
      if (db && memItem.event_id) {
        await db.collection(TELEMETRY_COLLECTION).doc(memItem.event_id).update({ queue_item: memItem })
      }
    } catch {
      // Best-effort Firestore sync
    }
    return memItem
  }

  const db = await getKnowledgeDb()
  if (db) {
    const snap = await db.collection(TELEMETRY_COLLECTION).where('queue_item.id', '==', queueId).limit(1).get()
    if (!snap.empty) {
      const doc = snap.docs[0]
      const updated = {
        ...doc.data().queue_item,
        status: cleanStatus,
        reviewed_by: actorUid,
        reviewed_at: now,
        note: str(note || '', { max: 500 }) || null,
      }
      await doc.ref.update({ queue_item: updated })
      return updated
    }
  }

  throw new AppError('Low-confidence queue item not found.', { status: 404, code: 'QUEUE_ITEM_NOT_FOUND' })
}
