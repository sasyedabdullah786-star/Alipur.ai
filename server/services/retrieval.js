/**
 * Pure retrieval logic: eligibility, lexical (BM25) scoring, semantic (cosine) scoring and
 * reciprocal-rank fusion. No I/O — everything here is unit-tested.
 *
 * Safety invariants (see tests/retrieval.test.js):
 *  1. Only review_status === 'approved' chunks are ever eligible.
 *  2. Marja separation: with an authority requested, ONLY that authority's chunks are eligible;
 *     with none requested, authority-tagged / marja-category chunks are excluded entirely.
 */

const STOP_WORDS = new Set('a an and are as at be by for from has have how i in is it of on or that the their this to was what when where which who why with about into can could do does explain tell me please'.split(' '))

export const normalizeText = (text) => String(text ?? '').normalize('NFC').toLowerCase()

/** Unicode-aware tokenizer. Keeps combining marks (\p{M}) so Kannada, Urdu and Devanagari words stay intact. */
export function tokenize(text) {
  return normalizeText(text)
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((term) => term.length > 1 && !STOP_WORDS.has(term))
}

/** Why a chunk may NOT be used for this request, or null if it may. */
export function ineligibleReason(chunk, { authority = null, category = null } = {}) {
  if (!chunk || chunk.review_status !== 'approved') return 'not_approved'
  if (authority) {
    if (chunk.authority !== authority) return 'authority'
  } else if (chunk.authority || chunk.category === 'marja') {
    return 'authority'
  }
  if (category && chunk.category !== category) return 'category'
  return null
}

const tokenCache = new WeakMap()
function chunkTokens(chunk) {
  let cached = tokenCache.get(chunk)
  if (!cached) {
    const title = tokenize(chunk.title)
    cached = { all: [...title, ...title, ...tokenize(chunk.content)] } // title counts double
    tokenCache.set(chunk, cached)
  }
  return cached.all
}

/** Okapi BM25 over the supplied chunks. Returns Map<chunkId, score> for chunks with a positive score. */
export function lexicalScores(queryTerms, chunks, { k1 = 1.2, b = 0.75 } = {}) {
  const scores = new Map()
  const terms = [...new Set(queryTerms)]
  if (!terms.length || !chunks.length) return scores
  const docs = chunks.map((chunk) => {
    const tokens = chunkTokens(chunk)
    const tf = new Map()
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1)
    return { id: chunk.id, length: tokens.length || 1, tf }
  })
  const avgLength = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length
  const n = docs.length
  const idf = new Map()
  for (const term of terms) {
    let df = 0
    for (const doc of docs) if (doc.tf.has(term)) df += 1
    idf.set(term, Math.log(1 + (n - df + 0.5) / (df + 0.5)))
  }
  for (const doc of docs) {
    let score = 0
    for (const term of terms) {
      const f = doc.tf.get(term)
      if (!f) continue
      score += idf.get(term) * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (doc.length / avgLength))))
    }
    if (score > 0) scores.set(doc.id, score)
  }
  return scores
}

export function normalizeVector(values) {
  let sum = 0
  for (const v of values) sum += v * v
  const norm = Math.sqrt(sum) || 1
  return values.map((v) => v / norm)
}

export function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom ? dot / denom : 0
}

/** Cosine similarity for chunks that carry an embedding of the same dimensionality. */
export function semanticScores(queryEmbedding, chunks, { min = 0.55 } = {}) {
  const scores = new Map()
  if (!Array.isArray(queryEmbedding) || !queryEmbedding.length) return scores
  for (const chunk of chunks) {
    const s = cosine(queryEmbedding, chunk.embedding)
    if (s >= min) scores.set(chunk.id, s)
  }
  return scores
}

const rankMap = (scores) => new Map([...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id], index) => [id, index + 1]))

/** Reciprocal-rank fusion of the lexical and semantic rankings. */
export function fuse(lexical, semantic, { k = 60, lexicalWeight = 1, semanticWeight = 1 } = {}) {
  const lexRank = rankMap(lexical)
  const semRank = rankMap(semantic)
  const fused = new Map()
  for (const id of new Set([...lexRank.keys(), ...semRank.keys()])) {
    const score = (lexRank.has(id) ? lexicalWeight / (k + lexRank.get(id)) : 0) + (semRank.has(id) ? semanticWeight / (k + semRank.get(id)) : 0)
    fused.set(id, score)
  }
  return fused
}

/**
 * Full ranking. `queryEmbedding` may be null (embeddings unavailable) — the result then degrades
 * to pure lexical ranking and `method` says so.
 */
export function rankChunks({ query, queryEmbedding = null, chunks, authority = null, category = null, limit = 5, semanticMin = 0.55, perSourceCap = 2 }) {
  const excluded = { not_approved: 0, authority: 0, category: 0 }
  const eligible = []
  for (const chunk of chunks) {
    const reason = ineligibleReason(chunk, { authority, category })
    if (reason) excluded[reason] += 1
    else eligible.push(chunk)
  }
  const lexical = lexicalScores(tokenize(query), eligible)
  const semantic = semanticScores(queryEmbedding, eligible, { min: semanticMin })
  const useSemantic = semantic.size > 0
  const fused = useSemantic ? fuse(lexical, semantic) : new Map([...rankMap(lexical)].map(([id, rank]) => [id, 1 / (60 + rank)]))
  const byId = new Map(eligible.map((chunk) => [chunk.id, chunk]))
  const ordered = [...fused.entries()].sort((a, b) => b[1] - a[1])

  const perSource = new Map()
  const results = []
  for (const [id, score] of ordered) {
    const chunk = byId.get(id)
    const sourceKey = chunk.source_hash || chunk.source_url || id
    const used = perSource.get(sourceKey) || 0
    if (used >= perSourceCap) continue
    perSource.set(sourceKey, used + 1)
    results.push({ chunk, scores: { lexical: lexical.get(id) ?? null, semantic: semantic.get(id) ?? null, fused: score } })
    if (results.length >= Math.min(8, Math.max(1, limit))) break
  }
  return {
    method: useSemantic ? 'hybrid_v1' : 'lexical_v1',
    results,
    considered: eligible.length,
    excluded,
    matched: { lexical: lexical.size, semantic: semantic.size },
  }
}
