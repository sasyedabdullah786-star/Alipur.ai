import { createHash } from 'node:crypto'
import {
  hasGeminiApiKey,
  markGeminiKeyLimited,
  markGeminiModelUnavailable,
  orderedGeminiKeys,
  orderedGeminiModels,
} from '../lib/geminiKeys.js'
import { logger } from '../lib/logger.js'
import { AppError } from '../lib/errors.js'

const INTERACTIONS_API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const MODELS_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models'

export const DEFAULT_FREE_TEXT_MODEL = 'gemini-4-hydrogen'
export const DEFAULT_FREE_FALLBACK_MODEL = 'gemini-3.5-flash-lite'
export const DEFAULT_FREE_EMBEDDING_MODEL = 'gemini-embedding-001'

/**
 * Verified active & free-tier eligible models confirmed against GET /v1beta/models
 * and Gemini API model guidance. Paid-only & deprecated models are strictly excluded.
 */
export const VERIFIED_FREE_TEXT_MODELS = Object.freeze([
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
])

export const VERIFIED_FREE_EMBEDDING_MODELS = Object.freeze([
  'gemini-embedding-001',
  'gemini-embedding-2',
])

export const PAID_ONLY_MODELS = Object.freeze([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-3-pro-image-preview',
  'gemini-nano-banana-3',
  'gemini-3.1-flash-lite-image',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-image-preview',
  'gemini-omni-1.2-flash',
  'gemini-omni-1.1-flash',
  'gemini-omni-flash-preview',
  'genie-4',
  'lyria-3-clip-preview',
  'lyria-3-pro-preview',
  'gemini-2.5-pro',
  'gemini-3.1-pro-preview',
  'gemini-pro-latest',
])

export const DEPRECATED_MODELS = Object.freeze([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
])

const PAID_SET = new Set(PAID_ONLY_MODELS)
const DEPRECATED_SET = new Set(DEPRECATED_MODELS)
const FREE_TEXT_SET = new Set(VERIFIED_FREE_TEXT_MODELS)
const FREE_EMBED_SET = new Set(VERIFIED_FREE_EMBEDDING_MODELS)

const RESPONSE_CACHE_MAX = 64
const RESPONSE_CACHE_TTL_MS = 90_000
const responseCache = new Map()
const inFlightInteractions = new Map()

let modelProbeCache = { at: 0, result: null }
const MODEL_PROBE_TTL_MS = 15 * 60_000

const metrics = {
  requests_total: 0,
  requests_ok: 0,
  chat_requests: 0,
  translation_requests: 0,
  embedding_requests: 0,
  retries_total: 0,
  quota_429_count: 0,
  upstream_503_count: 0,
  upstream_errors: 0,
  fallback_model_switches: 0,
  key_rotations: 0,
  blocked_non_free_model_attempts: 0,
  response_cache_hits: 0,
  response_cache_misses: 0,
  in_flight_coalesced: 0,
  latency_sum_ms: 0,
  latency_count: 0,
  last_success_at: null,
  last_error_at: null,
  last_error_code: null,
  last_model_used: null,
}

export function resetGeminiMetrics() {
  metrics.requests_total = 0
  metrics.requests_ok = 0
  metrics.chat_requests = 0
  metrics.translation_requests = 0
  metrics.embedding_requests = 0
  metrics.retries_total = 0
  metrics.quota_429_count = 0
  metrics.upstream_503_count = 0
  metrics.upstream_errors = 0
  metrics.fallback_model_switches = 0
  metrics.key_rotations = 0
  metrics.blocked_non_free_model_attempts = 0
  metrics.response_cache_hits = 0
  metrics.response_cache_misses = 0
  metrics.in_flight_coalesced = 0
  metrics.latency_sum_ms = 0
  metrics.latency_count = 0
  metrics.last_success_at = null
  metrics.last_error_at = null
  metrics.last_error_code = null
  metrics.last_model_used = null
  responseCache.clear()
  inFlightInteractions.clear()
  modelProbeCache = { at: 0, result: null }
}

export function clearGeminiResponseCache() {
  responseCache.clear()
}

