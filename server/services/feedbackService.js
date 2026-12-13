import { createHash, randomUUID } from 'node:crypto'
import { getKnowledgeDb } from './firebaseAdmin.js'
import { sanitizeAnalyticsQuestion } from './analyticsService.js'
import { AppError } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { AUTHORITIES, CATEGORIES, LANGUAGES, SAFE_ID, oneOf, str } from '../lib/validate.js'

export const FEEDBACK_COLLECTION = 'alipur_community_feedback'
export const FEEDBACK_RATINGS = Object.freeze(['helpful', 'not_helpful'])
export const FEEDBACK_REASONS = Object.freeze([
  'helpful',
  'not_helpful',
  'incorrect_information',
  'missing_information',
  'wrong_language',
  'citation_problem',
])
export const FEEDBACK_STATUSES = Object.freeze(['open', 'reviewed', 'resolved'])

const RETENTION_DAYS = 90
const RETENTION_MS = RETENTION_DAYS * 86_400_000
const MAX_MEMORY_FEEDBACK = 400
const DUPLICATE_WINDOW_MS = 15 * 60_000

const PROBLEM_REASONS = new Set([
  'not_helpful',
  'incorrect_information',
  'missing_information',
  'wrong_language',
  'citation_problem',
])

const state = {
  items: [],
  recentFingerprints: new Map(),
  overflowDiscardedUnsynced: 0,
}

function pruneState(nowMs = Date.now()) {
  state.items = state.items.filter((item) => {
    const exp = Date.parse(item.expires_at || '')
    return !Number.isFinite(exp) || exp > nowMs
  })

  while (state.items.length > MAX_MEMORY_FEEDBACK) {
    // Prefer evicting already-synced records before unsynced ones; never silently drop without counting.
    const syncedIdx = state.items.findIndex((item) => item.synced_to_firestore === true)
    if (syncedIdx >= 0) {
      state.items.splice(syncedIdx, 1)
    } else {
      state.items.shift()
      state.overflowDiscardedUnsynced += 1
    }
  }

  for (const [fp, ts] of state.recentFingerprints.entries()) {
    if (nowMs - ts > DUPLICATE_WINDOW_MS) state.recentFingerprints.delete(fp)
  }
}

export function resetFeedbackMemory() {
  state.items = []
  state.recentFingerprints.clear()
  state.overflowDiscardedUnsynced = 0
}

function normalizeSourceRefs(rawRefs) {
  if (!Array.isArray(rawRefs)) return []
  const clean = []
  for (const r of rawRefs.slice(0, 5)) {
    if (!r || typeof r !== 'object') continue
    const title = sanitizeAnalyticsQuestion(r.title || r.source_name || '').slice(0, 120)
    const sourceId = str(r.source_id || r.id || '', { max: 80 })
    const documentId = str(r.document_id || '', { max: 80 })
    const sourceName = sanitizeAnalyticsQuestion(r.publisher || r.source_name || '').slice(0, 120)
    if (!title && !sourceId && !sourceName) continue
    clean.push({
      source_id: sourceId || null,
      source_name: sourceName || title || 'Approved source',
      document_id: documentId || null,
      title: title || sourceName || 'Source',
    })
  }
  return clean
}

function buildDuplicateFingerprint({ callerKey, rating, reason, questionSummary, answerExcerpt }) {
  return createHash('sha256')
    .update(`${callerKey || 'anon'}|${rating}|${reason}|${questionSummary}|${answerExcerpt}`)
    .digest('hex')
}

export function toFirestoreFeedbackDoc(item) {
  return {
    id: item.id,
    rating: item.rating,
    reason: item.reason || null,
    comment: item.comment || null,
    question_summary: item.question_summary || null,
    answer_excerpt: item.answer_excerpt || null,
    language: item.language || 'en',
    detected_language: item.detected_language || null,
    category: item.category || 'general',
    authority: item.authority || null,
    confidence: item.confidence || 'none',
    evidence_level: item.evidence_level || null,
    source_refs: Array.isArray(item.source_refs) ? item.source_refs.slice(0, 5) : [],
    status: item.status || 'open',
    reviewed_by: item.reviewed_by || null,
    reviewed_at: item.reviewed_at || null,
    review_note: item.review_note || null,
    created_at: item.created_at,
    expires_at: item.expires_at,
  }
}

/**
 * Records privacy-sanitized community feedback via Express API (never direct anonymous Firestore writes).
 * Feedback never modifies approved knowledge directly; it enters admin review with explicit sync status.
 */
