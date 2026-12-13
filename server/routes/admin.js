import { Router } from 'express'
import { adminEmails, adminUids, requireAdmin, requireAuth } from '../middleware/requireAuth.js'
import { AppError, asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import {
  AUTHORITIES,
  DOC_ID,
  LANGUAGES,
  QUALITY_STATUSES,
  REVIEW_STATUSES,
  SAFE_ID,
  TRANSLATION_LANGUAGES,
  TRANSLATION_REVIEW_STATUSES,
  bool,
  int,
  oneOf,
  str,
} from '../lib/validate.js'
import { recentErrors } from '../lib/logger.js'
import {
  bulkReview,
  diagnose,
  knowledgeStats,
  listByStatus,
  loadLibrarySnapshot,
  markQualityReviewed,
  reindexApproved,
  saveChunkTranslation,
  updateChunkTranslationReview,
  updateReviewMetadata,
  updateReviewStatus,
} from '../services/knowledgeStore.js'
import { analyzeLibraryQuality } from '../services/qualityService.js'
import { applyTranslationReview, generateMachineTranslation } from '../services/translationService.js'
import { computeCoverageReport } from '../services/coverageService.js'
import {
  cleanupExpiredTelemetry,
  getAnalyticsSummary,
  getUnsyncedTelemetryPayload,
  markTelemetrySynced,
  resolveLowConfidenceQueueItem,
} from '../services/analyticsService.js'
import {
  cleanupExpiredFeedback,
  getUnsyncedFeedbackPayload,
  markFeedbackSynced,
  updateFeedbackStatus,
} from '../services/feedbackService.js'
import { getCommunityInsightsReport } from '../services/insightsService.js'
import {
  buildBackupBundle,
  executeNonDestructiveRestore,
  validateBackupRestoreDryRun,
} from '../services/backupService.js'
import { buildAdminResourceReport } from '../services/resourceMonitor.js'
import { audit, listAudit } from '../services/audit.js'
import { getAdminAuth, isFirebaseConfigured } from '../services/firebaseAdmin.js'
import { embedTexts, embeddingInfo, embeddingsConfigured } from '../services/embeddings.js'
import { hasGeminiApiKey } from '../lib/geminiKeys.js'

/** Administration API. Every route requires a verified Firebase token AND membership of ALIPUR_ADMIN_UIDS. */
export const adminRouter = Router()
adminRouter.use(requireAuth, requireAdmin)
adminRouter.use(createRateLimiter({ windowMs: 60_000, max: 120, key: (req) => req.user?.uid || req.ip, message: 'Too many admin requests. Please slow down.', code: 'RATE_LIMITED' }))

adminRouter.get('/me', (req, res) => res.json({ uid: req.user.uid, email: req.user.email || null, role: 'knowledge_admin' }))

adminRouter.get('/stats', asyncHandler(async (_req, res) => {
  const config = {
    firebase_admin: isFirebaseConfigured(),
    admins_configured: adminUids().length + adminEmails().length,
    gemini: hasGeminiApiKey(),
    embeddings: embeddingsConfigured(),
    independent_ingestion: true,
    csp_mode: process.env.CSP_MODE || 'report-only',
  }
  let knowledge = null, knowledge_error = null
  try { knowledge = await knowledgeStats() } catch (error) { knowledge_error = error.message }
  res.json({ config, knowledge, knowledge_error })
}))

adminRouter.get('/review', asyncHandler(async (req, res) => {
  const status = oneOf(req.query?.status, REVIEW_STATUSES, 'pending')
  const authority = oneOf(str(req.query?.authority, { max: 20 }), AUTHORITIES, null)
  const language = oneOf(str(req.query?.language, { max: 20 }), LANGUAGES, null)
  const sourceId = SAFE_ID.test(String(req.query?.source_id || '')) ? String(req.query.source_id) : null
  const extractionStatus = oneOf(str(req.query?.extraction_status, { max: 20 }), ['extracted', 'failed', 'skipped', 'archived'], null)
  const qualityStatus = oneOf(str(req.query?.quality_status, { max: 30 }), QUALITY_STATUSES, null)
  const dateFrom = str(req.query?.date_from, { max: 40 }) || null
  const dateTo = str(req.query?.date_to, { max: 40 }) || null

  const items = await listByStatus(status, {
    limit: int(Number(req.query?.limit), 80, 1, 150),
    category: str(req.query?.category, { max: 60 }) || null,
    authority,
    language,
    source_id: sourceId,
    extraction_status: extractionStatus,
    quality_status: qualityStatus,
    date_from: dateFrom,
    date_to: dateTo,
  })
  res.json({ status, count: items.length, items })
}))

adminRouter.patch('/review/:id', asyncHandler(async (req, res) => {
  if (req.body?.metadata && typeof req.body.metadata === 'object') {
    const edited = await updateReviewMetadata(req.params.id, req.body.metadata, req.user.uid)
    await audit({ actor: req.user.uid, action: 'review_metadata_edit', target: edited.id })
    return res.json({ success: true, ...edited })
  }
  const result = await updateReviewStatus(req.params.id, req.body?.status, req.user.uid, str(req.body?.note, { max: 1000 }), str(req.body?.rights_basis, { max: 60 }))
  await audit({ actor: req.user.uid, action: `review_${result.review_status}`, target: result.id })
  res.json({ success: true, ...result })
}))

adminRouter.post('/review/bulk', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => typeof id === 'string').slice(0, 50) : []
  if (!ids.length) throw new AppError('Select at least one record.', { status: 400, code: 'IDS_REQUIRED' })
  const status = oneOf(req.body?.status, REVIEW_STATUSES, null)
  if (!status) throw new AppError('Status must be approved, rejected, pending, or archived.', { status: 400, code: 'INVALID_STATUS' })
  const result = await bulkReview(ids, status, req.user.uid, str(req.body?.note, { max: 1000 }), str(req.body?.rights_basis, { max: 60 }))
  await audit({ actor: req.user.uid, action: `bulk_${status}`, target: `${ids.length} records`, detail: { updated: result.updated, failed: result.failed.length } })
  res.json({ success: true, ...result })
}))

