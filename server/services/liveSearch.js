import { createHash } from 'node:crypto'
import { safeFetch } from '../lib/safeFetch.js'
import { logger } from '../lib/logger.js'
import { httpsUrl } from '../lib/validate.js'
import { chunkStructuredDocument } from './chunker.js'
import { extractHtmlDocument, fetchAndExtractHtml } from './extractors/htmlExtractor.js'
import { discoverFeedEntries, discoverSitemapUrls } from './extractors/feedDiscovery.js'
import { fetchAndExtractPdf } from './extractors/pdfExtractor.js'
import { loadVerifiedSources } from './knowledgeStore.js'
import { expandMultilingualQuery, rankChunks, tokenize } from './retrieval.js'

const LIVE_CACHE_MAX = 64
const LIVE_CACHE_TTL_MS = 5 * 60_000
const liveSearchCache = new Map()
const liveSearchMetrics = { hits: 0, misses: 0, queries_total: 0 }

const sha = (value) => createHash('sha256').update(String(value)).digest('hex')

export function clearLiveSearchCache() {
  liveSearchCache.clear()
}

export function getLiveSearchStats() {
  const total = liveSearchMetrics.hits + liveSearchMetrics.misses
  return {
    queries_total: liveSearchMetrics.queries_total,
    cache_entries: liveSearchCache.size,
    cache_max: LIVE_CACHE_MAX,
    hits: liveSearchMetrics.hits,
    misses: liveSearchMetrics.misses,
    hit_rate: total ? Number((liveSearchMetrics.hits / total).toFixed(3)) : 0,
  }
}

/**
 * Selects ONLY enabled + verified sources from `alipur_sources` while strictly obeying Marja isolation:
 *  - Unverified, candidate, rejected, archived, or disabled sources are never returned.
 *  - If `authority` is requested, only sources with `source.authority === authority` are eligible.
 *  - If `authority` is null, all `category === 'marja'` or authority-tagged sources are excluded.
 */
export function selectEligibleLiveSources(registry, { query, authority = null, category = null, maxSources = 2 } = {}) {
  const expanded = expandMultilingualQuery(query || '')
  const queryTerms = new Set(expanded.termWeights.keys())

  const eligible = (registry || []).filter((src) => {
    if (!src || src.enabled !== true || src.verification_status !== 'verified') return false
    if (!httpsUrl(src.base_url, { max: 1200 })) return false
    if (authority) return src.authority === authority
    if (src.category === 'marja' || src.authority) return false
    if (category && src.category !== category) return false
    return true
  })

  if (!eligible.length) return []

  const scored = eligible.map((src) => {
    const metaTokens = tokenize(`${src.title || ''} ${src.domain || ''} ${src.category || ''} ${src.subcategory || ''}`)
    let score = 0
    for (const tok of metaTokens) {
      if (queryTerms.has(tok)) score += expanded.termWeights.get(tok) ?? 1
    }
    if (src.trust_tier === 'official') score += 0.6
    else if (src.trust_tier === 'reviewed') score += 0.3

    // Boost Alipur portal/local sources when query clearly asks about Alipur
    if (src.category === 'alipur' && (queryTerms.has('alipur') || queryTerms.has('alipura') || queryTerms.has('allipura'))) {
      score += 1.5
    }
    // Boost official authority source automatically when that Marja is requested
    if (authority && src.authority === authority) {
      score += 2.0
    }
    return { src, score }
  })

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, maxSources).map((s) => s.src)
}

/**
 * Conditional freshness check for a known document URL using ETag / Last-Modified headers
 * and/or content hash comparison. Always runs through SSRF-hardened `safeFetch`.
 */
export async function checkUrlFreshness({
  url,
  knownHash = null,
  etag = null,
  lastModified = null,
  fetchOptions = {},
} = {}) {
  try {
    const extraHeaders = {}
    if (etag) extraHeaders['if-none-match'] = etag
    if (lastModified) extraHeaders['if-modified-since'] = lastModified

    const res = await safeFetch(url, {
      ...fetchOptions,
      extraHeaders,
      allowNotModified: true,
      timeoutMs: Math.min(fetchOptions.timeoutMs ?? 4000, 4000),
      allowedTypes: ['text/html', 'application/xhtml+xml', 'application/pdf'],
    })

    if (res.status === 304 || res.notModified) {
      return {
        checked: true,
        fresh: true,
        changed: false,
        status: 304,
        etag: res.headers.etag || etag || null,
        last_modified: res.headers['last-modified'] || lastModified || null,
      }
    }

    const isPdf = res.contentType === 'application/pdf' || url.toLowerCase().endsWith('.pdf')
    const extracted = isPdf ? null : extractHtmlDocument(res.text(), res.url)
    const contentHash = extracted
      ? sha(`${extracted.title}|${extracted.content}`)
      : sha(res.buffer)

    return {
      checked: true,
      fresh: true,
      changed: Boolean(knownHash && contentHash !== knownHash),
      status: res.status,
      content_hash: contentHash,
      etag: res.headers.etag || null,
      last_modified: res.headers['last-modified'] || null,
      document: extracted,
    }
  } catch (error) {
    logger.warn('freshness_check_failed', { url, code: error.code || 'FRESHNESS_CHECK_ERROR' })
    return { checked: false, fresh: false, changed: false, error: error.code || 'FRESHNESS_CHECK_ERROR' }
  }
}

