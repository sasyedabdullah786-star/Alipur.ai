import { Router } from 'express'
import { requireAdmin, requireAuth, adminUids } from '../middleware/requireAuth.js'
import { AppError, asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { AUTHORITIES, bool, int, oneOf, str } from '../lib/validate.js'
import { recentErrors } from '../lib/logger.js'
import { bulkReview, diagnose, knowledgeStats, listByStatus, reindexApproved, updateReviewStatus } from '../services/knowledgeStore.js'
import { audit, listAudit } from '../services/audit.js'
import { getAdminAuth, isFirebaseConfigured } from '../services/firebaseAdmin.js'
import { isNotteConfigured } from '../services/notte.js'
import { embeddingsConfigured } from '../services/embeddings.js'

/** Administration API. Every route requires a verified Firebase token AND membership of ALIPUR_ADMIN_UIDS. */
export const adminRouter = Router()
adminRouter.use(requireAuth, requireAdmin)
adminRouter.use(createRateLimiter({ windowMs: 60_000, max: 120, key: (req) => req.user?.uid || req.ip, message: 'Too many admin requests. Please slow down.', code: 'RATE_LIMITED' }))

adminRouter.get('/me', (req, res) => res.json({ uid: req.user.uid, email: req.user.email || null, role: 'knowledge_admin' }))

adminRouter.get('/stats', asyncHandler(async (_req, res) => {
  const config = {
    firebase_admin: isFirebaseConfigured(),
    admins_configured: adminUids().length,
    gemini: Boolean(process.env.GEMINI_API_KEY),
    embeddings: embeddingsConfigured(),
    notte: isNotteConfigured(),
    csp_mode: process.env.CSP_MODE || 'report-only',
  }
  let knowledge = null, knowledge_error = null
  try { knowledge = await knowledgeStats() } catch (error) { knowledge_error = error.message }
  res.json({ config, knowledge, knowledge_error })
}))

adminRouter.get('/review', asyncHandler(async (req, res) => {
  const status = oneOf(req.query?.status, ['pending', 'approved', 'rejected'], 'pending')
  const authority = oneOf(str(req.query?.authority, { max: 20 }), AUTHORITIES, null)
  const items = await listByStatus(status, { limit: int(Number(req.query?.limit), 60, 1, 150), category: str(req.query?.category, { max: 60 }) || null, authority })
  res.json({ status, count: items.length, items })
}))

adminRouter.patch('/review/:id', asyncHandler(async (req, res) => {
  const result = await updateReviewStatus(req.params.id, req.body?.status, req.user.uid, str(req.body?.note, { max: 1000 }), str(req.body?.rights_basis, { max: 60 }))
  await audit({ actor: req.user.uid, action: `review_${result.review_status}`, target: result.id })
  res.json({ success: true, ...result })
}))

adminRouter.post('/review/bulk', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => typeof id === 'string').slice(0, 50) : []
  if (!ids.length) throw new AppError('Select at least one record.', { status: 400, code: 'IDS_REQUIRED' })
  const status = oneOf(req.body?.status, ['approved', 'rejected', 'pending'], null)
  if (!status) throw new AppError('Status must be approved, rejected, or pending.', { status: 400, code: 'INVALID_STATUS' })
  const result = await bulkReview(ids, status, req.user.uid, str(req.body?.note, { max: 1000 }), str(req.body?.rights_basis, { max: 60 }))
  await audit({ actor: req.user.uid, action: `bulk_${status}`, target: `${ids.length} records`, detail: { updated: result.updated, failed: result.failed.length } })
  res.json({ success: true, ...result })
}))

adminRouter.post('/reindex', createRateLimiter({ windowMs: 60_000, max: 3, key: (req) => req.user?.uid, message: 'Reindexing was just requested. Please wait a minute.', code: 'RATE_LIMITED' }), asyncHandler(async (req, res) => {
  const summary = await reindexApproved({ force: bool(req.body?.force, false) })
  await audit({ actor: req.user.uid, action: 'reindex', detail: { embedded: summary.embedded, failed: summary.failed_count, force: bool(req.body?.force, false) } })
  res.json({ success: true, ...summary })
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
  const page = await auth.listUsers(50, str(req.query?.pageToken, { max: 2000 }) || undefined)
  res.json({
    next_page_token: page.pageToken || null,
    users: page.users.map((u) => ({
      uid: u.uid, email: u.email || null, provider: u.providerData?.[0]?.providerId || 'unknown', disabled: Boolean(u.disabled),
      created_at: u.metadata?.creationTime || null, last_sign_in: u.metadata?.lastSignInTime || null, is_admin: admins.has(u.uid),
    })),
  })
}))

adminRouter.patch('/users/:uid', asyncHandler(async (req, res) => {
  const uid = req.params.uid
  if (!/^[\w-]{1,128}$/.test(uid)) throw new AppError('Invalid user id.', { status: 400, code: 'INVALID_UID' })
  if (typeof req.body?.disabled !== 'boolean') throw new AppError('Provide { disabled: true | false }.', { status: 400, code: 'INVALID_BODY' })
  if (uid === req.user.uid || adminUids().includes(uid)) throw new AppError('Administrator accounts cannot be disabled here.', { status: 400, code: 'ADMIN_PROTECTED' })
  const auth = await getAdminAuth()
  if (!auth) throw new AppError('Authentication is not configured on the server.', { status: 503, code: 'AUTH_NOT_CONFIGURED' })
  await auth.updateUser(uid, { disabled: req.body.disabled })
  await audit({ actor: req.user.uid, action: req.body.disabled ? 'user_disabled' : 'user_enabled', target: uid })
  res.json({ success: true, uid, disabled: req.body.disabled })
}))

adminRouter.get('/errors', (_req, res) => res.json({ note: 'Held in server memory; cleared when the server restarts.', errors: recentErrors() }))
adminRouter.get('/audit', asyncHandler(async (req, res) => res.json({ events: await listAudit(int(Number(req.query?.limit), 50, 1, 200)) })))