/* ── Phase 5B: Knowledge Quality Checks ── */

adminRouter.get('/quality', asyncHandler(async (_req, res) => {
  const snapshot = await loadLibrarySnapshot()
  res.json({ success: true, ...analyzeLibraryQuality(snapshot) })
}))

adminRouter.post('/quality/mark-reviewed', asyncHandler(async (req, res) => {
  const targetType = oneOf(req.body?.target_type, ['document', 'chunk'], 'chunk')
  const id = str(req.body?.id, { max: 128 })
  const qualityStatus = oneOf(req.body?.quality_status, QUALITY_STATUSES, 'Good')
  const issues = Array.isArray(req.body?.issues) ? req.body.issues : []
  const note = str(req.body?.note, { max: 1000 })

  if (req.body?.prepare_only === true) {
    if (targetType === 'document' && !SAFE_ID.test(id)) throw new AppError('Invalid document_id.', { status: 400, code: 'INVALID_DOCUMENT_ID' })
    if (targetType === 'chunk' && !DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
    const nowIso = new Date().toISOString()
    return res.json({
      success: true,
      prepared: true,
      target_type: targetType,
      id,
      patch: {
        quality_status: qualityStatus,
        quality_issues: issues.slice(0, 20).map((i) => (typeof i === 'string' ? i.slice(0, 80) : str(i?.code || '', { max: 80 }))).filter(Boolean),
        quality_reviewed_by: req.user.uid,
        quality_reviewed_at: nowIso,
      },
    })
  }

  const updated = await markQualityReviewed({ targetType, id, qualityStatus, issues, actorUid: req.user.uid, note })
  await audit({ actor: req.user.uid, action: 'quality_mark_reviewed', target: id, detail: { target_type: targetType, quality_status: qualityStatus } })
  res.json({ success: true, ...updated })
}))

/* ── Phase 5C: Translation Quality & Language Intelligence ── */

adminRouter.post('/translate', createRateLimiter({ windowMs: 60_000, max: 20, key: (req) => req.user?.uid, message: 'Too many translation requests. Please wait a minute.', code: 'RATE_LIMITED' }), asyncHandler(async (req, res) => {
  const id = str(req.body?.id, { max: 128 })
  const targetLanguage = oneOf(req.body?.target_language, TRANSLATION_LANGUAGES, null)
  if (!targetLanguage) throw new AppError(`Choose a target language: ${TRANSLATION_LANGUAGES.join(', ')}.`, { status: 400, code: 'INVALID_TRANSLATION_LANGUAGE' })

  const prepareOnly = req.body?.prepare_only === true
  const text = str(req.body?.text, { max: 12000 })
  const originalLanguage = oneOf(req.body?.original_language, LANGUAGES, str(req.body?.original_language, { max: 40 }) || null)
  const category = str(req.body?.category, { max: 80 }) || 'general'
  const authority = oneOf(str(req.body?.authority, { max: 40 }).toLowerCase(), AUTHORITIES, null)

  if (!text) throw new AppError('Provide chunk text to translate.', { status: 400, code: 'SOURCE_TEXT_REQUIRED' })

  const entry = await generateMachineTranslation({
    text,
    targetLanguage,
    originalLanguage,
    category,
    authority,
    actorUid: req.user.uid,
  })

  if (prepareOnly) {
    return res.json({
      success: true,
      prepared: true,
      id,
      original_language: originalLanguage,
      translation: entry,
    })
  }

  if (!DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
  const saved = await saveChunkTranslation({ id, translationEntry: entry })
  await audit({ actor: req.user.uid, action: 'translation_generate', target: id, detail: { target_language: targetLanguage, model: entry.model } })
  res.json({ success: true, translation: entry, ...saved })
}))

adminRouter.patch('/translate/:id', asyncHandler(async (req, res) => {
  const id = req.params.id
  if (!DOC_ID.test(id)) throw new AppError('Invalid knowledge record ID.', { status: 400, code: 'INVALID_RECORD_ID' })
  const targetLanguage = oneOf(req.body?.target_language, TRANSLATION_LANGUAGES, null)
  const status = oneOf(req.body?.status, TRANSLATION_REVIEW_STATUSES, null)
  const note = str(req.body?.note, { max: 500 })
  const editedText = req.body?.edited_text !== undefined ? str(req.body.edited_text, { max: 12000 }) : null

  if (!targetLanguage || !status) {
    throw new AppError('Provide target_language and review status (approved, rejected, needs_review).', { status: 400, code: 'INVALID_TRANSLATION_REVIEW' })
  }

  if (req.body?.prepare_only === true) {
    const existingTranslations = req.body?.existing_translations && typeof req.body.existing_translations === 'object' ? req.body.existing_translations : {}
    const translations = applyTranslationReview(existingTranslations, {
      targetLanguage,
      status,
      reviewerUid: req.user.uid,
      note,
      editedText,
    })
    return res.json({ success: true, prepared: true, id, translations })
  }

  const saved = await updateChunkTranslationReview({
    id,
    targetLanguage,
    status,
    reviewerUid: req.user.uid,
    note,
    editedText,
  })
  await audit({ actor: req.user.uid, action: `translation_${status}`, target: id, detail: { target_language: targetLanguage } })
  res.json({ success: true, ...saved })
}))

/* ── Phase 5D: Knowledge Coverage Dashboard ── */

adminRouter.get('/coverage', asyncHandler(async (_req, res) => {
  const snapshot = await loadLibrarySnapshot()
  res.json({ success: true, ...computeCoverageReport(snapshot) })
}))

/* ── Phase 5E: Retrieval Analytics & Low-Confidence Queue ── */

adminRouter.get('/analytics', asyncHandler(async (_req, res) => {
  const summary = await getAnalyticsSummary()
  res.json({ success: true, ...summary })
}))

adminRouter.post('/analytics/summarize', asyncHandler(async (req, res) => {
  const persisted = Array.isArray(req.body?.persisted_events) ? req.body.persisted_events.slice(0, 400) : []
  const summary = await getAnalyticsSummary({ persistedEvents: persisted })
  res.json({ success: true, ...summary })
}))

adminRouter.get('/analytics/unsynced', (_req, res) => {
  res.json({ success: true, ...getUnsyncedTelemetryPayload() })
})

adminRouter.post('/analytics/mark-synced', (req, res) => {
  const eventIds = Array.isArray(req.body?.event_ids) ? req.body.event_ids.slice(0, 200) : []
  res.json({ success: true, ...markTelemetrySynced(eventIds) })
})

adminRouter.post('/analytics/cleanup', asyncHandler(async (req, res) => {
  const result = await cleanupExpiredTelemetry()
  await audit({ actor: req.user.uid, action: 'telemetry_cleanup', detail: result })
  res.json({ success: true, ...result })
}))

adminRouter.patch('/analytics/queue/:id', asyncHandler(async (req, res) => {
  const item = await resolveLowConfidenceQueueItem(req.params.id, {
    status: str(req.body?.status, { max: 40 }) || 'reviewed',
    note: str(req.body?.note, { max: 500 }),
    actorUid: req.user.uid,
  })
  await audit({ actor: req.user.uid, action: `low_confidence_${item.status}`, target: item.id })
  res.json({ success: true, item })
}))

/* ── Phase 7: Community Insights, Knowledge Gaps & Admin Feedback Triage ── */

adminRouter.get('/insights', asyncHandler(async (_req, res) => {
  const report = await getCommunityInsightsReport()
  res.json({ success: true, ...report })
}))

adminRouter.post('/insights/summarize', asyncHandler(async (req, res) => {
  const snapshot = req.body?.snapshot && typeof req.body.snapshot === 'object' ? req.body.snapshot : null
  const persistedEvents = Array.isArray(req.body?.persisted_events) ? req.body.persisted_events.slice(0, 400) : []
  const persistedFeedback = Array.isArray(req.body?.persisted_feedback) ? req.body.persisted_feedback.slice(0, 400) : []
  const report = await getCommunityInsightsReport({ snapshot, persistedEvents, persistedFeedback })
  res.json({ success: true, ...report })
}))

adminRouter.get('/feedback/unsynced', (_req, res) => {
  res.json({ success: true, ...getUnsyncedFeedbackPayload() })
})

adminRouter.post('/feedback/mark-synced', (req, res) => {
  const feedbackIds = Array.isArray(req.body?.feedback_ids) ? req.body.feedback_ids.slice(0, 200) : []
  res.json({ success: true, ...markFeedbackSynced(feedbackIds) })
})

adminRouter.post('/feedback/cleanup', asyncHandler(async (req, res) => {
  const result = await cleanupExpiredFeedback()
  await audit({ actor: req.user.uid, action: 'feedback_cleanup', detail: result })
  res.json({ success: true, ...result })
}))

adminRouter.patch('/feedback/:id', asyncHandler(async (req, res) => {
  const item = await updateFeedbackStatus(req.params.id, {
    status: str(req.body?.status, { max: 40 }) || 'reviewed',
    note: str(req.body?.note, { max: 400 }),
    actorUid: req.user.uid,
  })
  await audit({ actor: req.user.uid, action: `feedback_${item.status}`, target: item.id })
  res.json({ success: true, item })
}))

/* ── Phase 6: Free-Tier Resource Monitoring & Non-Destructive Backup/Restore ── */

adminRouter.get('/resources', asyncHandler(async (req, res) => {
  const probeModels = req.query?.probe === 'true'
  const report = await buildAdminResourceReport({ probeModels })
  res.json({ success: true, ...report })
}))

adminRouter.get('/backup/export', asyncHandler(async (req, res) => {
  const includeEmbeddings = bool(req.query?.include_embeddings, false)
  const snapshot = await loadLibrarySnapshot()
  const bundle = buildBackupBundle({ ...snapshot, includeEmbeddings })
  await audit({ actor: req.user.uid, action: 'backup_export', detail: bundle.counts })
  res.json({ success: true, bundle })
}))

adminRouter.post('/backup/export', asyncHandler(async (req, res) => {
  const includeEmbeddings = bool(req.body?.include_embeddings, false)
  const bundle = buildBackupBundle({
    sources: Array.isArray(req.body?.sources) ? req.body.sources : [],
    documents: Array.isArray(req.body?.documents) ? req.body.documents : [],
    chunks: Array.isArray(req.body?.chunks) ? req.body.chunks : [],
    jobs: Array.isArray(req.body?.jobs) ? req.body.jobs : [],
    includeEmbeddings,
  })
  await audit({ actor: req.user.uid, action: 'backup_export', detail: bundle.counts })
  res.json({ success: true, bundle })
}))

adminRouter.post('/backup/restore/dry-run', asyncHandler(async (req, res) => {
  const bundle = req.body?.bundle ?? req.body
  let existingSources = Array.isArray(req.body?.existing?.sources) ? req.body.existing.sources : null
  let existingDocuments = Array.isArray(req.body?.existing?.documents) ? req.body.existing.documents : null
  let existingChunks = Array.isArray(req.body?.existing?.chunks) ? req.body.existing.chunks : null

  if (!existingSources || !existingDocuments || !existingChunks) {
    const snapshot = await loadLibrarySnapshot()
    existingSources = snapshot.sources
    existingDocuments = snapshot.documents
    existingChunks = snapshot.chunks
  }

  const preview = validateBackupRestoreDryRun({
    bundle,
    existingSources,
    existingDocuments,
    existingChunks,
  })
  const includePlan = bool(req.body?.include_plan, false)
  res.json({
    success: true,
    dry_run: preview.dry_run,
    valid: preview.valid,
    non_destructive_guarantee: preview.non_destructive_guarantee,
    security_guarantee: preview.security_guarantee,
    restored_chunk_policy: preview.restored_chunk_policy,
    preview: preview.preview,
    total_to_insert: preview.total_to_insert,
    warnings: preview.warnings,
    ...(includePlan ? { plan: preview.plan } : {}),
  })
}))

adminRouter.post('/backup/restore', asyncHandler(async (req, res) => {
  if (req.body?.confirm_dry_run !== true) {
    throw new AppError('Run and confirm a dry-run preview first (confirm_dry_run: true).', { status: 400, code: 'DRY_RUN_CONFIRMATION_REQUIRED' })
  }
  const bundle = req.body?.bundle
  const prepareOnly = req.body?.prepare_only === true
  const result = await executeNonDestructiveRestore({ bundle, prepareOnly })
  if (!prepareOnly) {
    await audit({ actor: req.user.uid, action: 'backup_restore', detail: result.restored })
  }
  res.json({ success: true, ...result })
}))

adminRouter.post('/reindex', createRateLimiter({ windowMs: 60_000, max: 3, key: (req) => req.user?.uid, message: 'Reindexing was just requested. Please wait a minute.', code: 'RATE_LIMITED' }), asyncHandler(async (req, res) => {
  const summary = await reindexApproved({ force: bool(req.body?.force, false) })
  await audit({ actor: req.user.uid, action: 'reindex', detail: { embedded: summary.embedded, failed: summary.failed_count, force: bool(req.body?.force, false) } })
  res.json({ success: true, ...summary })
}))

adminRouter.post('/embed', asyncHandler(async (req, res) => {
  if (!embeddingsConfigured()) throw new AppError('Embeddings are not configured. Add GEMINI_API_KEY to the server secrets.', { status: 503, code: 'EMBEDDINGS_NOT_CONFIGURED' })
  const taskType = oneOf(req.body?.task_type, ['RETRIEVAL_DOCUMENT', 'RETRIEVAL_QUERY'], 'RETRIEVAL_DOCUMENT')
  const texts = Array.isArray(req.body?.texts) ? req.body.texts.map((t) => str(t, { max: 3000 })).filter(Boolean).slice(0, 32) : []
  if (!texts.length) throw new AppError('Provide at least one text to embed.', { status: 400, code: 'TEXTS_REQUIRED' })
  const vectors = await embedTexts(texts, taskType)
  res.json({ ...embeddingInfo(), vectors })
}))

adminRouter.post('/diagnose', asyncHandler(async (req, res) => {
  const query = str(req.body?.query, { max: 500 })
  if (!query) throw new AppError('Type a question to test.', { status: 400, code: 'QUERY_REQUIRED' })
  const authority = oneOf(str(req.body?.authority, { max: 20 }).toLowerCase(), AUTHORITIES, null)
  res.json(await diagnose(query, { authority, category: str(req.body?.category, { max: 60 }) || null }))
}))

adminRouter.get('/users', asyncHandler(async (req, res) => {
  const auth = await getAdminAuth()
  if (!auth) throw new AppError('Authentication is not configured on the server.', { status: 503, code: 'AUTH_NOT_CONFIGURED' })
  const admins = new Set(adminUids())
  try {
    const page = await auth.listUsers(50, str(req.query?.pageToken, { max: 2000 }) || undefined)
    res.json({
      supported: true,
      next_page_token: page.pageToken || null,
      users: page.users.map((u) => ({
        uid: u.uid, email: u.email || null, provider: u.providerData?.[0]?.providerId || 'unknown', disabled: Boolean(u.disabled),
        created_at: u.metadata?.creationTime || null, last_sign_in: u.metadata?.lastSignInTime || null, is_admin: admins.has(u.uid),
      })),
    })
  } catch (error) {
    const code = String(error?.code || '')
    const msg = String(error?.message || '')
    if (code.startsWith('auth/') || /PERMISSION_DENIED|SERVICE_DISABLED|insufficient/i.test(msg)) {
      return res.json({
        supported: false,
        note: 'User directory management requires Firebase Admin IAM permissions (not available on Starter Tier).',
        next_page_token: null,
        users: [],
      })
    }
    throw error
  }
}))

adminRouter.patch('/users/:uid', asyncHandler(async (req, res) => {
  const uid = req.params.uid
  if (!/^[\w-]{1,128}$/.test(uid)) throw new AppError('Invalid user id.', { status: 400, code: 'INVALID_UID' })
  if (typeof req.body?.disabled !== 'boolean') throw new AppError('Provide { disabled: true | false }.', { status: 400, code: 'INVALID_BODY' })
  if (uid === req.user.uid || adminUids().includes(uid)) throw new AppError('Administrator accounts cannot be disabled here.', { status: 400, code: 'ADMIN_PROTECTED' })
  const auth = await getAdminAuth()
  if (!auth) throw new AppError('Authentication is not configured on the server.', { status: 503, code: 'AUTH_NOT_CONFIGURED' })
  try {
    await auth.updateUser(uid, { disabled: req.body.disabled })
  } catch (error) {
    const code = String(error?.code || '')
    const msg = String(error?.message || '')
    if (code.startsWith('auth/') || /PERMISSION_DENIED|SERVICE_DISABLED|insufficient/i.test(msg)) {
      throw new AppError('User account updates require Firebase Admin IAM permissions (not available on Starter Tier).', { status: 503, code: 'ADMIN_IAM_UNAVAILABLE' })
    }
    throw error
  }
  await audit({ actor: req.user.uid, action: req.body.disabled ? 'user_disabled' : 'user_enabled', target: uid })
  res.json({ success: true, uid, disabled: req.body.disabled })
}))

adminRouter.get('/errors', (_req, res) => res.json({ note: 'Held in server memory; cleared when the server restarts.', errors: recentErrors() }))
adminRouter.get('/audit', asyncHandler(async (req, res) => res.json({ events: await listAudit(int(Number(req.query?.limit), 50, 1, 200)) })))