export async function recordCommunityFeedback(
  payload = {},
  { callerKey = 'anonymous', nowMs = Date.now(), dbOverride = null } = {},
) {
  pruneState(nowMs)

  // Honeypot anti-bot field check (silent-bot trap rejected safely without storing)
  if (str(payload?.website, { max: 40 }) || str(payload?.hp_field, { max: 40 })) {
    throw new AppError('Feedback submission could not be accepted.', { status: 400, code: 'INVALID_FEEDBACK' })
  }

  const rawReason = oneOf(str(payload?.reason, { max: 40 }), FEEDBACK_REASONS, null)
  let rating = oneOf(str(payload?.rating, { max: 20 }), FEEDBACK_RATINGS, null)
  if (!rating && rawReason) {
    rating = PROBLEM_REASONS.has(rawReason) ? 'not_helpful' : 'helpful'
  }
  if (!rating) {
    throw new AppError('Choose Helpful or Not helpful before submitting feedback.', {
      status: 400,
      code: 'INVALID_FEEDBACK_RATING',
    })
  }
  const reason = rawReason || (rating === 'helpful' ? 'helpful' : 'not_helpful')
  if (PROBLEM_REASONS.has(reason)) rating = 'not_helpful'

  const comment = sanitizeAnalyticsQuestion(payload?.comment || '').slice(0, 400) || null
  const questionSummary = sanitizeAnalyticsQuestion(payload?.question || payload?.question_summary || '').slice(0, 240) || null
  const answerExcerpt = sanitizeAnalyticsQuestion(payload?.answer_excerpt || '').slice(0, 240) || null

  const fingerprint = buildDuplicateFingerprint({
    callerKey,
    rating,
    reason,
    questionSummary: questionSummary || '',
    answerExcerpt: answerExcerpt || '',
  })
  const previousAt = state.recentFingerprints.get(fingerprint)
  if (previousAt && nowMs - previousAt < DUPLICATE_WINDOW_MS) {
    throw new AppError('You already shared feedback for this answer. Thank you for helping!', {
      status: 429,
      code: 'DUPLICATE_FEEDBACK',
    })
  }
  state.recentFingerprints.set(fingerprint, nowMs)

  const language = oneOf(str(payload?.language, { max: 20 }), LANGUAGES, 'en')
  const detectedLanguage = oneOf(str(payload?.detected_language, { max: 20 }), LANGUAGES, null)
  const category = oneOf(str(payload?.category, { max: 60 }), CATEGORIES, 'general')
  const authority = oneOf(str(payload?.authority, { max: 30 }).toLowerCase(), AUTHORITIES, null)
  const confidence = oneOf(str(payload?.confidence, { max: 20 }), ['high', 'medium', 'low', 'none'], 'none')
  const evidenceLevel = str(payload?.evidence_level, { max: 40 }) || null
  const sourceRefs = normalizeSourceRefs(payload?.source_refs)

  const createdAt = new Date(nowMs).toISOString()
  const expiresAt = new Date(nowMs + RETENTION_MS).toISOString()
  const id = `fb_${randomUUID().replace(/-/g, '').slice(0, 20)}`

  const record = {
    id,
    rating,
    reason,
    comment,
    question_summary: questionSummary,
    answer_excerpt: answerExcerpt,
    language,
    detected_language: detectedLanguage,
    category,
    authority,
    confidence,
    evidence_level: evidenceLevel,
    source_refs: sourceRefs,
    status: 'open',
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: createdAt,
    expires_at: expiresAt,
    synced_to_firestore: false,
    storage_source: 'memory_only',
  }

  state.items.push(record)

  try {
    const db = dbOverride || (await getKnowledgeDb())
    if (db) {
      await db.collection(FEEDBACK_COLLECTION).doc(id).set(toFirestoreFeedbackDoc(record))
      record.synced_to_firestore = true
      record.storage_source = 'firestore'
    }
  } catch (err) {
    logger.warn('feedback_firestore_write_skipped', { code: err?.code || 'UNAVAILABLE' })
  }

  return {
    id: record.id,
    rating: record.rating,
    reason: record.reason,
    status: record.status,
    synced_to_firestore: record.synced_to_firestore,
    storage_source: record.storage_source,
    created_at: record.created_at,
  }
}

export async function listCommunityFeedback({ persistedItems = [], nowMs = Date.now(), dbOverride = null } = {}) {
  pruneState(nowMs)
  const byId = new Map(state.items.map((item) => [item.id, item]))

  for (const raw of persistedItems || []) {
    if (!raw || !raw.id) continue
    byId.set(raw.id, { ...raw, synced_to_firestore: true, storage_source: 'firestore' })
  }

  try {
    const db = dbOverride || (await getKnowledgeDb())
    if (db) {
      const snap = await db.collection(FEEDBACK_COLLECTION).limit(300).get()
      for (const d of snap.docs) {
        const data = d.data()
        byId.set(d.id, { id: d.id, ...data, synced_to_firestore: true, storage_source: 'firestore' })
      }
    }
  } catch {
    // Starter Tier / memory-only fallback
  }

  const valid = [...byId.values()]
    .filter((item) => {
      const exp = Date.parse(item.expires_at || '')
      return !Number.isFinite(exp) || exp > nowMs
    })
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))

  let memoryOnly = 0
  let firestoreSynced = 0
  for (const item of valid) {
    if (item.storage_source === 'firestore' || item.synced_to_firestore === true) firestoreSynced += 1
    else memoryOnly += 1
  }

  const unsyncedCount = state.items.filter((item) => !item.synced_to_firestore).length
  const mode =
    valid.length === 0
      ? 'idle'
      : firestoreSynced > 0 && memoryOnly > 0
        ? 'hybrid_firestore_and_memory'
        : firestoreSynced > 0
          ? 'firestore_persisted'
          : 'temporary_server_memory'

  return {
    retention_days: RETENTION_DAYS,
    feedback_status: {
      mode,
      memory_only_items: memoryOnly,
      firestore_synced_items: firestoreSynced,
      unsynced_items: unsyncedCount,
      overflow_discarded_unsynced: state.overflowDiscardedUnsynced,
      anonymous_firestore_writes_blocked: true,
      note:
        unsyncedCount > 0
          ? `${unsyncedCount} feedback item(s) are held in temporary server memory pending admin Firestore sync.`
          : firestoreSynced > 0
            ? 'All visible community feedback items are persisted in admin-only Firestore (90-day retention).'
            : 'No community feedback recorded yet. Anonymous Firestore writes remain blocked.',
    },
    items: valid.slice(0, 200),
  }
}

