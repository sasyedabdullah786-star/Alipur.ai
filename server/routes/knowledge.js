import { Router } from 'express'
import { requireAdmin, requireAuth } from '../middleware/requireAuth.js'
import {
  invalidateKnowledgeCache,
  listPendingReview,
  loadLibrarySnapshot,
  retrieveApproved,
  updateReviewStatus,
} from '../services/knowledgeStore.js'
import {
  CANDIDATE_SOURCES,
  archiveSource,
  buildSourceRecord,
  createSource,
  deleteSource,
  getDocumentWithChunks,
  getSource,
  getSourceHistory,
  listDocuments,
  listIngestionJobs,
  listSources,
  registerCandidateSource,
  summarizeSourcesIntelligence,
  updateSource,
  verifySource,
  verifySourceRecord,
} from '../services/sourceRegistry.js'
import { ingestTarget, previewTarget, reprocessDocument } from '../services/ingestionService.js'
import { audit } from '../services/audit.js'
import { AppError, asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import {
  AUTHORITIES,
  CATEGORIES,
  SAFE_ID,
  SOURCE_TYPES,
  bool,
  httpsUrl,
  int,
  oneOf,
  str,
} from '../lib/validate.js'

export const knowledgeRouter = Router()

const byUser = (req) => req.user?.uid || req.ip
const previewLimit = createRateLimiter({ windowMs: 60_000, max: 30, key: byUser, message: 'Too many preview requests. Please wait a minute.', code: 'RATE_LIMITED' })
const ingestLimit = createRateLimiter({ windowMs: 60_000, max: 10, key: byUser, message: 'Too many imports. Please wait a minute.', code: 'RATE_LIMITED' })
const retrieveLimit = createRateLimiter({ windowMs: 60_000, max: 30, message: 'Too many searches. Please wait a minute.', code: 'RATE_LIMITED' })

const adminOnly = [requireAuth, requireAdmin]

knowledgeRouter.get('/status', ...adminOnly, (_req, res) => {
  res.json({
    configured: true,
    provider: 'Alipur AI Independent Ingestion Engine',
    engines: ['safeFetch', 'htmlExtractor', 'feedDiscovery', 'pdfExtractor', 'chunker'],
    categories: CATEGORIES,
    source_types: SOURCE_TYPES,
    note: 'Uses independent SSRF-safe fetching and extraction. Imported items remain pending until human approval.',
  })
})

knowledgeRouter.get('/admin/check', ...adminOnly, (req, res) => {
  res.json({ success: true, role: 'knowledge_admin', uid: req.user.uid, email: req.user.email || null })
})

/* ── Source Registry ── */

knowledgeRouter.get('/sources/candidates', ...adminOnly, (_req, res) => {
  res.json({ count: CANDIDATE_SOURCES.length, candidates: CANDIDATE_SOURCES })
})

knowledgeRouter.get('/sources/intelligence', ...adminOnly, asyncHandler(async (_req, res) => {
  const { sources, documents, chunks, jobs } = await loadLibrarySnapshot()
  res.json({ success: true, ...summarizeSourcesIntelligence({ sources, documents, chunks, jobs }) })
}))

knowledgeRouter.get('/sources', ...adminOnly, asyncHandler(async (req, res) => {
  const category = oneOf(str(req.query?.category, { max: 60 }), CATEGORIES, null)
  const verificationStatus = str(req.query?.verification_status, { max: 40 }) || null
  const includeArchived = req.query?.includeArchived === 'true'
  const items = await listSources({ category, verification_status: verificationStatus, includeArchived })
  res.json({ count: items.length, items, candidates: CANDIDATE_SOURCES })
}))

knowledgeRouter.post('/sources', ...adminOnly, asyncHandler(async (req, res) => {
  if (req.body?.prepare_only === true) {
    const candidateId = str(req.body?.candidate_id, { max: 128 })
    const input = candidateId
      ? CANDIDATE_SOURCES.find((c) => c.source_id === candidateId)
      : req.body
    if (!input) throw new AppError('Candidate source preset not found.', { status: 404, code: 'CANDIDATE_NOT_FOUND' })
    const source = buildSourceRecord(input)
    return res.json({ success: true, prepared: true, source })
  }

  const candidateId = str(req.body?.candidate_id, { max: 128 })
  const source = candidateId ? await registerCandidateSource(candidateId) : await createSource(req.body || {})
  await audit({ actor: req.user.uid, action: 'source_create', target: source.source_id, detail: { domain: source.domain, category: source.category } })
  res.status(201).json({ success: true, source })
}))

knowledgeRouter.patch('/sources/:id', ...adminOnly, asyncHandler(async (req, res) => {
  const sourceId = req.params.id
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  if (req.body?.prepare_only === true) {
    const existing = req.body?.existing && typeof req.body.existing === 'object' ? req.body.existing : null
    if (!existing) throw new AppError('Existing source payload is required for prepare_only.', { status: 400, code: 'MISSING_EXISTING' })
    const source = buildSourceRecord(req.body?.patch || req.body, { existing: { ...existing, source_id: sourceId } })
    return res.json({ success: true, prepared: true, source })
  }
  const source = await updateSource(sourceId, req.body || {})
  await audit({ actor: req.user.uid, action: 'source_update', target: sourceId, detail: { enabled: source.enabled, verification_status: source.verification_status } })
  res.json({ success: true, source })
}))

knowledgeRouter.post('/sources/:id/verify', ...adminOnly, asyncHandler(async (req, res) => {
  const sourceId = req.params.id
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  if (req.body?.prepare_only === true) {
    const existing = req.body?.existing && typeof req.body.existing === 'object' ? req.body.existing : null
    if (!existing) throw new AppError('Existing source payload is required for prepare_only verification.', { status: 400, code: 'MISSING_EXISTING' })
    const source = verifySourceRecord({ ...existing, source_id: sourceId }, req.body, req.user.uid)
    return res.json({ success: true, prepared: true, source })
  }
  const source = await verifySource(sourceId, req.body || {}, req.user.uid)
  await audit({
    actor: req.user.uid,
    action: `source_verify_${source.verification_status}`,
    target: sourceId,
    detail: { trust_tier: source.trust_tier, rights_restriction: source.rights_restriction || 'none' },
  })
  res.json({ success: true, source })
}))

knowledgeRouter.post('/sources/:id/archive', ...adminOnly, asyncHandler(async (req, res) => {
  const source = await archiveSource(req.params.id)
  await audit({ actor: req.user.uid, action: 'source_archive', target: source.source_id })
  res.json({ success: true, source })
}))

knowledgeRouter.delete('/sources/:id', ...adminOnly, asyncHandler(async (req, res) => {
  const result = await deleteSource(req.params.id, { force: req.query?.force === 'true' })
  await audit({ actor: req.user.uid, action: 'source_delete', target: req.params.id })
  res.json({ success: true, ...result })
}))

knowledgeRouter.get('/sources/:id/history', ...adminOnly, asyncHandler(async (req, res) => {
  const history = await getSourceHistory(req.params.id)
  res.json({ success: true, ...history })
}))

knowledgeRouter.post('/sources/:id/ingest', ...adminOnly, ingestLimit, asyncHandler(async (req, res) => {
  const sourceId = req.params.id
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  const prepareOnly = req.body?.prepare_only === true
  const source = prepareOnly && req.body?.source && typeof req.body.source === 'object'
    ? buildSourceRecord(req.body.source, { existing: { ...req.body.source, source_id: sourceId } })
    : await getSource(sourceId)

  if (source.verification_status === 'archived' || source.verification_status === 'rejected') {
    throw new AppError('Archived or rejected sources cannot be ingested.', { status: 400, code: 'SOURCE_DISABLED' })
  }
  const isTest = bool(req.body?.test_ingest, false)
  if (!source.enabled && !isTest) {
    throw new AppError('Enable this source or trigger a bounded test ingest first.', { status: 400, code: 'SOURCE_NOT_ENABLED' })
  }

  const maxPages = isTest
    ? int(req.body?.max_pages, 2, 1, 5)
    : int(req.body?.max_pages, source.crawl_policy?.max_pages ?? 10, 1, 20)

  const result = await ingestTarget({
    source,
    url: req.body?.url ? httpsUrl(req.body.url) : source.base_url,
    source_type: req.body?.source_type || source.source_type,
    category: source.category,
    authority: source.authority,
    trigger: isTest ? 'test_ingest' : 'manual_source_ingest',
    actor_uid: req.user.uid,
    max_pages: maxPages,
    prepare_only: prepareOnly,
  })

  if (!prepareOnly) {
    await audit({
      actor: req.user.uid,
      action: isTest ? 'source_test_ingest' : 'source_ingest',
      target: source.source_id,
      detail: {
        run_mode: isTest ? 'test_ingest' : 'full_ingest',
        urls_discovered: result.job?.urls_discovered || 0,
        urls_fetched: result.job?.urls_fetched || 0,
        documents_created: result.ingestion?.documents_created || 0,
        chunks_written: result.ingestion?.chunks_written || 0,
        status: result.job?.status,
      },
    })
  }
  res.json(result)
}))

/* ── Documents & Jobs ── */

knowledgeRouter.get('/jobs', ...adminOnly, asyncHandler(async (req, res) => {
  const sourceId = SAFE_ID.test(String(req.query?.source_id || '')) ? String(req.query.source_id) : null
  const jobs = await listIngestionJobs({ source_id: sourceId, limit: int(Number(req.query?.limit), 40, 1, 100) })
  res.json({ count: jobs.length, jobs })
}))

knowledgeRouter.get('/documents', ...adminOnly, asyncHandler(async (req, res) => {
  const sourceId = SAFE_ID.test(String(req.query?.source_id || '')) ? String(req.query.source_id) : null
  const reviewStatus = str(req.query?.review_status, { max: 40 }) || null
  const documents = await listDocuments({ source_id: sourceId, review_status: reviewStatus, limit: int(Number(req.query?.limit), 60, 1, 150) })
  res.json({ count: documents.length, documents })
}))

knowledgeRouter.get('/documents/:id', ...adminOnly, asyncHandler(async (req, res) => {
  const data = await getDocumentWithChunks(req.params.id)
  res.json({ success: true, ...data })
}))

knowledgeRouter.post('/documents/:id/reprocess', ...adminOnly, ingestLimit, asyncHandler(async (req, res) => {
  const docId = req.params.id
  if (!SAFE_ID.test(docId)) throw new AppError('Invalid document_id.', { status: 400, code: 'INVALID_DOCUMENT_ID' })
  const prepareOnly = req.body?.prepare_only === true
  const documentRecord = prepareOnly && req.body?.document && typeof req.body.document === 'object' ? req.body.document : null
  const result = await reprocessDocument({
    documentId: docId,
    documentRecord,
    actor_uid: req.user.uid,
    prepare_only: prepareOnly,
  })
  if (!prepareOnly) {
    await audit({ actor: req.user.uid, action: 'document_reprocess', target: docId, detail: { chunks_written: result.ingestion?.chunks_written || 0 } })
  }
  res.json(result)
}))

/* ── Independent Extraction Preview & Ad-Hoc Ingest ── */

knowledgeRouter.post('/preview', ...adminOnly, previewLimit, asyncHandler(async (req, res) => {
  const sourceType = oneOf(str(req.body?.source_type, { max: 40 }), SOURCE_TYPES, 'website')
  const rawInput = str(req.body?.url || req.body?.video || req.body?.channel, { max: 1200 })
  if (!rawInput) throw new AppError('Provide a public HTTPS URL (or YouTube video/channel link) to preview.', { status: 400, code: 'URL_REQUIRED' })
  const category = oneOf(str(req.body?.category, { max: 60 }), CATEGORIES, 'general')
  const authority = str(req.body?.authority, { max: 80 }).toLowerCase() || null
  const preview = await previewTarget({
    url: rawInput,
    source_type: sourceType,
    category,
    authority,
    max_pages: int(req.body?.max_pages, 2, 1, 5),
    raw_input: rawInput,
  })
  res.json(preview)
}))

const LEGACY_TYPE_MAP = {
  'alipur-page': { source_type: 'website', category: 'alipur' },
  'marja-resources': { source_type: 'website', category: 'marja' },
  'youtube-channels': { source_type: 'youtube_channel', category: 'general' },
  'youtube-video': { source_type: 'youtube_video', category: 'general' },
}

knowledgeRouter.post('/ingest', ...adminOnly, ingestLimit, asyncHandler(async (req, res) => {
  const rawType = str(req.body?.source_type, { max: 40 })
  const mapped = LEGACY_TYPE_MAP[rawType]
  const sourceType = mapped ? mapped.source_type : oneOf(rawType, SOURCE_TYPES, null)
  if (!sourceType) {
    throw new AppError(`Choose a supported source_type: ${SOURCE_TYPES.join(', ')}.`, { status: 400, code: 'INVALID_SOURCE_TYPE' })
  }

  const category = oneOf(str(req.body?.category, { max: 60 }), CATEGORIES, mapped?.category || 'general')
  const authority = str(req.body?.authority, { max: 80 }).toLowerCase() || null
  if (category === 'marja' && (!authority || !AUTHORITIES.includes(authority))) {
    throw new AppError('Choose one supported Marja authority. Marja sources are ingested separately.', { status: 400, code: 'AUTHORITY_REQUIRED' })
  }

  const rawInput = str(req.body?.url || req.body?.video || req.body?.channel, { max: 1200 })
  if (!rawInput) throw new AppError('A public HTTPS URL (or YouTube video/channel URL) is required.', { status: 400, code: 'URL_REQUIRED' })
  if (!['youtube_video'].includes(sourceType) && !httpsUrl(rawInput)) {
    throw new AppError('Only public HTTPS source URLs are accepted.', { status: 400, code: 'INVALID_URL' })
  }

  const prepareOnly = req.body?.prepare_only === true
  const result = await ingestTarget({
    url: rawInput,
    raw_input: rawInput,
    source_type: sourceType,
    category,
    authority,
    trigger: 'manual_import',
    actor_uid: req.user.uid,
    max_pages: int(req.body?.max_pages, 10, 1, 20),
    prepare_only: prepareOnly,
  })

  if (!prepareOnly) {
    await audit({
      actor: req.user.uid,
      action: 'ingest',
      target: sourceType,
      detail: {
        chunks_written: result.ingestion?.chunks_written || 0,
        skipped: result.ingestion?.chunks_skipped_existing || 0,
        documents_created: result.ingestion?.documents_created || 0,
      },
    })
  }
  res.json(result)
}))

/* ── Reviewed retrieval ── */

knowledgeRouter.get('/review/pending', ...adminOnly, asyncHandler(async (req, res) => {
  const items = await listPendingReview(int(req.query?.limit, 30, 1, 100))
  res.json({ count: items.length, items })
}))

knowledgeRouter.patch('/review/:id', ...adminOnly, asyncHandler(async (req, res) => {
  const result = await updateReviewStatus(req.params.id, req.body?.status, req.user.uid, str(req.body?.note, { max: 1000 }), str(req.body?.rights_basis, { max: 60 }))
  await audit({ actor: req.user.uid, action: `review_${result.review_status}`, target: result.id })
  res.json({ success: true, ...result })
}))

knowledgeRouter.post('/cache/clear', ...adminOnly, (_req, res) => { invalidateKnowledgeCache(); res.json({ success: true }) })

knowledgeRouter.post('/retrieve', requireAuth, retrieveLimit, asyncHandler(async (req, res) => {
  const query = str(req.body?.query, { max: 1000 })
  if (!query) throw new AppError('Enter a question to search the approved knowledge library.', { status: 400, code: 'QUERY_REQUIRED' })
  const authority = str(req.body?.authority, { max: 80 }).toLowerCase()
  if (authority && !AUTHORITIES.includes(authority)) throw new AppError('Unsupported Marja authority.', { status: 400, code: 'INVALID_AUTHORITY' })
  const sources = await retrieveApproved(query, { authority: authority || null, category: str(req.body?.category, { max: 80 }) || null, limit: int(req.body?.limit, 5, 1, 8) })
  res.json({ success: true, retrieval_method: sources.method || 'lexical_v1', count: sources.length, sources, note: 'Only manually approved chunks are returned. Authority-specific material is excluded unless that exact authority is requested.' })
}))
