import { Router } from 'express'
import { asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { recordCommunityFeedback } from '../services/feedbackService.js'

export const feedbackRouter = Router()

const limiter = createRateLimiter({
  windowMs: 5 * 60_000,
  max: () => Number(process.env.FEEDBACK_RATE_LIMIT) || 15,
  message: 'Too many feedback submissions in a short time. Please wait a few minutes.',
  code: 'FEEDBACK_RATE_LIMIT',
})

feedbackRouter.post('/', limiter, asyncHandler(async (req, res) => {
  const result = await recordCommunityFeedback(req.body || {}, { callerKey: req.ip || 'anonymous' })
  res.status(201).json({
    success: true,
    ...result,
    message: 'Thank you for your feedback. An administrator will review it.',
  })
}))
