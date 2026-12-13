/**
 * Pure retrieval logic: eligibility, multilingual normalization & cross-script matching,
 * lexical (BM25) scoring, semantic (cosine) scoring, reciprocal-rank fusion, two-stage
 * source/freshness reranking, and confidence assessment.
 *
 * Safety invariants (see tests/retrieval.test.js and tests/phase4Retrieval.test.js):
 *  1. Only review_status === 'approved' chunks are ever eligible.
 *  2. Marja separation: with an authority requested, ONLY that authority's chunks are eligible;
 *     with none requested, authority-tagged / marja-category chunks are excluded entirely.
 */

const STOP_WORDS = new Set(
  'a an and are as at be by for from has have how i in is it of on or that the their this to was what when where which who why with about into can could do does explain tell me please hai hain kya btao batao bataiye kaun kahan kab kaise kyun'
    .split(' '),
)

/**
 * Normalizes Unicode across English, Kannada, Urdu, Arabic, and Roman Urdu.
 * Preserves Kannada combining marks (\p{M}) while normalizing Urdu/Arabic letter variants
 * and stripping diacritics/zero-width joiners.
 */
export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic/Urdu diacritics
    .replace(/[يىئ]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ؤ]/g, 'و')
    .replace(/ة/g, 'ہ')
    .toLowerCase()
}

/** Unicode-aware tokenizer. Keeps combining marks (\p{M}) so Kannada, Urdu and Devanagari words stay intact. */
export function tokenize(text) {
  return normalizeText(text)
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((term) => term.length > 1 && !STOP_WORDS.has(term))
}

/**
 * Curated multilingual concept clusters across English, Kannada, Urdu script, and Roman Urdu
 * for Alipura community facts and Twelver Shia Islamic topics.
 */
const MULTILINGUAL_SYNONYMS = [
  ['alipur', 'alipura', 'allipura', 'alipuram', 'ಅಲೀಪುರ', 'ಅಲಿಪುರ', 'علی پور', 'علیپور'],
  ['bengaluru', 'bangalore', 'ಬೆಂಗಳೂರು', 'بنگلورو'],
  ['karnataka', 'ಕರ್ನಾಟಕ', 'کرناٹک'],
  ['chikkaballapur', 'chikkaballapura', 'chikballapur', 'ಚಿಕ್ಕಬಳ್ಳಾಪುರ', 'چکبالاپور'],
  ['school', 'schools', 'college', 'education', 'madrasa', 'ಶಾಲೆ', 'ವಿದ್ಯಾಭ್ಯಾಸ', 'اسکول', 'مدرسہ', 'تعلیم', 'taleem'],
  ['hospital', 'clinic', 'health', 'medical', 'ಆಸ್ಪತ್ರೆ', 'آسپتال', 'ہسپتال', 'شفاخانہ'],
  ['bus', 'transport', 'bus stand', 'road', 'route', 'ಬಸ್', 'ಸಾರಿಗೆ', 'بس', 'سفر'],
  ['mosque', 'masjid', 'ಮಸೀದಿ', 'مسجد'],
  ['imambargah', 'ashurkhana', 'hussainia', 'امام بارگاہ', 'عاشورخانہ'],
  ['graveyard', 'cemetery', 'kabristan', 'qabristan', 'behisht', 'قبرستان'],
  ['prayer', 'salah', 'salat', 'namaz', 'ಪ್ರಾರ್ಥನೆ', 'نماز', 'صلاہ', 'صلاة'],
  ['fasting', 'sawm', 'roza', 'rozah', 'roze', 'ಉಪವಾಸ', 'روزہ', 'صوم'],
  ['ablution', 'wudu', 'wuzu', 'wudhu', 'وضو'],
  ['ghusl', 'bath', 'purification', 'غسل'],
  ['khums', 'خمس'],
  ['zakat', 'zakaat', 'charity', 'زکوہ', 'زکوۃ', 'زکات'],
  ['taqlid', 'taqleed', 'emulation', 'تقلید'],
  ['marja', 'marjah', 'maraje', 'مرجع', 'مراجع'],
  ['fatwa', 'ruling', 'rulings', 'ahkam', 'ahkaam', 'مسئلہ', 'فتوی', 'احکام', 'تೀರ್ಪು', 'ನಿಯಮ'],
  ['halal', 'lawful', 'permissible', 'حلال', 'جائز'],
  ['haram', 'haraam', 'forbidden', 'prohibited', 'حرام', 'ناجائز'],
  ['wajib', 'waajib', 'obligatory', 'واجب', 'فرض'],
  ['mustahab', 'recommended', 'مستحب'],
  ['muharram', 'moharram', 'ashura', 'majlis', 'azadari', 'محرم', 'عاشورا', 'مجلس', 'عزاداری'],
  ['water', 'lake', 'irrigation', 'check dam', 'ನೀರು', 'ಕೆರೆ', 'پانی', 'جھیل'],
  ['history', 'heritage', 'founded', 'origin', 'ಇತಿಹಾಸ', 'تاریخ'],
  ['gemstone', 'gems', 'garnet', 'business', 'trade', 'ವ್ಯಾಪಾರ', 'تجارت', 'کاروبار'],
  ['jafaria', 'jafria', 'jafariya', 'جعفریہ'],
  ['anjuman', 'انجمن'],
  ['khamenei', 'khamenayi', 'khamnei', 'خامنہ', 'خامنه'],
  ['khomeini', 'khomaini', 'خمینی'],
]

