import { AppError } from '../lib/errors.js'
import { hasGeminiApiKey } from '../lib/geminiKeys.js'
import { callGeminiBatchEmbeddings, resolveFreeEmbeddingModel } from './geminiManager.js'
import { normalizeVector } from './retrieval.js'

/**
 * Gemini embeddings (batchEmbedContents). Optional: when GEMINI_API_KEY is missing or
 * EMBEDDINGS_ENABLED=false, callers fall back to lexical retrieval and nothing breaks.
 * Vectors are L2-normalised (required for reduced output dimensionality).
 */

export function embeddingInfo() {
  return {
    model: resolveFreeEmbeddingModel(),
    dimensions: Number(process.env.GEMINI_EMBEDDING_DIMENSIONS) || 768,
  }
}

export const embeddingsConfigured = () => hasGeminiApiKey() && process.env.EMBEDDINGS_ENABLED !== 'false'

/** @param {string[]} texts  @param {'RETRIEVAL_DOCUMENT'|'RETRIEVAL_QUERY'} taskType */
export async function embedTexts(texts, taskType = 'RETRIEVAL_DOCUMENT') {
  if (!embeddingsConfigured()) throw new AppError('Embeddings are not configured.', { status: 503, code: 'EMBEDDINGS_NOT_CONFIGURED' })
  const { dimensions } = embeddingInfo()
  const vectors = await callGeminiBatchEmbeddings({ texts, taskType, dimensions })
  return vectors.map((values) => normalizeVector(values))
}

const QUERY_CACHE_MAX = 128
const QUERY_CACHE_TTL_MS = 10 * 60_000
const queryCache = new Map()
const inFlightQueryEmbeddings = new Map()
const embedMetrics = { hits: 0, misses: 0, coalesced: 0 }

export function clearEmbeddingCache() {
  queryCache.clear()
  inFlightQueryEmbeddings.clear()
}

export function getEmbeddingCacheStats() {
  const total = embedMetrics.hits + embedMetrics.misses
  return {
    entries: queryCache.size,
    max_entries: QUERY_CACHE_MAX,
    hits: embedMetrics.hits,
    misses: embedMetrics.misses,
    in_flight_coalesced: embedMetrics.coalesced,
    hit_rate: total ? Number((embedMetrics.hits / total).toFixed(3)) : 0,
  }
}

export async function embedQuery(text) {
  const key = String(text || '').trim().slice(0, 1000)
  if (!key) return null
  const info = embeddingInfo()
  const cacheKey = `${info.model}|${info.dimensions}|${key}`
  const hit = queryCache.get(cacheKey)
  if (hit && hit.expiresAt > Date.now()) {
    embedMetrics.hits += 1
    // Refresh LRU position
    queryCache.delete(cacheKey)
    queryCache.set(cacheKey, hit)
    return hit.vector
  }

  const inflight = inFlightQueryEmbeddings.get(cacheKey)
  if (inflight) {
    embedMetrics.coalesced += 1
    return inflight
  }

  embedMetrics.misses += 1
  const promise = (async () => {
    const [vector] = await embedTexts([key], 'RETRIEVAL_QUERY')
    if (vector) {
      if (queryCache.size >= QUERY_CACHE_MAX) {
        const oldest = queryCache.keys().next().value
        if (oldest !== undefined) queryCache.delete(oldest)
      }
      queryCache.set(cacheKey, { vector, expiresAt: Date.now() + QUERY_CACHE_TTL_MS })
    }
    return vector
  })().finally(() => {
    inFlightQueryEmbeddings.delete(cacheKey)
  })

  inFlightQueryEmbeddings.set(cacheKey, promise)
  return promise
}

export const chunkEmbeddingText = (chunk) => `${chunk.title || ''}\n\n${chunk.content || ''}`.trim()
