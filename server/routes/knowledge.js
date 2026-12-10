import { Router } from 'express'
import { isNotteConfigured, NOTTE_FUNCTIONS, runNotteFunction } from '../services/notte.js'
import { requireAdmin, requireAuth } from '../middleware/requireAuth.js'
import { ingestPayload, listPendingReview, retrieveApproved, updateReviewStatus, invalidateKnowledgeCache } from '../services/knowledgeStore.js'
import { audit } from '../services/audit.js'
import { AppError, asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { AUTHORITIES, bool, httpsUrl, int, oneOf, str } from '../lib/validate.js'

export const knowledgeRouter = Router()

const byUser = (req) => req.user?.uid || req.ip
const researchLimit = createRateLimiter({ windowMs: 60_000, max: 30, key: byUser, message: 'Too many research requests. Please wait a minute.', code: 'RATE_LIMITED' })
const ingestLimit = createRateLimiter({ windowMs: 60_000, max: 10, key: byUser, message: 'Too many imports. Please wait a minute.', code: 'RATE_LIMITED' })
const retrieveLimit = createRateLimiter({ windowMs: 60_000, max: 30, message: 'Too many searches. Please wait a minute.', code: 'RATE_LIMITED' })

// SECURITY: every route that spends a paid third-party key (Notte) or changes content is admin-only.
// (In earlier phases these research endpoints were callable by anyone.)
const adminOnly = [requireAuth, requireAdmin]

knowledgeRouter.get('/status', ...adminOnly, (_req, res) => {
  res.json({
    configured: isNotteConfigured(),
    provider: 'Notte managed functions',
    functions: Object.keys(NOTTE_FUNCTIONS),
    note: 'A configured connection means the server has a key; it does not guarantee every upstream source is available.',
  })
})

async function execute(res, key, variables) {
  try {
    return res.json(await runNotteFunction(NOTTE_FUNCTIONS[key], variables))
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 502
    return res.status(status).json({ error: error.message || 'The research service could not complete the request.', code: error.code || 'KNOWLEDGE_REQUEST_FAILED' })
  }
}
const research = (handler) => [...adminOnly, researchLimit, handler]

knowledgeRouter.post('/alipur/search', ...research((req, res) => {
  const query = str(req.body?.query, { max: 240 })
  if (!query) return res.status(400).json({ error: 'Enter what you want to search for.' })
  return execute(res, 'search', {
    query, kind: oneOf(req.body?.kind, ['any', 'post', 'page', 'events'], 'any'), page: int(req.body?.page, 1, 1, 1000), page_size: int(req.body?.page_size, 5, 1, 20),
    include_content: bool(req.body?.include_content, true), max_chars: int(req.body?.max_chars, 2000, 200, 12000),
  })
}))
knowledgeRouter.post('/alipur/page', ...research((req, res) => {
  const url = httpsUrl(req.body?.url || 'https://alipur.info/about-alipur-karnataka/')
  if (!url) return res.status(400).json({ error: 'Only public HTTPS source URLs are accepted.' })
  return execute(res, 'page', { url, max_chars: int(req.body?.max_chars, 3000, 200, 12000) })
}))
knowledgeRouter.post('/alipur/sitemap', ...research((req, res) => {
  const source = httpsUrl(req.body?.source_url || 'https://alipur.info/')
  if (!source) return res.status(400).json({ error: 'Only public HTTPS source URLs are accepted.' })
  const sitemap = req.body?.sitemap_url ? httpsUrl(req.body.sitemap_url) : null
  return execute(res, 'sitemap', {
    source_url: source, ...(sitemap ? { sitemap_url: sitemap } : {}), follow_indexes: bool(req.body?.follow_indexes, true), offset: int(req.body?.offset, 0, 0, 100000),
    limit: int(req.body?.limit, 100, 1, 500), max_sitemaps: int(req.body?.max_sitemaps, 8, 1, 12),
  })
}))
knowledgeRouter.post('/youtube/channels', ...research((req, res) => execute(res, 'youtubeChannels', {
  channel: str(req.body?.channel, { max: 180, fallback: 'both' }), query: str(req.body?.query, { max: 180 }), offset: int(req.body?.offset, 0, 0, 100000), limit: int(req.body?.limit, 20, 1, 50),
})))
knowledgeRouter.post('/youtube/video', ...research((req, res) => {
  const video = str(req.body?.video, { max: 1000 })
  if (!video) return res.status(400).json({ error: 'Provide a public YouTube video ID or URL.' })
  return execute(res, 'youtubeVideo', { video, max_chars: int(req.body?.max_chars, 3000, 200, 12000) })
}))
knowledgeRouter.post('/islamic/search', ...research((req, res) => {
  const query = str(req.body?.query, { max: 240 })
  if (!query) return res.status(400).json({ error: 'Enter a topic or search phrase.' })
  return execute(res, 'islamicResources', {
    query, source: oneOf(req.body?.source, ['all', 'alislam', 'sistani', 'wikishia', 'shiaresearch', 'shirazi', 'khamenei', 'leader', 'makarem', 'wahid'], 'all'),
    page: int(req.body?.page, 1, 1, 1000), page_size: int(req.body?.page_size, 10, 1, 25), include_content: bool(req.body?.include_content, false), max_chars: int(req.body?.max_chars, 2000, 200, 4000),
  })
}))
knowledgeRouter.post('/marja/resources', ...research((req, res) => execute(res, 'marjaResources', {
  authority: oneOf(req.body?.authority, AUTHORITIES, 'sistani'),
  resource_type: oneOf(req.body?.resource_type, ['all', 'rulings', 'qa', 'publications', 'announcements', 'lectures', 'social'], 'all'),
  query: str(req.body?.query, { max: 180 }), offset: int(req.body?.offset, 0, 0, 100000), limit: int(req.body?.limit, 20, 1, 100), max_chars: int(req.body?.max_chars, 2000, 200, 4000),
})))
knowledgeRouter.post('/verify', ...research((req, res) => {
  const source = str(req.body?.source, { max: 80, fallback: 'alipur' })
  if (!['alipur', 'sistani', 'shirazi', 'khamenei', 'makarem', 'wahid', 'iran', 'marjas'].includes(source)) return res.status(400).json({ error: 'Unsupported source category.' })
  const candidate = req.body?.candidate_url ? httpsUrl(req.body.candidate_url) : null
  return execute(res, 'verify', { source, ...(candidate ? { candidate_url: candidate } : {}), max_chars: int(req.body?.max_chars, 2000, 200, 4000) })
}))
knowledgeRouter.post('/pdf/extract', ...research((req, res) => {
  const url = httpsUrl(req.body?.url || 'https://alipur.info/wp-content/uploads/2024/11/Makhsoosi-2024-Complete-Programmes.pdf')
  if (!url) return res.status(400).json({ error: 'Only public HTTPS PDF URLs are accepted.' })
  return execute(res, 'pdf', { url, page_start: int(req.body?.page_start, 1, 1, 100000), max_pages: int(req.body?.max_pages, 2, 1, 10), max_chars_per_page: int(req.body?.max_chars_per_page, 3000, 200, 12000) })
}))

/* ── Reviewed ingestion and retrieval ── */
knowledgeRouter.get('/admin/check', ...adminOnly, (req, res) => res.json({ success: true, role: 'knowledge_admin', uid: req.user.uid, email: req.user.email || null }))

const CATEGORY_BY_SOURCE = {
  'alipur-search': 'alipur', 'alipur-page': 'alipur', 'islamic-search': 'islamic_reference', 'marja-resources': 'marja',
  'youtube-channels': 'community_media', 'youtube-video': 'community_media', pdf: 'document',
}

knowledgeRouter.post('/ingest', ...adminOnly, ingestLimit, asyncHandler(async (req, res) => {
  const sourceType = str(req.body?.source_type, { max: 40 })
  if (!CATEGORY_BY_SOURCE[sourceType]) throw new AppError('Choose a supported source_type.', { status: 400, code: 'INVALID_SOURCE_TYPE' })
  const authority = str(req.body?.authority, { max: 80 }).toLowerCase()
  if (sourceType === 'marja-resources' && !AUTHORITIES.includes(authority)) throw new AppError('Choose one supported Marja authority. Marja sources are ingested separately.', { status: 400, code: 'AUTHORITY_REQUIRED' })

  let key, variables
  const pageSize = (fallback, max) => int(req.body?.page_size, fallback, 1, max)
  if (sourceType === 'alipur-search') { key = 'search'; variables = { query: str(req.body?.query, { max: 240, fallback: 'Alipur' }), kind: 'any', page: 1, page_size: pageSize(5, 10), include_content: true, max_chars: 4000 } }
  else if (sourceType === 'alipur-page') { key = 'page'; variables = { url: httpsUrl(req.body?.url || 'https://alipur.info/about-alipur-karnataka/'), max_chars: 6000 } }
  else if (sourceType === 'islamic-search') { key = 'islamicResources'; variables = { query: str(req.body?.query, { max: 240 }), source: str(req.body?.source, { max: 40, fallback: 'all' }), page: 1, page_size: pageSize(8, 15), include_content: true, max_chars: 3000 } }
  else if (sourceType === 'marja-resources') { key = 'marjaResources'; variables = { authority, resource_type: str(req.body?.resource_type, { max: 40, fallback: 'all' }), offset: 0, limit: pageSize(20, 50), max_chars: 3000 } }
  else if (sourceType === 'youtube-channels') { key = 'youtubeChannels'; variables = { channel: str(req.body?.channel, { max: 180, fallback: 'both' }), query: str(req.body?.query, { max: 180 }), offset: 0, limit: pageSize(20, 40) } }
  else if (sourceType === 'youtube-video') { key = 'youtubeVideo'; variables = { video: str(req.body?.video, { max: 1000 }), max_chars: 5000 } }
  else { key = 'pdf'; variables = { url: httpsUrl(req.body?.url), page_start: int(req.body?.page_start, 1, 1, 100000), max_pages: int(req.body?.max_pages, 2, 1, 5), max_chars_per_page: 5000 } }

  if ((sourceType === 'alipur-search' || sourceType === 'islamic-search') && !variables.query) throw new AppError('A search query is required.', { status: 400, code: 'QUERY_REQUIRED' })
  if (sourceType === 'youtube-video' && !variables.video) throw new AppError('A public YouTube video ID or URL is required.', { status: 400, code: 'VIDEO_REQUIRED' })
  if ((sourceType === 'pdf' || sourceType === 'alipur-page') && !variables.url) throw new AppError('A public HTTPS URL is required.', { status: 400, code: 'URL_REQUIRED' })

  const result = await runNotteFunction(NOTTE_FUNCTIONS[key], variables)
  if (result?.success === false) return res.status(502).json({ error: 'The source returned an unsuccessful result; nothing was imported.', source_result: result })
  const stored = await ingestPayload(result, { category: CATEGORY_BY_SOURCE[sourceType], authority: authority || null })
  await audit({ actor: req.user.uid, action: 'ingest', target: sourceType, detail: { chunks_written: stored.chunks_written, skipped: stored.chunks_skipped_existing } })
  return res.json({ success: true, source_type: sourceType, source_result_success: result?.success ?? null, ingestion: stored, note: 'Every imported chunk is pending review and excluded from normal retrieval until approved.' })
}))

knowledgeRouter.get('/review/pending', ...adminOnly, asyncHandler(async (req, res) => {
  const items = await listPendingReview(int(req.query?.limit, 30, 1, 100))
  res.json({ count: items.length, items })
}))

knowledgeRouter.patch('/review/:id', ...adminOnly, asyncHandler(async (req, res) => {
  const result = await updateReviewStatus(req.params.id, req.body?.status, req.user.uid, str(req.body?.note, { max: 1000 }), str(req.body?.rights_basis, { max: 60 }))
  await audit({ actor: req.user.uid, action: `review_${result.review_status}`, target: result.id })
  res.json({ success: true, ...result })
}))

knowledgeRouter.post('/cache/clear', ...adminOnly, (req, res) => { invalidateKnowledgeCache(); res.json({ success: true }) })

knowledgeRouter.post('/retrieve', requireAuth, retrieveLimit, asyncHandler(async (req, res) => {
  const query = str(req.body?.query, { max: 1000 })
  if (!query) throw new AppError('Enter a question to search the approved knowledge library.', { status: 400, code: 'QUERY_REQUIRED' })
  const authority = str(req.body?.authority, { max: 80 }).toLowerCase()
  if (authority && !AUTHORITIES.includes(authority)) throw new AppError('Unsupported Marja authority.', { status: 400, code: 'INVALID_AUTHORITY' })
  const sources = await retrieveApproved(query, { authority: authority || null, category: str(req.body?.category, { max: 80 }) || null, limit: int(req.body?.limit, 5, 1, 8) })
  res.json({ success: true, retrieval_method: sources.method || 'lexical_v1', count: sources.length, sources, note: 'Only manually approved chunks are returned. Authority-specific material is excluded unless that exact authority is requested.' })
}))
