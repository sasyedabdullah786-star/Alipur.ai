import { AppError } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { str } from '../lib/validate.js'
import { retrieveApproved } from '../services/knowledgeStore.js'
import { retrieveBaseline } from '../services/baselineKnowledge.js'
import { generateGroundedAnswer } from '../services/gemini.js'
import { searchApprovedLiveSources } from '../services/liveSearch.js'
import {
  CLARIFICATIONS,
  asksForRuling,
  buildRetrievalQuery,
  buildSafeFallbackAnswer,
  classifyQueryIntent,
  detectAuthorities,
  detectQueryLanguage,
  evaluateEvidenceTransparency,
  mentionsLocalTopic,
  mergeLiveSources,
  noticeFor,
  sanitizeHistory,
  toPublicSources,
  validateCitations,
} from '../services/chatLogic.js'
import { recordChatTelemetry } from '../services/analyticsService.js'

const UI_CHAT_LANGUAGES = Object.freeze(['en', 'kn', 'ur', 'roman-ur'])

const CONFIDENCE_RANK = { none: 0, low: 1, medium: 2, high: 3 }

function pickHigherConfidence(a, b) {
  if (!a) return b || { level: 'none' }
  if (!b) return a
  return (CONFIDENCE_RANK[b.level] ?? 0) > (CONFIDENCE_RANK[a.level] ?? 0) ? b : a
}

/**
 * Chat is public (no sign-in needed for ordinary village users). The handler is created from
 * injected dependencies so it can be tested without Express, Firestore or Gemini.
 * Security: approved evidence is retrieved strictly server-side (never accepted from request bodies).
 */