export function getUnsyncedFeedbackPayload(nowMs = Date.now()) {
  pruneState(nowMs)
  const unsynced = state.items
    .filter((item) => !item.synced_to_firestore)
    .slice(0, 100)
    .map((item) => toFirestoreFeedbackDoc(item))
  return {
    retention_days: RETENTION_DAYS,
    count: unsynced.length,
    overflow_discarded_unsynced: state.overflowDiscardedUnsynced,
    items: unsynced,
  }
}

export function markFeedbackSynced(feedbackIds = []) {
  const idSet = new Set(Array.isArray(feedbackIds) ? feedbackIds.map((x) => String(x)) : [])
  let marked = 0
  for (const item of state.items) {
    if (idSet.has(item.id) && !item.synced_to_firestore) {
      item.synced_to_firestore = true
      item.storage_source = 'firestore'
      marked += 1
    }
  }
  return { marked, remaining_unsynced: state.items.filter((i) => !i.synced_to_firestore).length }
}

export async function updateFeedbackStatus(
  feedbackId,
  { status = 'reviewed', note = '', actorUid = 'admin', dbOverride = null } = {},
) {
  if (!SAFE_ID.test(feedbackId)) {
    throw new AppError('Invalid feedback ID.', { status: 400, code: 'INVALID_FEEDBACK_ID' })
  }
  const cleanStatus = oneOf(status, FEEDBACK_STATUSES, null)
  if (!cleanStatus) {
    throw new AppError(`Status must be one of: ${FEEDBACK_STATUSES.join(', ')}.`, {
      status: 400,
      code: 'INVALID_FEEDBACK_STATUS',
    })
  }

  const now = new Date().toISOString()
  const cleanNote = sanitizeAnalyticsQuestion(note || '').slice(0, 400) || null
  const memItem = state.items.find((i) => i.id === feedbackId)
  if (memItem) {
    memItem.status = cleanStatus
    memItem.reviewed_by = actorUid
    memItem.reviewed_at = now
    memItem.review_note = cleanNote
    try {
      const db = dbOverride || (await getKnowledgeDb())
      if (db && memItem.synced_to_firestore) {
        await db.collection(FEEDBACK_COLLECTION).doc(feedbackId).update({
          status: cleanStatus,
          reviewed_by: actorUid,
          reviewed_at: now,
          review_note: cleanNote,
        })
      }
    } catch {
      // Starter Tier falls back to client SDK update
    }
    return memItem
  }

  const db = dbOverride || (await getKnowledgeDb())
  if (db) {
    const ref = db.collection(FEEDBACK_COLLECTION).doc(feedbackId)
    const docSnap = await ref.get()
    if (docSnap.exists) {
      const patch = {
        status: cleanStatus,
        reviewed_by: actorUid,
        reviewed_at: now,
        review_note: cleanNote,
      }
      await ref.update(patch)
      return { id: docSnap.id, ...docSnap.data(), ...patch, synced_to_firestore: true, storage_source: 'firestore' }
    }
  }

  throw new AppError('Community feedback item not found.', { status: 404, code: 'FEEDBACK_NOT_FOUND' })
}

export async function cleanupExpiredFeedback(nowMs = Date.now(), { dbOverride = null } = {}) {
  const before = state.items.length
  pruneState(nowMs)
  const memoryRemoved = before - state.items.length
  const cutoffIso = new Date(nowMs).toISOString()
  let firestoreDeleted = 0

  try {
    const db = dbOverride || (await getKnowledgeDb())
    if (db) {
      const snap = await db.collection(FEEDBACK_COLLECTION).where('expires_at', '<=', cutoffIso).limit(200).get()
      if (!snap.empty) {
        const batch = db.batch()
        snap.docs.forEach((d) => batch.delete(d.ref))
        await batch.commit()
        firestoreDeleted = snap.size
      }
    }
  } catch {
    // Starter Tier falls back to admin client cleanup
  }

  return { cutoff_iso: cutoffIso, memory_removed: memoryRemoved, firestore_deleted: firestoreDeleted }
}
