import { Router } from 'express'
import { asyncHandler } from '../lib/errors.js'
import { createRateLimiter } from '../lib/rateLimit.js'
import { createChatHandler } from '../services/chatHandler.js'

export const chatRouter = Router()
const limiter = createRateLimiter({
  windowMs: 60_000,
  max: Number(process.env.CHAT_RATE_LIMIT) || 12,
  message: 'Too many questions in a short time. Please wait a minute and try again.',
  code: 'CHAT_RATE_LIMIT',
})
chatRouter.post('/', limiter, asyncHandler(createChatHandler()))