export function getGeminiMetrics() {
  const totalLookups = metrics.response_cache_hits + metrics.response_cache_misses
  return {
    configured: hasGeminiApiKey(),
    key_count: orderedGeminiKeys().length,
    models: resolveFreeTextModels(),
    embedding_model: resolveFreeEmbeddingModel(),
    free_tier_allowlist: {
      text: [...VERIFIED_FREE_TEXT_MODELS],
      embeddings: [...VERIFIED_FREE_EMBEDDING_MODELS],
    },
    requests_total: metrics.requests_total,
    requests_ok: metrics.requests_ok,
    chat_requests: metrics.chat_requests,
    translation_requests: metrics.translation_requests,
    embedding_requests: metrics.embedding_requests,
    retries_total: metrics.retries_total,
    quota_429_count: metrics.quota_429_count,
    upstream_503_count: metrics.upstream_503_count,
    upstream_errors: metrics.upstream_errors,
    fallback_model_switches: metrics.fallback_model_switches,
    key_rotations: metrics.key_rotations,
    blocked_non_free_model_attempts: metrics.blocked_non_free_model_attempts,
    response_cache: {
      entries: responseCache.size,
      max_entries: RESPONSE_CACHE_MAX,
      hits: metrics.response_cache_hits,
      misses: metrics.response_cache_misses,
      hit_rate: totalLookups ? Number((metrics.response_cache_hits / totalLookups).toFixed(3)) : 0,
    },
    in_flight_coalesced: metrics.in_flight_coalesced,
    avg_latency_ms: metrics.latency_count ? Math.round(metrics.latency_sum_ms / metrics.latency_count) : null,
    last_success_at: metrics.last_success_at,
    last_error_at: metrics.last_error_at,
    last_error_code: metrics.last_error_code,
    last_model_used: metrics.last_model_used,
  }
}