function scoreDiscoveredTarget(url, titleOrText, queryTerms) {
  const tokens = tokenize(`${url} ${titleOrText || ''}`)
  let score = 0
  for (const tok of tokens) {
    if (queryTerms.has(tok)) score += queryTerms.get(tok) ?? 1
  }
  return score
}

async function discoverCandidateUrlsForSource(source, queryTerms, fetchOptions) {
  const policy = source.crawl_policy || {}
  const targets = []

  if (policy.feed_url) {
    try {
      const feed = await discoverFeedEntries(policy.feed_url, {
        maxEntries: 25,
        fetchOptions: { ...fetchOptions, timeoutMs: Math.min(fetchOptions.timeoutMs ?? 3000, 3000) },
      })
      for (const entry of feed.entries || []) {
        const s = scoreDiscoveredTarget(entry.url, `${entry.title || ''} ${entry.content || ''}`, queryTerms)
        if (s > 0) targets.push({ url: entry.url, score: s + 0.5, feedEntry: entry })
      }
    } catch (error) {
      logger.warn('live_feed_discovery_failed', { source_id: source.source_id, code: error.code })
    }
  }

  if (!targets.length && policy.sitemap_url) {
    try {
      const map = await discoverSitemapUrls(policy.sitemap_url, {
        maxSitemaps: 2,
        maxUrls: 40,
        fetchOptions: { ...fetchOptions, timeoutMs: Math.min(fetchOptions.timeoutMs ?? 3000, 3000) },
      })
      for (const entry of map.urls || []) {
        const s = scoreDiscoveredTarget(entry.url, '', queryTerms)
        if (s > 0) targets.push({ url: entry.url, score: s })
      }
    } catch (error) {
      logger.warn('live_sitemap_discovery_failed', { source_id: source.source_id, code: error.code })
    }
  }

  targets.sort((a, b) => b.score - a.score)
  if (!targets.some((t) => t.url === source.base_url)) {
    targets.push({ url: source.base_url, score: 0.1 })
  }
  return targets
}

/**
 * Searches ONLY approved, verified & enabled sources in `alipur_sources` when stored
 * knowledge is missing or low-confidence. Never crawls arbitrary open-web URLs and never
 * writes unreviewed chunks as approved in Firestore.
 */
