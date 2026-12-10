import { AppError } from '../lib/errors.js'
import { normalizeVector } from './retrieval.js'

/**
 * Gemini embeddings (batchEmbedContents). Optional: when GEMINI_API_KEY is missing or
 * EMBEDDINGS_ENABLED=false, callers fall back to lexical retrieval and nothing breaks.
 * Vectors are L2-normalised (required for reduced output dimensionality).
 */
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

export function embeddingInfo() {
  return {
    model: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001',
    dimensions: Number(process.env.GEMINI_EMBEDDING_DIMENSIONS) || 768,
  }
}

export const embeddingsConfigured = () => Boolean(process.env.GEMINI_API_KEY) && process.env.EMBEDDINGS_ENABLED !== 'false'

/** @param {string[]} texts  @param {'RETRIEVAL_DOCUMENT'|'RETRIEVAL_QUERY'} taskType */
export async function embedTexts(texts, taskType = 'RETRIEVAL_DOCUMENT') {
  if (!embeddingsConfigured()) throw new AppError('Embeddings are not configured.', { status: 503, code: 'EMBEDDINGS_NOT_CONFIGURED' })
  const { model, dimensions } = embeddingInfo()
  const out = []
  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25_000)
    try {
      const response = await fetch(`${BASE}/${model}:batchEmbedContents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          requests: batch.map((text) => ({ model: `models/${model}`, content: { parts: [{ text: text.slice(0, 6000) }] }, taskType, outputDimensionality: dimensions })),
        }),
        signal: controller.signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || !Array.isArray(payload.embeddings) || payload.embeddings.length !== batch.length) {
        throw new AppError('The embedding service could not complete the request.', { status: 502, code: 'EMBEDDING_FAILED' })
      }
      for (const item of payload.embeddings) out.push(normalizeVector(item.values || []))
    } catch (error) {
      if (error instanceof AppError) throw error
      throw new AppError(error.name === 'AbortError' ? 'The embedding service timed out.' : 'The embedding service is unreachable.', { status: 504, code: 'EMBEDDING_FAILED' })
    } finally {
      clearTimeout(timer)
    }
  }
  return out
}

export const embedQuery = async (text) => (await embedTexts([text], 'RETRIEVAL_QUERY'))[0]
export const chunkEmbeddingText = (chunk) => `${chunk.title || ''}\n\n${chunk.content || ''}`.trim()
