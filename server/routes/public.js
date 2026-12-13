import { Router } from 'express'
import { asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { publicSourceList } from '../services/knowledgeStore.js'
import { baselinePublicSources } from '../services/baselineKnowledge.js'

export const publicRouter = Router()
publicRouter.use(createRateLimiter({ windowMs: 60_000, max: 60, message: 'Too many requests. Please wait a moment.', code: 'RATE_LIMITED' }))

function mergeBaseline(data) {
  const base = baselinePublicSources()
  const seen = new Set(data.sources.map((s) => `${s.title}|${s.url || ''}`))
  const merged = [...data.sources]
  for (const s of base.sources) {
    if (!seen.has(`${s.title}|${s.url || ''}`)) merged.push(s)
  }
  const byCategory = {}
  for (const s of merged) byCategory[s.category] = (byCategory[s.category] || 0) + 1
  return { available: true, total: merged.length, by_category: byCategory, sources: merged }
}

/**
 * Content-free list of the sources that are approved right now — what the public Sources page shows.
 * Unapproved material can never appear here (the store only loads approved chunks).
 */
publicRouter.get('/sources', asyncHandler(async (_req, res) => {
  try {
    const data = await publicSourceList()
    res.setHeader('Cache-Control', 'public, max-age=120')
    res.json(mergeBaseline(data))
  } catch (error) {
    if (error.code === 'FIRESTORE_NOT_CONFIGURED' || error.code === 7 || error.code === 5 || error.code === 'PERMISSION_DENIED' || error.code === 'NOT_FOUND') {
      return res.json(baselinePublicSources())
    }
    throw error
  }
}))