export function createChatHandler({
  retrieve = retrieveApproved,
  generate = generateGroundedAnswer,
  baseline = retrieve === retrieveApproved ? retrieveBaseline : null,
  liveSearch = retrieve === retrieveApproved ? searchApprovedLiveSources : null,
  recordTelemetry = recordChatTelemetry,
} = {}) {
  return async function chat(req, res) {
    const message = str(req.body?.message, { max: 2501 })
    if (!message) throw new AppError('Please enter a question.', { status: 400, code: 'EMPTY_MESSAGE' })
    if (message.length > 2500) throw new AppError('Your question is too long. Please keep it under 2,500 characters.', { status: 413, code: 'MESSAGE_TOO_LONG' })

    const langDetection = detectQueryLanguage(message)
    const rawRequestedLang = str(req.body?.language, { max: 24 }).toLowerCase()
    const explicitSupported = UI_CHAT_LANGUAGES.includes(rawRequestedLang)
    const unsupportedLanguageRequested = rawRequestedLang && !explicitSupported ? rawRequestedLang : null
    const language = explicitSupported ? rawRequestedLang : langDetection.detected_language
    const history = sanitizeHistory(req.body?.history)

    const authorities = detectAuthorities(message)
    const ruling = asksForRuling(message)
    // A short follow-up ("and for women?") inherits the Marja named earlier in the same conversation.
    const earlier = authorities.length || !history.length ? [] : detectAuthorities(history.filter((t) => t.role === 'user').map((t) => t.text).join(' '))

    if (authorities.length > 1 || earlier.length > 1) {
      return res.json({ kind: 'clarification', answer: CLARIFICATIONS.multiple[language], sources: [], needs_authority: true, retrieval_method: null, confidence: 'none', live_search_used: false })
    }
    const authority = authorities[0] || earlier[0] || null
    if (ruling && !authority) {
      return res.json({ kind: 'clarification', answer: CLARIFICATIONS.ask[language], sources: [], needs_authority: true, retrieval_method: null, confidence: 'none', live_search_used: false })
    }

    const intent = classifyQueryIntent(message)
    const retrievalQuery = buildRetrievalQuery(message, history, { intent })
    let sources = []
    let method = null
    let confidence = null
    let libraryUnavailable = false
    let liveSearchUsed = false
    let liveSearchAttempted = false
    let retrievalFailed = false

    try {
      sources = await retrieve(retrievalQuery, { authority, limit: 5 })
      method = sources.method || 'lexical_rerank_v2'
      confidence = sources.confidence || (sources.length ? { level: 'medium' } : { level: 'none' })
    } catch (error) {
      const noServerDb = error.code === 'FIRESTORE_NOT_CONFIGURED' || error.code === 7 || error.code === 5 || error.code === 'PERMISSION_DENIED' || error.code === 'NOT_FOUND'
      if (!noServerDb) throw error
      libraryUnavailable = true
      retrievalFailed = true
    }

    // When stored approved knowledge is empty or low-confidence, safely probe approved & verified sources live.
    if (typeof liveSearch === 'function' && (!sources.length || confidence?.level === 'none' || confidence?.level === 'low')) {
      liveSearchAttempted = true
      try {
        const liveResult = await liveSearch({ query: retrievalQuery, authority, limit: 4 })
        if (Array.isArray(liveResult?.sources) && liveResult.sources.length > 0) {
          liveSearchUsed = true
          sources = mergeLiveSources(sources, liveResult.sources, { authority, limit: 5 })
          confidence = pickHigherConfidence(confidence, liveResult.confidence)
          method = method && !libraryUnavailable ? `${method}+live` : (liveResult.method || 'live_verified_v1')
        }
      } catch (error) {
        logger.warn('live_search_fallback_failed', { code: error.code || 'LIVE_SEARCH_FAILED' })
      }
    }

    if (!sources.length && !authority && typeof baseline === 'function') {
      const baseSources = baseline(retrievalQuery, { authority, limit: 5 })
      if (baseSources.length) {
        sources = baseSources
        method = baseSources.method || 'baseline_v1'
        confidence = { level: 'medium', reason: 'curated_baseline' }
      }
    }

    if (libraryUnavailable && !sources.length && (ruling || mentionsLocalTopic(message))) {
      void Promise.resolve(
        recordTelemetry({
          question: message,
          language,
          category: authority ? 'marja' : 'alipur',
          authority,
          sources: [],
          retrievalMethod: method,
          confidence: { level: 'none' },
          liveSearchUsed,
          liveSearchAttempted,
          retrievalFailed: true,
          citationValid: true,
          insufficientReason: 'knowledge_store_unavailable',
        }),
      ).catch(() => {})
      // General questions can still be answered when Firestore is not configured; unverified local and religious ones cannot.
      throw new AppError('The approved knowledge library is not connected yet, so I cannot verify local or religious information.', { status: 503, code: 'KNOWLEDGE_NOT_CONFIGURED' })
    }

    if (!confidence) {
      confidence = { level: sources.length ? 'medium' : 'none' }
    }

    logger.info('chat_retrieval_complete', {
      authority: authority || null,
      method,
      confidence: confidence.level,
      sources: sources.length,
      live_search_used: liveSearchUsed,
    })

    let result
    let fallbackUsed = false
    try {
      result = await generate({ question: message, language, sources, authority, history, confidence, intent })
    } catch (error) {
      const recoverable = ['EMPTY_MODEL_RESPONSE', 'GEMINI_REQUEST_FAILED', 'GEMINI_TIMEOUT', 'GEMINI_QUOTA_EXHAUSTED'].includes(error?.code)
      if (!recoverable && !sources.length) throw error
      logger.warn('chat_generation_fallback', {
        code: error?.code || 'GENERATION_ERROR',
        entity_only: intent.is_entity_only,
        sources: sources.length,
      })
      result = {
        answer: buildSafeFallbackAnswer({ question: message, language, sources, authority, intent }),
        model: 'safe_fallback_v1',
      }
      fallbackUsed = true
    }

    let finalAnswer = typeof result?.answer === 'string' ? result.answer.trim() : ''
    if (!finalAnswer || !/[\p{L}\p{N}]/u.test(finalAnswer)) {
      logger.warn('chat_unusable_answer_fallback', {
        entity_only: intent.is_entity_only,
        sources: sources.length,
      })
      finalAnswer = buildSafeFallbackAnswer({ question: message, language, sources, authority, intent })
      fallbackUsed = true
    }

    const citationCheck = validateCitations(finalAnswer, sources)
    const { effective_confidence: effectiveConfidence, transparency } = evaluateEvidenceTransparency({
      sources,
      retrievalConfidence: confidence,
      citationValidation: citationCheck,
      selectedLanguage: language,
      detectedLanguage: langDetection.detected_language,
      mixedLanguage: langDetection.mixed_language,
      unsupportedLanguageRequested,
      liveSearchUsed,
      authority,
      ruling,
      mentionsLocal: mentionsLocalTopic(message),
    })

    const insufficientReason = sources.length === 0
      ? (authority ? 'no_authority_sources' : 'no_approved_sources')
      : !citationCheck.valid
        ? 'citation_validation_failed'
        : effectiveConfidence === 'low'
          ? 'low_retrieval_confidence'
          : null

    const resolvedCategory = authority ? 'marja' : (sources[0]?.category || (mentionsLocalTopic(message) ? 'alipur' : 'general'))

    void Promise.resolve(
      recordTelemetry({
        question: message,
        language,
        category: resolvedCategory,
        authority,
        sources,
        retrievalMethod: method,
        confidence: { ...confidence, level: effectiveConfidence },
        liveSearchUsed,
        liveSearchAttempted,
        retrievalFailed: retrievalFailed && sources.length === 0,
        citationValid: citationCheck.valid,
        insufficientReason,
      }),
    ).catch(() => {})

    return res.json({
      kind: 'answer',
      answer: finalAnswer,
      sources: toPublicSources(sources, language),
      retrieval_method: method,
      confidence: effectiveConfidence,
      live_search_used: liveSearchUsed,
      notice: noticeFor({ sources, authority, ruling }),
      category: resolvedCategory,
      authority: authority || null,
      transparency,
      model: fallbackUsed ? 'safe_fallback_v1' : result.model,
    })
  }
}
