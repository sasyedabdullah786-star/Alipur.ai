import { AppError } from '../lib/errors.js'
import { LANGUAGES, str } from '../lib/validate.js'
import { retrieveApproved } from '../services/knowledgeStore.js'
import { generateGroundedAnswer } from '../services/gemini.js'
import {
  CLARIFICATIONS, asksForRuling, buildRetrievalQuery, detectAuthorities, mentionsLocalTopic, noticeFor, sanitizeHistory, toPublicSources,
} from '../services/chatLogic.js'

/**
 * Chat is public (no sign-in needed for ordinary village users). The handler is created from
 * injected dependencies so it can be tested without Express, Firestore or Gemini.
 */
export function createChatHandler({ retrieve = retrieveApproved, generate = generateGroundedAnswer } = {}) {
  return async function chat(req, res) {
    const message = str(req.body?.message, { max: 2501 })
    const language = LANGUAGES.includes(req.body?.language) ? req.body.language : 'en'
    if (!message) throw new AppError('Please enter a question.', { status: 400, code: 'EMPTY_MESSAGE' })
    if (message.length > 2500) throw new AppError('Your question is too long. Please keep it under 2,500 characters.', { status: 413, code: 'MESSAGE_TOO_LONG' })
    const history = sanitizeHistory(req.body?.history)

    const authorities = detectAuthorities(message)
    const ruling = asksForRuling(message)
    // A short follow-up ("and for women?") inherits the Marja named earlier in the same conversation.
    const earlier = authorities.length || !history.length ? [] : detectAuthorities(history.filter((t) => t.role === 'user').map((t) => t.text).join(' '))

    if (authorities.length > 1 || earlier.length > 1) {
      return res.json({ kind: 'clarification', answer: CLARIFICATIONS.multiple[language], sources: [], needs_authority: true, retrieval_method: null })
    }
    const authority = authorities[0] || earlier[0] || null
    if (ruling && !authority) {
      return res.json({ kind: 'clarification', answer: CLARIFICATIONS.ask[language], sources: [], needs_authority: true, retrieval_method: null })
    }

    let sources = []
    let method = null
    try {
      sources = await retrieve(buildRetrievalQuery(message, history), { authority, limit: 5 })
      method = sources.method || 'lexical_v1'
    } catch (error) {
      if (error.code !== 'FIRESTORE_NOT_CONFIGURED') throw error
      // General questions can still be answered when Firestore is not configured; local and religious ones cannot be verified.
      if (ruling || mentionsLocalTopic(message)) {
        throw new AppError('The approved knowledge library is not connected yet, so I cannot verify local or religious information.', { status: 503, code: 'KNOWLEDGE_NOT_CONFIGURED' })
      }
    }

    const result = await generate({ question: message, language, sources, authority, history })
    return res.json({
      kind: 'answer',
      answer: result.answer,
      sources: toPublicSources(sources),
      retrieval_method: method,
      notice: noticeFor({ sources, authority, ruling }),
      model: result.model,
    })
  }
}