const PHRASE_MAP = []
const TERM_SYNONYMS = new Map()

for (const cluster of MULTILINGUAL_SYNONYMS) {
  const normalizedVariants = [...new Set(cluster.map((item) => normalizeText(item).trim()).filter(Boolean))]
  const tokenVariants = [...new Set(normalizedVariants.flatMap((v) => tokenize(v)))]
  for (const variant of normalizedVariants) {
    if (variant.includes(' ')) {
      PHRASE_MAP.push({ phrase: variant, expansions: tokenVariants })
    }
  }
  for (const token of tokenVariants) {
    const existing = TERM_SYNONYMS.get(token) || new Set()
    for (const alt of tokenVariants) {
      if (alt !== token) existing.add(alt)
    }
    TERM_SYNONYMS.set(token, existing)
  }
}

/**
 * Expands a query across English, Kannada, Urdu, and Roman Urdu domain equivalents.
 * Exact tokens retain weight 1.0; cross-script/synonym expansions get weight 0.65.
 */
export function expandMultilingualQuery(query) {
  const norm = normalizeText(query)
  const exactTokens = tokenize(norm)
  const weights = new Map()
  const concepts = []

  for (const token of exactTokens) {
    weights.set(token, 1.0)
    const group = new Set([token])
    const alts = TERM_SYNONYMS.get(token)
    if (alts) {
      for (const alt of alts) {
        group.add(alt)
        if (!weights.has(alt)) weights.set(alt, 0.65)
      }
    }
    concepts.push(group)
  }

  for (const { phrase, expansions } of PHRASE_MAP) {
    if (norm.includes(phrase)) {
      const group = new Set(expansions)
      for (const alt of expansions) {
        if (!weights.has(alt)) weights.set(alt, 0.75)
      }
      concepts.push(group)
    }
  }

  return {
    normalizedQuery: norm,
    exactTokens,
    termWeights: weights,
    concepts,
  }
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
function chunkAnalysis(chunk) {
  let cached = tokenCache.get(chunk)
  if (!cached) {
    const titleTokens = tokenize(chunk.title)
    const headingTokens = tokenize(chunk.section_heading)
    const bodyTokens = tokenize(chunk.content)
    const all = [...titleTokens, ...titleTokens, ...headingTokens, ...headingTokens, ...bodyTokens]
    const distinct = new Set(all)
    cached = {
      all,
      distinct,
      titleSet: new Set(titleTokens),
      headingSet: new Set(headingTokens),
      normText: normalizeText(`${chunk.title || ''} ${chunk.section_heading || ''} ${chunk.content || ''}`),
    }
    tokenCache.set(chunk, cached)
  }
  return cached
}

/**
 * Okapi BM25 over the supplied chunks. Supports plain string[] or Map<term, weight>
 * so exact query matches score higher than cross-script synonym expansions.
 */
export function lexicalScores(queryTerms, chunks, { k1 = 1.2, b = 0.75 } = {}) {
  const scores = new Map()
  const weightMap = queryTerms instanceof Map
    ? queryTerms
    : new Map([...new Set(queryTerms || [])].map((t) => [t, 1.0]))
  const terms = [...weightMap.keys()]
  if (!terms.length || !chunks.length) return scores

  const docs = chunks.map((chunk) => {
    const tokens = chunkAnalysis(chunk).all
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
      const termWeight = weightMap.get(term) ?? 1.0
      score += termWeight * idf.get(term) * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (doc.length / avgLength))))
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

function resolveTrustTier(chunk, sourceMeta) {
  const tier = sourceMeta?.trust_tier || chunk.trust_tier || null
  const verified = sourceMeta?.verification_status === 'verified' || chunk.verification_status === 'verified'
  let boost = 0
  if (tier === 'official') boost += 0.12
  else if (tier === 'reviewed') boost += 0.08
  else if (tier === 'live_verified') boost += 0.06
  else if (tier === 'archived' || tier === 'rejected') boost -= 0.35

  if (verified) boost += 0.04
  if (chunk.live) boost += 0.03
  return { tier, verified, boost }
}

function parseTimestampMs(raw) {
  if (!raw || typeof raw !== 'string') return null
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? ms : null
}

function computeFreshnessBoost(chunk, nowMs) {
  if (chunk.superseded === true || chunk.stale_outdated === true) return -0.25
  const ts = parseTimestampMs(chunk.published_at) || parseTimestampMs(chunk.updated_at) || parseTimestampMs(chunk.ingested_at) || parseTimestampMs(chunk.fetched_at)
  if (!ts) return 0
  const ageDays = Math.max(0, (nowMs - ts) / 86_400_000)
  if (ageDays <= 30) return 0.06
  if (ageDays <= 180) return 0.04
  if (ageDays <= 365) return 0.02
  if (ageDays > 1825) return -0.015
  return 0
}

function computeConceptCoverage(concepts, distinctSet) {
  if (!concepts.length) return 0
  let covered = 0
  for (const group of concepts) {
    for (const term of group) {
      if (distinctSet.has(term)) {
        covered += 1
        break
      }
    }
  }
  return covered / concepts.length
}

/**
 * Assesses confidence of top retrieved chunks so downstream answering can clearly
 * distinguish strong verification from weak or insufficient evidence.
 */
export function assessRetrievalConfidence({ results, concepts = [], usedSemantic = false }) {
  if (!Array.isArray(results) || results.length === 0) {
    return {
      level: 'none',
      score: 0,
      term_coverage: 0,
      top_lexical: 0,
      top_semantic: 0,
      has_verified_source: false,
      reason: 'no_matching_sources',
    }
  }

  const top = results[0]
  const scores = top.scores || {}
  const coverage = scores.term_coverage ?? 0
  const topLex = scores.lexical ?? 0
  const topSem = scores.semantic ?? 0
  const rerank = scores.rerank ?? scores.fused ?? 0
  const hasVerified = Boolean(top.chunk?.verification_status === 'verified' || top.chunk?.trust_tier === 'official' || top.chunk?.trust_tier === 'reviewed' || top.chunk?.live)

  const normalizedConfidence = Math.max(
    0,
    Math.min(
      1,
      Number((coverage * 0.45 + Math.min(1, topLex / 4) * 0.25 + topSem * 0.3 + Math.min(0.15, rerank * 0.15)).toFixed(3)),
    ),
  )

  let level = 'low'
  let reason = 'weak_overlap'

  if (topSem >= 0.72 || (coverage >= 0.55 && (topLex >= 1.1 || rerank >= 0.52))) {
    level = 'high'
    reason = topSem >= 0.72 ? 'strong_semantic_match' : 'strong_hybrid_coverage'
  } else if (coverage >= 0.34 || topSem >= 0.58 || (rerank >= 0.36 && topLex >= 0.8)) {
    level = 'medium'
    reason = usedSemantic && topSem >= 0.58 ? 'moderate_semantic_match' : 'partial_keyword_coverage'
  } else if (concepts.length === 0 && topSem >= 0.55) {
    level = 'medium'
    reason = 'semantic_match'
  }

  return {
    level,
    score: normalizedConfidence,
    term_coverage: Number(coverage.toFixed(3)),
    top_lexical: Number(topLex.toFixed(3)),
    top_semantic: Number(topSem.toFixed(3)),
    has_verified_source: hasVerified,
    reason,
  }
}

/**
 * Full two-stage retrieval & reranking.
 * Stage 1: Multilingual BM25 + Cosine -> RRF
 * Stage 2: Term coverage, exact phrase, title/heading alignment, trust tier, and freshness reranking.
 */
export function rankChunks({
  query,
  queryEmbedding = null,
  chunks,
  authority = null,
  category = null,
  limit = 5,
  semanticMin = 0.55,
  perSourceCap = 2,
  sourceMap = null,
  now = Date.now(),
}) {
  const excluded = { not_approved: 0, authority: 0, category: 0 }
  const eligible = []
  for (const chunk of chunks) {
    const reason = ineligibleReason(chunk, { authority, category })
    if (reason) excluded[reason] += 1
    else eligible.push(chunk)
  }

  const expanded = expandMultilingualQuery(query)
  const lexical = lexicalScores(expanded.termWeights, eligible)
  const semantic = semanticScores(queryEmbedding, eligible, { min: semanticMin })
  const useSemantic = semantic.size > 0
  const stage1 = useSemantic
    ? fuse(lexical, semantic)
    : new Map([...rankMap(lexical)].map(([id, rank]) => [id, 1 / (60 + rank)]))

  const maxStage1 = Math.max(1e-9, ...stage1.values())
  const byId = new Map(eligible.map((chunk) => [chunk.id, chunk]))
  const candidates = [...stage1.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 36)

  const exactPhrase = expanded.exactTokens.length >= 2 ? expanded.exactTokens.join(' ') : ''
  const reranked = []

  for (const [id, rrfScore] of candidates) {
    const chunk = byId.get(id)
    const analysis = chunkAnalysis(chunk)
    const coverage = computeConceptCoverage(expanded.concepts, analysis.distinct)
    const titleHits = expanded.exactTokens.filter((t) => analysis.titleSet.has(t)).length
    const headingHits = expanded.exactTokens.filter((t) => analysis.headingSet.has(t)).length
    const titleRatio = expanded.exactTokens.length ? titleHits / expanded.exactTokens.length : 0
    const headingRatio = expanded.exactTokens.length ? headingHits / expanded.exactTokens.length : 0
    const phraseBonus = exactPhrase && analysis.normText.includes(exactPhrase) ? 0.1 : 0

    const domainKey = (() => {
      try {
        return chunk.source_url ? new URL(chunk.source_url).hostname.replace(/^www\./, '') : null
      } catch {
        return null
      }
    })()
    const sourceMeta = sourceMap && (sourceMap.get(chunk.source_id) || (domainKey && sourceMap.get(domainKey)))
    const trust = resolveTrustTier(chunk, sourceMeta)
    const freshnessBoost = computeFreshnessBoost(chunk, now)
    const semVal = semantic.get(id) ?? 0
    const semanticBonus = semVal >= 0.72 ? 0.08 : 0
    const lexVal = lexical.get(id) ?? 0
    const queryHasKannada = /\p{Script=Kannada}/u.test(query)
    const queryHasArabicUrdu = /\p{Script=Arabic}/u.test(query)
    const languageAffinityBoost = lexVal > 0 && (
      (queryHasKannada && chunk.language === 'kn') ||
      (queryHasArabicUrdu && ['ur', 'ar', 'fa'].includes(chunk.language))
    ) ? 0.18 : 0

    const rrfNorm = rrfScore / maxStage1
    const rerankScore =
      rrfNorm * 0.48 +
      coverage * 0.24 +
      titleRatio * 0.08 +
      headingRatio * 0.07 +
      phraseBonus +
      trust.boost +
      freshnessBoost +
      semanticBonus +
      languageAffinityBoost

    reranked.push({
      chunk: sourceMeta && !chunk.trust_tier
        ? { ...chunk, trust_tier: trust.tier, verification_status: sourceMeta.verification_status || chunk.verification_status }
        : chunk,
      scores: {
        lexical: lexical.get(id) ?? null,
        semantic: semantic.get(id) ?? null,
        rrf: Number(rrfScore.toFixed(6)),
        rerank: Number(rerankScore.toFixed(6)),
        fused: Number(rerankScore.toFixed(6)),
        term_coverage: Number(coverage.toFixed(3)),
        trust_boost: Number(trust.boost.toFixed(3)),
        freshness_boost: Number(freshnessBoost.toFixed(3)),
      },
    })
  }

  reranked.sort((a, b) => b.scores.rerank - a.scores.rerank)

  const perSource = new Map()
  const seenUrlsAndChunks = new Set()
  const results = []
  const maxLimit = Math.min(8, Math.max(1, limit))

  for (const item of reranked) {
    const chunk = item.chunk
    const dedupeKey = chunk.source_url ? `${chunk.source_url}|${chunk.chunk_index ?? 0}` : null
    if (dedupeKey && seenUrlsAndChunks.has(dedupeKey)) continue

    const sourceKey = chunk.source_hash || chunk.source_url || chunk.id
    const used = perSource.get(sourceKey) || 0
    if (used >= perSourceCap) continue
    perSource.set(sourceKey, used + 1)
    if (dedupeKey) seenUrlsAndChunks.add(dedupeKey)

    results.push(item)
    if (results.length >= maxLimit) break
  }

  const confidence = assessRetrievalConfidence({
    results,
    concepts: expanded.concepts,
    usedSemantic: useSemantic,
  })

  return {
    method: useSemantic ? 'hybrid_rerank_v2' : 'lexical_rerank_v2',
    results,
    confidence,
    considered: eligible.length,
    excluded,
    matched: { lexical: lexical.size, semantic: semantic.size },
  }
}