export function isFreeTierModelAllowed(modelName, kind = 'text') {
  const clean = String(modelName || '').replace(/^models\//, '').trim()
  if (!clean) return false
  if (PAID_SET.has(clean) || DEPRECATED_SET.has(clean)) return false
  return kind === 'embedding' ? FREE_EMBED_SET.has(clean) : FREE_TEXT_SET.has(clean)
}

function pickValidatedModel(rawModel, fallbackModel, kind = 'text') {
  const clean = String(rawModel || '').replace(/^models\//, '').trim()
  if (!clean) return fallbackModel
  if (isFreeTierModelAllowed(clean, kind)) return clean
  metrics.blocked_non_free_model_attempts += 1
  logger.warn('gemini_blocked_non_free_model', { requested: clean, fallback: fallbackModel, kind })
  return fallbackModel
}

export function resolveFreeTextModels() {
  const primary = pickValidatedModel(process.env.GEMINI_MODEL, DEFAULT_FREE_TEXT_MODEL, 'text')
  const fallback = pickValidatedModel(process.env.GEMINI_FALLBACK_MODEL, DEFAULT_FREE_FALLBACK_MODEL, 'text')
  const candidates = primary === fallback ? [primary] : [primary, fallback]
  return orderedGeminiModels(candidates)
}

export function resolveFreeEmbeddingModel() {
  return pickValidatedModel(process.env.GEMINI_EMBEDDING_MODEL, DEFAULT_FREE_EMBEDDING_MODEL, 'embedding')
}

function recordLatency(startedAt) {
  metrics.latency_sum_ms += Math.max(0, Date.now() - startedAt)
  metrics.latency_count += 1
}

function backoffDelayMs(attempt) {
  const base = 180 * Math.pow(2, attempt)
  const jitter = Math.floor(Math.random() * 80)
  return Math.min(900, base + jitter)
}

export function extractInteractionOutput(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) return payload.output_text.trim()
  const direct = []
  for (const block of payload?.outputs || []) {
    if (!block || block.type === 'thought' || block.thought === true) continue
    const isTextLike = block.type === 'text' || block.type === 'output_text' || (!block.type && typeof block.text === 'string')
    if (isTextLike && typeof block.text === 'string' && block.text.trim()) {
      direct.push(block.text)
    }
    if (Array.isArray(block.content)) {
      for (const item of block.content) {
        if (!item || item.type === 'thought' || item.thought === true) continue
        if ((item.type === 'text' || item.type === 'output_text' || !item.type) && typeof item.text === 'string' && item.text.trim()) {
          direct.push(item.text)
        }
      }
    }
    if (Array.isArray(block.parts)) {
      for (const part of block.parts) {
        if (!part || part.thought === true || part.type === 'thought') continue
        if (typeof part.text === 'string' && part.text.trim()) direct.push(part.text)
      }
    }
  }
  if (direct.length) return direct.join('\n').trim()

  const parts = []
  for (const step of payload?.steps || []) {
    if (step?.type !== 'model_output') continue
    for (const block of step?.content || []) {
      if (!block || block.type === 'thought' || block.thought === true) continue
      if ((block.type === 'text' || block.type === 'output_text' || !block.type) && typeof block.text === 'string' && block.text.trim()) {
        parts.push(block.text)
      }
    }
  }
  if (parts.length) return parts.join('\n').trim()

  const candidateParts = []
  for (const candidate of payload?.candidates || []) {
    for (const part of candidate?.content?.parts || []) {
      if (!part || part.thought === true || part.type === 'thought') continue
      if (typeof part.text === 'string' && part.text.trim()) candidateParts.push(part.text)
    }
  }
  return candidateParts.join('\n').trim()
}

export function extractInteractionGroundingSources(payload, { max = 5 } = {}) {
  const seen = new Set()
  const out = []

  const pushSource = (rawUrl, rawTitle, rawPublisher = null) => {
    if (!rawUrl || typeof rawUrl !== 'string') return
    const trimmed = rawUrl.trim()
    if (!/^https:\/\//i.test(trimmed)) return
    let hostname = null
    try {
      hostname = new URL(trimmed).hostname.replace(/^www\./, '')
    } catch {
      return
    }
    if (!hostname || seen.has(trimmed)) return
    seen.add(trimmed)
    const title = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim().slice(0, 220) : hostname
    out.push({
      title,
      url: trimmed,
      publisher: rawPublisher || hostname,
      google_search: true,
    })
  }

  const scanContainer = (item) => {
    if (!item || typeof item !== 'object') return
    if (item.web?.uri) pushSource(item.web.uri, item.web.title, null)
    if (item.uri && item.title) pushSource(item.uri, item.title, null)
    if (item.url) pushSource(item.url, item.title || item.name, item.source || item.domain || null)
    if (Array.isArray(item.results)) item.results.forEach(scanContainer)
    if (Array.isArray(item.annotations)) item.annotations.forEach(scanContainer)
    if (Array.isArray(item.content)) item.content.forEach(scanContainer)
    if (Array.isArray(item.grounding_chunks)) item.grounding_chunks.forEach(scanContainer)
    if (Array.isArray(item.groundingChunks)) item.groundingChunks.forEach(scanContainer)
  }

  scanContainer(payload?.grounding_metadata)
  scanContainer(payload?.groundingMetadata)
  for (const cand of payload?.candidates || []) scanContainer(cand?.groundingMetadata || cand?.grounding_metadata)
  for (const block of payload?.outputs || []) scanContainer(block)
  for (const step of payload?.steps || []) scanContainer(step)

  return out.slice(0, max)
}

function makeCacheKey(payload) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

/**
 * Centralized Gemini Interactions runner:
 *  - Verifies free-tier model eligibility before sending requests
 *  - Rotates healthy API keys and models without exposing credentials
 *  - Supports optional Google Search grounding with seamless fallback when tool quota is unavailable
 *  - Applies bounded jittered exponential backoff on transient 429/503 when single key/model hits rate limits
 *  - Coalesces identical in-flight deterministic calls and optionally caches safe deterministic outputs
 */
export async function callGeminiInteraction({
  operation = 'chat',
  input,
  systemInstruction,
  maxOutputTokens = 2400,
  enableGoogleSearch = false,
  cacheKeyPayload = null,
  timeoutMs = 35_000,
  maxBackoffRetries = 2,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const keys = orderedGeminiKeys()
  if (!keys.length) {
    throw new AppError('The AI provider is not configured. Add GEMINI_API_KEY to the server secrets.', {
      status: 503,
      code: 'GEMINI_NOT_CONFIGURED',
    })
  }

  const cacheKey = cacheKeyPayload ? makeCacheKey({ operation, ...cacheKeyPayload }) : null
  if (cacheKey) {
    const cached = responseCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      metrics.response_cache_hits += 1
      responseCache.delete(cacheKey)
      responseCache.set(cacheKey, cached)
      return { ...cached.value, cache_hit: true }
    }
    metrics.response_cache_misses += 1

    const existingFlight = inFlightInteractions.get(cacheKey)
    if (existingFlight) {
      metrics.in_flight_coalesced += 1
      return existingFlight
    }
  }

  const execute = async () => {
    const models = resolveFreeTextModels()
    const startedAt = Date.now()
    metrics.requests_total += 1
    if (operation === 'translation') metrics.translation_requests += 1
    else metrics.chat_requests += 1

    let lastError = null

    const runPass = async (allowRetryPass) => {
      for (let m = 0; m < models.length; m += 1) {
        const model = models[m]
        const toolModes = enableGoogleSearch ? [true, false] : [false]

        for (let i = 0; i < keys.length; i += 1) {
          const apiKey = keys[i]
          let advanceToNextKey = false
          let advanceToNextModel = false

          for (const useSearchTool of toolModes) {
            const payloadBody = {
              model,
              input,
              system_instruction: systemInstruction,
              store: false,
              generation_config: { max_output_tokens: maxOutputTokens },
            }
            if (useSearchTool) {
              payloadBody.tools = [{ type: 'google_search' }]
            }
            const body = JSON.stringify(payloadBody)

            const controller = new AbortController()
            const timer = setTimeout(() => controller.abort(), timeoutMs)
            try {
              const response = await fetch(INTERACTIONS_API_URL, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': apiKey,
                  'Api-Revision': '2026-05-20',
                },
                body,
                signal: controller.signal,
              })
              const payload = await response.json().catch(() => ({}))
              if (!response.ok) {
                const upstreamCode = payload?.error?.code || payload?.error?.status || null

                // On free-tier keys, google_search grounding can hit quota/400/403/429 while normal inference works.
                // Seamlessly fall back to standard model inference without penalizing the key cooldown.
                if (useSearchTool && [400, 403, 404, 429, 500, 502, 503].includes(response.status)) {
                  logger.info('gemini_google_search_tool_fallback', { status: response.status, model, upstreamCode })
                  continue
                }

                if (response.status === 429) metrics.quota_429_count += 1
                if (response.status === 503) metrics.upstream_503_count += 1
                metrics.upstream_errors += 1
                metrics.last_error_at = new Date().toISOString()
                metrics.last_error_code = upstreamCode || `HTTP_${response.status}`

                if (response.status === 429 || response.status === 403 || response.status === 401 || response.status === 400) {
                  markGeminiKeyLimited(apiKey)
                }

                const isKeyError = [400, 401, 402, 403, 429].includes(response.status)
                const shouldTryNextKey = isKeyError && i < keys.length - 1
                const isModelUnavailable = [400, 401, 402, 403, 404, 500, 502, 503].includes(response.status)
                if ([404, 500, 502, 503].includes(response.status)) markGeminiModelUnavailable(model)
                const shouldTryNextModel = isModelUnavailable && m < models.length - 1

                const message = response.status === 429
                  ? 'Free-tier AI rate limits were reached briefly. Please wait a few seconds and try again.'
                  : response.status === 503
                    ? 'The AI service is temporarily busy. Please try again shortly.'
                    : 'The AI service could not complete your request.'

                lastError = new AppError(message, {
                  status: response.status === 429 ? 429 : response.status === 503 ? 503 : 502,
                  code: response.status === 429 ? 'GEMINI_QUOTA_EXHAUSTED' : 'GEMINI_REQUEST_FAILED',
                })

                if (shouldTryNextKey || shouldTryNextModel) {
                  if (shouldTryNextKey) metrics.key_rotations += 1
                  else if (shouldTryNextModel) metrics.fallback_model_switches += 1
                  logger.info('gemini_upstream_fallback', { status: response.status, model, upstreamCode })
                  if (shouldTryNextKey) {
                    advanceToNextKey = true
                    break
                  }
                  advanceToNextModel = true
                  break
                }

                const retryableTransient = allowRetryPass && (response.status === 429 || response.status === 503)
                if (retryableTransient) {
                  return { retryableFailure: true }
                }
                throw lastError
              }

              const answer = extractInteractionOutput(payload)
              if (!answer) {
                if (useSearchTool) {
                  logger.info('gemini_google_search_empty_fallback', { model })
                  continue
                }
                const outputTypes = Array.isArray(payload?.outputs)
                  ? payload.outputs.map((b) => b?.type || 'unknown').slice(0, 6)
                  : []
                logger.warn('gemini_empty_output', {
                  model,
                  status: payload?.status || null,
                  output_types: outputTypes,
                })
                lastError = new AppError('The AI service returned an empty response.', { status: 502, code: 'EMPTY_MODEL_RESPONSE' })
                if (m < models.length - 1) {
                  metrics.fallback_model_switches += 1
                  advanceToNextModel = true
                  break
                }
                throw lastError
              }

              const groundingSources = useSearchTool ? extractInteractionGroundingSources(payload) : []
              metrics.requests_ok += 1
              metrics.last_success_at = new Date().toISOString()
              metrics.last_model_used = payload.model || model
              recordLatency(startedAt)
              return {
                ok: true,
                value: {
                  answer,
                  model: payload.model || model,
                  interaction_id: payload.id || null,
                  cache_hit: false,
                  ...(useSearchTool ? { google_search_used: true, grounding_sources: groundingSources } : {}),
                },
              }
            } catch (error) {
              if (error?.name === 'AbortError') {
                if (useSearchTool) {
                  logger.info('gemini_google_search_timeout_fallback', { model })
                  continue
                }
                metrics.upstream_errors += 1
                metrics.last_error_at = new Date().toISOString()
                metrics.last_error_code = 'GEMINI_TIMEOUT'
                throw new AppError('The AI response took too long. Please try again.', { status: 504, code: 'GEMINI_TIMEOUT' })
              }
              if (error instanceof AppError) throw error
              throw error
            } finally {
              clearTimeout(timer)
            }
          }

          if (advanceToNextModel) break
          if (!advanceToNextKey) break
        }
      }
      return { retryableFailure: Boolean(lastError && (lastError.status === 429 || lastError.status === 503)) }
    }

    let attempt = 0
    while (true) {
      const canRetry = attempt < maxBackoffRetries
      const outcome = await runPass(canRetry)
      if (outcome.ok) {
        if (cacheKey) {
          if (responseCache.size >= RESPONSE_CACHE_MAX) {
            const oldest = responseCache.keys().next().value
            if (oldest !== undefined) responseCache.delete(oldest)
          }
          responseCache.set(cacheKey, { value: outcome.value, expiresAt: Date.now() + RESPONSE_CACHE_TTL_MS })
        }
        return outcome.value
      }
      if (!outcome.retryableFailure || !canRetry) {
        recordLatency(startedAt)
        throw lastError || new AppError('The AI service could not complete your request.', { status: 502, code: 'GEMINI_REQUEST_FAILED' })
      }
      metrics.retries_total += 1
      await sleep(backoffDelayMs(attempt))
      attempt += 1
    }
  }

  const promise = execute().finally(() => {
    if (cacheKey) inFlightInteractions.delete(cacheKey)
  })
  if (cacheKey) inFlightInteractions.set(cacheKey, promise)
  return promise
}

