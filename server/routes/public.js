import { Router } from 'express'
import { asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { publicSourceList } from '../services/knowledgeStore.js'

export const publicRouter = Router()
publicRouter.use(createRateLimiter({ windowMs: 60_000, max: 60, message: 'Too many requests. Please wait a moment.', code: 'RATE_LIMITED' }))

/**
 * Content-free list of the sources that are approved right now — what the public Sources page shows.
 * Unapproved material can never appear here (the store only loads approved chunks).
 */
publicRouter.get('/sources', asyncHandler(async (_req, res) => {
  try {
    const data = await publicSourceList()
    res.setHeader('Cache-Control', 'public, max-age=120')
    res.json({ available: true, ...data })
  } catch (error) {
    if (error.code === 'FIRESTORE_NOT_CONFIGURED') return res.json({ available: false, total: 0, by_category: {}, sources: [] })
    throw error
  }
}))