export async function searchApprovedLiveSources({
  query,
  authority = null,
  category = null,
  limit = 4,
  sourcesRegistry = null,
  fetchOptions = {},
  timeoutMs = 5500,
  maxSources = 2,
  maxPagesPerSource = 2,
} = {}) {
  const cleanQuery = String(query || '').trim()
  if (!cleanQuery) {
    return {
      sources: [],
      confidence: { level: 'none', score: 0, term_coverage: 0, top_lexical: 0, top_semantic: 0, has_verified_source: false, reason: 'empty_query' },
      method: 'live_verified_v1',
      checked_sources: 0,
      cache_hit: false,
    }
  }

  const useCache = !sourcesRegistry && !fetchOptions.transport
  const cacheKey = `${cleanQuery.slice(0, 300)}|${authority || ''}|${category || ''}|${limit}`
  liveSearchMetrics.queries_total += 1
  if (useCache) {
    const hit = liveSearchCache.get(cacheKey)
    if (hit && hit.expiresAt > Date.now()) {
      liveSearchCache.delete(cacheKey)
      liveSearchCache.set(cacheKey, hit)
      liveSearchMetrics.hits += 1
      return { ...hit.value, cache_hit: true }
    }
    liveSearchMetrics.misses += 1
  }

  const registry = Array.isArray(sourcesRegistry)
    ? sourcesRegistry
    : await loadVerifiedSources().catch(() => [])

  const selectedSources = selectEligibleLiveSources(registry, {
    query: cleanQuery,
    authority,
    category,
    maxSources,
  })

  if (!selectedSources.length) {
    return {
      sources: [],
      confidence: { level: 'none', score: 0, term_coverage: 0, top_lexical: 0, top_semantic: 0, has_verified_source: false, reason: 'no_verified_live_sources' },
      method: 'live_verified_v1',
      checked_sources: 0,
      cache_hit: false,
    }
  }

  const deadline = Date.now() + timeoutMs
  const expanded = expandMultilingualQuery(cleanQuery)
  const liveChunks = []
  let checkedSources = 0

  for (const source of selectedSources) {
    if (Date.now() >= deadline) break
    checkedSources += 1
    const sourceTimeout = Math.max(1200, Math.min(3500, deadline - Date.now()))
    const perFetchOpts = {
      ...fetchOptions,
      timeoutMs: sourceTimeout,
      respectRobots: source.crawl_policy?.respect_robots !== false,
    }

    try {
      const targets = await discoverCandidateUrlsForSource(source, expanded.termWeights, perFetchOpts)
      const pagesToFetch = targets.slice(0, maxPagesPerSource)

      for (const target of pagesToFetch) {
        if (Date.now() >= deadline) break
        const isPdf = source.source_type === 'pdf' || target.url.toLowerCase().endsWith('.pdf')
        let extracted = null
        try {
          if (target.feedEntry && target.feedEntry.content && target.feedEntry.content.length >= 160) {
            extracted = {
              kind: 'feed_entry',
              title: target.feedEntry.title,
              canonical_url: target.feedEntry.url,
              source_url: target.feedEntry.url,
              source_name: target.feedEntry.source_name || source.title,
              author: target.feedEntry.author || null,
              published_at: target.feedEntry.published_at || null,
              content: target.feedEntry.content,
            }
          } else {
            extracted = isPdf
              ? await fetchAndExtractPdf(target.url, perFetchOpts)
              : await fetchAndExtractHtml(target.url, perFetchOpts)
          }
        } catch (pageError) {
          logger.warn('live_search_page_failed', {
            source_id: source.source_id,
            url: target.url,
            code: pageError.code || 'LIVE_PAGE_FAILED',
          })
          continue
        }

        if (!extracted) continue
        const chunks = chunkStructuredDocument(extracted, {
          source_id: source.source_id,
          source_name: extracted.source_name || source.title,
          source_type: source.source_type,
          category: source.category,
          authority: source.authority || null,
        })

        const fetchedAt = new Date().toISOString()
        for (const chunk of chunks.slice(0, 12)) {
          liveChunks.push({
            ...chunk,
            // Only chunks extracted directly from a verified + enabled alipur_sources domain are temporarily eligible in memory
            review_status: 'approved',
            trust_tier: source.trust_tier || 'live_verified',
            verification_status: 'verified',
            live: true,
            fetched_at: fetchedAt,
          })
        }
      }
    } catch (sourceError) {
      logger.warn('live_search_source_failed', {
        source_id: source.source_id,
        code: sourceError.code || 'LIVE_SOURCE_FAILED',
      })
    }
  }

  const ranked = rankChunks({
    query: cleanQuery,
    queryEmbedding: null,
    chunks: liveChunks,
    authority,
    category,
    limit,
  })

  // Filter out barely-matching live chunks so unrelated landing pages don't fabricate support
  const relevant = ranked.results.filter((r) => (r.scores.term_coverage ?? 0) >= 0.25 || (r.scores.lexical ?? 0) >= 0.7)

  const sources = relevant.map(({ chunk, scores }) => ({
    id: chunk.id,
    score: Number((scores.rerank ?? scores.fused ?? 0).toFixed(5)),
    scores,
    title: chunk.title,
    excerpt: chunk.content,
    source_url: chunk.source_url,
    source_name: chunk.source_name,
    author: chunk.author,
    published_at: chunk.published_at || chunk.fetched_at,
    ingested_at: chunk.fetched_at,
    language: chunk.language,
    category: chunk.category,
    authority: chunk.authority,
    review_status: 'approved',
    document_id: chunk.document_id,
    source_id: chunk.source_id,
    source_type: chunk.source_type,
    source_hash: chunk.source_hash,
    trust_tier: chunk.trust_tier,
    verification_status: 'verified',
    live: true,
    ...(chunk.page_number != null ? { page_number: chunk.page_number } : {}),
    ...(chunk.section_heading ? { section_heading: chunk.section_heading } : {}),
  }))

  const confidence = relevant.length ? ranked.confidence : {
    level: 'none',
    score: 0,
    term_coverage: 0,
    top_lexical: 0,
    top_semantic: 0,
    has_verified_source: false,
    reason: 'no_relevant_live_match',
  }

  const value = {
    sources,
    confidence,
    method: 'live_verified_v1',
    checked_sources: checkedSources,
    cache_hit: false,
  }

  if (useCache) {
    if (liveSearchCache.size >= LIVE_CACHE_MAX) {
      const oldest = liveSearchCache.keys().next().value
      if (oldest !== undefined) liveSearchCache.delete(oldest)
    }
    liveSearchCache.set(cacheKey, { value, expiresAt: Date.now() + LIVE_CACHE_TTL_MS })
  }

  return value
}