export async function callGeminiBatchEmbeddings({
  texts,
  taskType = 'RETRIEVAL_DOCUMENT',
  dimensions = 768,
  timeoutMs = 25_000,
  maxBackoffRetries = 1,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const keys = orderedGeminiKeys()
  if (!keys.length) {
    throw new AppError('Embeddings are not configured.', { status: 503, code: 'EMBEDDINGS_NOT_CONFIGURED' })
  }

  const model = resolveFreeEmbeddingModel()
  const out = []

  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64)
    const body = JSON.stringify({
      requests: batch.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text: String(text || '').slice(0, 6000) }] },
        taskType,
        outputDimensionality: dimensions,
      })),
    })

    let batchResult = null
    let lastError = null
    let attempt = 0

    while (!batchResult && attempt <= maxBackoffRetries) {
      if (attempt > 0) {
        metrics.retries_total += 1
        await sleep(backoffDelayMs(attempt - 1))
      }
      const startedAt = Date.now()
      metrics.requests_total += 1
      metrics.embedding_requests += 1

      for (let k = 0; k < keys.length; k += 1) {
        const apiKey = keys[k]
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          const response = await fetch(`${MODELS_API_URL}/${model}:batchEmbedContents`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body,
            signal: controller.signal,
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok || !Array.isArray(payload.embeddings) || payload.embeddings.length !== batch.length) {
            if (response.status === 429) metrics.quota_429_count += 1
            if (response.status === 503) metrics.upstream_503_count += 1
            metrics.upstream_errors += 1
            metrics.last_error_at = new Date().toISOString()
            metrics.last_error_code = `EMBED_${response.status}`

            const isRetryableKeyError = [400, 401, 402, 403, 429].includes(response.status)
            if (isRetryableKeyError) markGeminiKeyLimited(apiKey)
            lastError = new AppError('The embedding service could not complete the request.', {
              status: response.status === 429 ? 429 : response.status === 503 ? 503 : 502,
              code: response.status === 429 ? 'GEMINI_QUOTA_EXHAUSTED' : 'EMBEDDING_FAILED',
            })
            if (isRetryableKeyError && k < keys.length - 1) {
              metrics.key_rotations += 1
              continue
            }
            if ((response.status === 429 || response.status === 503) && attempt < maxBackoffRetries) {
              break
            }
            recordLatency(startedAt)
            throw lastError
          }
          metrics.requests_ok += 1
          metrics.last_success_at = new Date().toISOString()
          recordLatency(startedAt)
          batchResult = payload.embeddings
          break
        } catch (error) {
          if (error instanceof AppError) throw error
          metrics.upstream_errors += 1
          metrics.last_error_at = new Date().toISOString()
          metrics.last_error_code = error.name === 'AbortError' ? 'EMBED_TIMEOUT' : 'EMBED_UNREACHABLE'
          throw new AppError(
            error.name === 'AbortError' ? 'The embedding service timed out.' : 'The embedding service is unreachable.',
            { status: 504, code: 'EMBEDDING_FAILED' },
          )
        } finally {
          clearTimeout(timer)
        }
      }
      attempt += 1
    }

    if (!batchResult) {
      throw lastError || new AppError('The embedding service could not complete the request.', { status: 502, code: 'EMBEDDING_FAILED' })
    }
    for (const item of batchResult) out.push(item.values || [])
  }

  return out
}

/**
 * Optional read-only probe of GET /v1beta/models (cached 15 min) for Admin Diagnostics.
 * Never prints or returns API keys.
 */
export async function probeAvailableFreeModels({ force = false, fetchImpl = globalThis.fetch } = {}) {
  if (!force && modelProbeCache.result && Date.now() - modelProbeCache.at < MODEL_PROBE_TTL_MS) {
    return { ...modelProbeCache.result, cached: true }
  }
  const keys = orderedGeminiKeys()
  if (!keys.length) {
    return { checked: false, reason: 'no_api_key', verified_text: [], verified_embeddings: [], cached: false }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetchImpl(`${MODELS_API_URL}?pageSize=100`, {
      headers: { 'x-goog-api-key': keys[0] },
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok || !Array.isArray(payload.models)) {
      return {
        checked: false,
        status: response.status,
        reason: payload?.error?.status || `HTTP_${response.status}`,
        verified_text: [],
        verified_embeddings: [],
        cached: false,
      }
    }
    const availableNames = new Set(payload.models.map((m) => String(m.name || '').replace(/^models\//, '')))
    const verifiedText = VERIFIED_FREE_TEXT_MODELS.filter((m) => availableNames.has(m))
    const verifiedEmbeddings = VERIFIED_FREE_EMBEDDING_MODELS.filter((m) => availableNames.has(m))
    const result = {
      checked: true,
      checked_at: new Date().toISOString(),
      configured_text: resolveFreeTextModels(),
      configured_embedding: resolveFreeEmbeddingModel(),
      verified_text: verifiedText,
      verified_embeddings: verifiedEmbeddings,
    }
    modelProbeCache = { at: Date.now(), result }
    return { ...result, cached: false }
  } catch (error) {
    return {
      checked: false,
      reason: error?.name === 'AbortError' ? 'PROBE_TIMEOUT' : 'PROBE_FAILED',
      verified_text: [],
      verified_embeddings: [],
      cached: false,
    }
  } finally {
    clearTimeout(timer)
  }
}
