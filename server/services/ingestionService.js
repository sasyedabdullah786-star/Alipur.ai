import { createHash, randomUUID } from 'node:crypto'
import { load as loadHtml } from 'cheerio'
import { getKnowledgeDb } from './firebaseAdmin.js'
import { getOriginSitemaps, safeFetch } from '../lib/safeFetch.js'
import { AppError } from '../lib/errors.js'
import {
  AUTHORITIES,
  CATEGORIES,
  SAFE_ID,
  SOURCE_TYPES,
  httpsUrl,
  int,
  oneOf,
  str,
} from '../lib/validate.js'
import {
  extractHtmlDocument,
  extractLinksFromHtml,
  fetchAndExtractHtml,
  normalizeSiteHost,
  normalizeTextBlock,
} from './extractors/htmlExtractor.js'
import { canonicalizeDiscoveredUrl, discoverFeedEntries, discoverSitemapUrls } from './extractors/feedDiscovery.js'
import { extractPdfBuffer, fetchAndExtractPdf } from './extractors/pdfExtractor.js'
import { chunkStructuredDocument, toFirestoreCompatibleChunk } from './chunker.js'
import {
  CHUNKS_COLLECTION,
  DOCUMENTS_COLLECTION,
  JOBS_COLLECTION,
  SOURCES_COLLECTION,
  makeSourceId,
} from './sourceRegistry.js'

const sha = (v) => createHash('sha256').update(String(v)).digest('hex')

function buildFetchOptions(source, fetchOptions = {}) {
  return {
    respectRobots: source?.crawl_policy?.respect_robots !== false,
    minDelayMs: int(source?.crawl_policy?.rate_limit_ms, 1000, 0, 10000),
    timeoutMs: int(fetchOptions.timeoutMs, 15000, 1000, 30000),
    ...fetchOptions,
  }
}

export function normalizeYoutubeVideoUrl(rawInput) {
  const raw = str(rawInput, { max: 1000 })
  if (!raw) return null
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
    return `https://www.youtube.com/watch?v=${raw}`
  }
  const clean = httpsUrl(raw, { max: 1000 })
  if (!clean) return null
  const u = new URL(clean)
  const host = u.hostname.replace(/^www\./, '').toLowerCase()
  if (host === 'youtu.be') {
    const vid = u.pathname.split('/').filter(Boolean)[0]
    return vid ? `https://www.youtube.com/watch?v=${vid}` : null
  }
  if (host === 'youtube.com' || host === 'm.youtube.com') {
    if (u.pathname === '/watch' && u.searchParams.get('v')) {
      return `https://www.youtube.com/watch?v=${u.searchParams.get('v')}`
    }
    const parts = u.pathname.split('/').filter(Boolean)
    if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
      return `https://www.youtube.com/watch?v=${parts[1]}`
    }
  }
  return null
}

async function resolveYoutubeChannelFeedUrl(rawInput, fetchOptions) {
  const clean = httpsUrl(rawInput, { max: 1000 })
  if (!clean) throw new AppError('Provide a valid public HTTPS YouTube channel or feed URL.', { status: 400, code: 'INVALID_YOUTUBE_URL' })
  const u = new URL(clean)
  const host = u.hostname.replace(/^www\./, '').toLowerCase()
  if (!['youtube.com', 'm.youtube.com'].includes(host)) {
    throw new AppError('Only youtube.com channel URLs or YouTube Atom feeds are accepted.', { status: 400, code: 'INVALID_YOUTUBE_URL' })
  }
  if (u.pathname === '/feeds/videos.xml' && u.searchParams.get('channel_id')) {
    return u.toString()
  }
  const parts = u.pathname.split('/').filter(Boolean)
  if (parts[0] === 'channel' && parts[1] && /^UC[a-zA-Z0-9_-]+$/.test(parts[1])) {
    return `https://www.youtube.com/feeds/videos.xml?channel_id=${parts[1]}`
  }
  // Resolve handle / custom channel URL to its Atom feed via RSS <link> tag
  const res = await safeFetch(clean, {
    ...fetchOptions,
    allowedTypes: ['text/html', 'application/xhtml+xml'],
    maxBytes: 1500 * 1024,
  })
  const $ = loadHtml(res.text())
  const rssHref = $('link[rel="alternate"][type="application/rss+xml"]').attr('href') || ''
  const resolved = canonicalizeDiscoveredUrl(rssHref, res.url)
  if (resolved && resolved.includes('youtube.com/feeds/videos.xml')) return resolved
  const channelIdMatch = res.text().match(/"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{10,})"/)
  if (channelIdMatch) return `https://www.youtube.com/feeds/videos.xml?channel_id=${channelIdMatch[1]}`
  throw new AppError('Could not locate the YouTube channel RSS feed URL. Paste the /channel/UC... or /feeds/videos.xml?channel_id=... URL directly.', {
    status: 422,
    code: 'YOUTUBE_FEED_NOT_FOUND',
  })
}

async function extractYoutubeVideoDocument(rawInput, fetchOptions) {
  const watchUrl = normalizeYoutubeVideoUrl(rawInput)
  if (!watchUrl) throw new AppError('Provide a valid public YouTube video URL or 11-character ID.', { status: 400, code: 'INVALID_YOUTUBE_URL' })
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`

  let oembed = null
  try {
    const res = await safeFetch(oembedUrl, {
      ...fetchOptions,
      allowedTypes: ['application/json'],
      maxBytes: 256 * 1024,
    })
    oembed = JSON.parse(res.text())
  } catch {
    oembed = null
  }

  let pageExtracted = null
  try {
    pageExtracted = await fetchAndExtractHtml(watchUrl, fetchOptions)
  } catch {
    pageExtracted = null
  }

  const title = normalizeTextBlock(oembed?.title || pageExtracted?.title || 'YouTube Video').slice(0, 500)
  const author = normalizeTextBlock(oembed?.author_name || pageExtracted?.author || '') || null
  const description = normalizeTextBlock(
    pageExtracted?.metadata?.description || pageExtracted?.content || `${title}${author ? ` by ${author}` : ''}`,
  )
  const content = normalizeTextBlock([title, author ? `Channel: ${author}` : '', description].filter(Boolean).join('\n\n'))
  if (!content || content.length < 15) {
    throw new AppError('Could not extract metadata or description for that YouTube video.', { status: 422, code: 'EMPTY_EXTRACTION' })
  }

  return {
    kind: 'youtube_video',
    title,
    canonical_url: watchUrl,
    original_url: watchUrl,
    source_url: watchUrl,
    source_name: author || 'YouTube',
    organization: 'YouTube',
    author,
    published_at: pageExtracted?.published_at || null,
    language: pageExtracted?.language || null,
    sections: [{ heading: title, level: 1, text: content }],
    content,
    metadata: {
      provider: 'YouTube oEmbed & HTML metadata',
      author_url: oembed?.author_url || null,
      thumbnail_url: oembed?.thumbnail_url || null,
    },
  }
}

const IGNORED_CRAWL_ASSET_RE = /\.(?:css|js|mjs|json|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|mp4|webm|mp3|wav|ogg|m4a|zip|tar|gz|rar|7z|dmg|exe|apk)$/i
const IGNORED_CRAWL_PATH_RE = /(?:^|\/)(?:wp-login\.php|xmlrpc\.php|wp-json\/|cdn-cgi\/|cart|checkout|my-account|login|logout|signin|signup|register)(?:\/|$)/i

function makeCrawlKey(rawUrl) {
  try {
    const u = new URL(rawUrl)
    const host = normalizeSiteHost(u.hostname)
    const cleanPath = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '/'
    return `${u.protocol}//${host}${cleanPath}${u.search}`
  } catch {
    return String(rawUrl || '')
  }
}

function isEligibleWebsitePageUrl(rawUrl, siteHosts) {
  const clean = canonicalizeDiscoveredUrl(rawUrl)
  if (!clean) return null
  let u
  try {
    u = new URL(clean)
  } catch {
    return null
  }
  if (!siteHosts.has(normalizeSiteHost(u.hostname))) return null
  if (IGNORED_CRAWL_PATH_RE.test(u.pathname)) return null
  if (!/\.pdf$/i.test(u.pathname) && IGNORED_CRAWL_ASSET_RE.test(u.pathname)) return null
  return clean
}

async function fetchHtmlOrPdfPage(url, fetchOptions) {
  if (/\.pdf(\?.*)?$/i.test(url)) {
    const doc = await fetchAndExtractPdf(url, fetchOptions)
    return {
      isPdf: true,
      finalUrl: doc.canonical_url || doc.source_url || url,
      rawHtml: null,
      doc,
    }
  }
  const res = await safeFetch(url, {
    ...fetchOptions,
    allowedTypes: ['text/html', 'application/xhtml+xml', 'application/pdf'],
    maxBytes: fetchOptions.maxBytes ?? 4 * 1024 * 1024,
  })
  if (res.contentType === 'application/pdf') {
    const doc = await extractPdfBuffer(res.buffer, res.url)
    return {
      isPdf: true,
      finalUrl: res.url,
      rawHtml: null,
      doc,
    }
  }
  const rawHtml = res.text()
  const doc = extractHtmlDocument(rawHtml, res.url)
  return {
    isPdf: false,
    finalUrl: res.url,
    rawHtml,
    doc,
  }
}

async function crawlWebsite({
  targetUrl,
  crawlPolicy = null,
  maxPages = 5,
  fetchOptions = {},
}) {
  const seedUrl = canonicalizeDiscoveredUrl(targetUrl)
  if (!seedUrl) throw new AppError('Provide a valid public HTTPS website URL.', { status: 400, code: 'INVALID_URL' })

  const parsedSeed = new URL(seedUrl)
  const siteHosts = new Set([normalizeSiteHost(parsedSeed.hostname)])
  const maxDepth = int(crawlPolicy?.max_depth, 2, 1, 3)

  const discoveredMap = new Map()
  const queuedKeys = new Set()
  const fetchedKeys = new Set()
  const queue = []

  const extractedItems = []
  const errors = []
  let fetchedCount = 0
  let attemptedCount = 0
  let emptySkippedCount = 0

  const addCandidate = (rawUrl, { depth = 1, isPagination = false, originKind = 'link', enqueue = true } = {}) => {
    const eligible = isEligibleWebsitePageUrl(rawUrl, siteHosts)
    if (!eligible) return false
    const key = makeCrawlKey(eligible)
    if (!discoveredMap.has(key) && discoveredMap.size < 500) {
      discoveredMap.set(key, eligible)
    }
    if (enqueue && !queuedKeys.has(key) && !fetchedKeys.has(key)) {
      if (depth <= maxDepth || (isPagination && depth <= maxDepth + 1)) {
        queuedKeys.add(key)
        queue.push({ url: eligible, key, depth, isPagination, originKind })
        return true
      }
    }
    return false
  }

  addCandidate(seedUrl, { depth: 0, originKind: 'seed', enqueue: true })

  // 1. Always fetch seed URL first so redirects, HTML links, <link rel="sitemap|alternate">, and robots sitemaps can be inspected.
  const firstItem = queue.shift()
  let seedFinalUrl = seedUrl
  let seedHtml = null
  let seedLinks = { links: [], paginationLinks: [], sitemaps: [], feeds: [] }

  if (firstItem) {
    attemptedCount += 1
    fetchedKeys.add(firstItem.key)
    try {
      const page = await fetchHtmlOrPdfPage(firstItem.url, fetchOptions)
      fetchedCount += 1
      seedFinalUrl = page.finalUrl || firstItem.url
      try {
        siteHosts.add(normalizeSiteHost(new URL(seedFinalUrl).hostname))
      } catch {
        // ignore
      }
      fetchedKeys.add(makeCrawlKey(seedFinalUrl))

      const body = normalizeTextBlock(page.doc?.content || '')
      if (body.length >= 30) {
        extractedItems.push({
          ...page.doc,
          original_url: firstItem.url,
          source_type: page.isPdf ? 'pdf' : 'website',
        })
      } else {
        emptySkippedCount += 1
      }

      if (!page.isPdf && page.rawHtml) {
        seedHtml = page.rawHtml
        seedLinks = extractLinksFromHtml(seedHtml, seedFinalUrl, siteHosts)
      }
    } catch (err) {
      errors.push({ url: firstItem.url, code: err.code || 'EXTRACTION_FAILED', error: err.message })
    }
  }

  // 2. Discover candidate URLs via sitemaps (configured, robots.txt Sitemap:, <link rel="sitemap">, and silent default probes), RSS/Atom feeds, and seed HTML links.
  const seedOrigin = (() => {
    try { return new URL(seedFinalUrl).origin } catch { return parsedSeed.origin }
  })()

  const explicitSitemaps = []
  const configuredSitemap = crawlPolicy?.sitemap_url ? canonicalizeDiscoveredUrl(crawlPolicy.sitemap_url) : null
  if (configuredSitemap) explicitSitemaps.push(configuredSitemap)
  for (const s of seedLinks.sitemaps) {
    if (!explicitSitemaps.includes(s)) explicitSitemaps.push(s)
  }
  const robotsSitemaps = fetchOptions.respectRobots !== false ? await getOriginSitemaps(seedFinalUrl, fetchOptions) : []
  for (const s of robotsSitemaps) {
    if (!explicitSitemaps.includes(s)) explicitSitemaps.push(s)
  }

  const probeSitemaps = []
  for (const defaultPath of ['/sitemap.xml', '/sitemap_index.xml']) {
    const candidate = `${seedOrigin}${defaultPath}`
    if (!explicitSitemaps.includes(candidate)) probeSitemaps.push(candidate)
  }

  const processSitemapCandidate = async (sitemapUrl, { silent = false } = {}) => {
    try {
      const discovery = await discoverSitemapUrls(sitemapUrl, {
        maxSitemaps: 6,
        maxUrls: Math.max(maxPages * 12, 120),
        fetchOptions,
      })
      for (const entry of discovery.urls) {
        addCandidate(entry.url, { depth: 1, originKind: 'sitemap', enqueue: true })
      }
      return discovery.urls.length > 0
    } catch (err) {
      if (!silent && err?.code && !['UPSTREAM_HTTP_ERROR', 'UNSUPPORTED_CONTENT_TYPE'].includes(err.code)) {
        errors.push({ url: sitemapUrl, code: err.code, error: err.message })
      }
      return false
    }
  }

  for (const smUrl of explicitSitemaps.slice(0, 4)) {
    await processSitemapCandidate(smUrl, { silent: false })
  }
  // Only probe standard /sitemap.xml and /sitemap_index.xml silently if explicit sitemaps yielded none or weren't declared
  if (explicitSitemaps.length === 0) {
    for (const smUrl of probeSitemaps) {
      const found = await processSitemapCandidate(smUrl, { silent: true })
      if (found) break
    }
  }

  const feedCandidates = []
  if (crawlPolicy?.feed_url) {
    const cf = canonicalizeDiscoveredUrl(crawlPolicy.feed_url)
    if (cf) feedCandidates.push(cf)
  }
  for (const f of seedLinks.feeds) {
    if (!feedCandidates.includes(f)) feedCandidates.push(f)
  }
  for (const feedUrl of feedCandidates.slice(0, 2)) {
    try {
      const feed = await discoverFeedEntries(feedUrl, {
        maxEntries: Math.max(maxPages * 5, 50),
        fetchOptions,
      })
      for (const entry of feed.entries) {
        addCandidate(entry.url, { depth: 1, originKind: 'feed', enqueue: true })
      }
    } catch {
      // Optional feed discovery failure must not break website crawling
    }
  }

  // Enqueue pagination and internal links found on the seed page
  for (const pUrl of seedLinks.paginationLinks) {
    addCandidate(pUrl, { depth: 1, isPagination: true, originKind: 'pagination', enqueue: true })
  }
  for (const lUrl of seedLinks.links) {
    addCandidate(lUrl, { depth: 1, originKind: 'link', enqueue: true })
  }

  // 3. Bounded BFS crawl over discovered internal URLs up to maxPages total fetched attempts
  while (queue.length > 0 && attemptedCount < maxPages) {
    const item = queue.shift()
    if (!item || fetchedKeys.has(item.key)) continue
    attemptedCount += 1
    fetchedKeys.add(item.key)

    try {
      const page = await fetchHtmlOrPdfPage(item.url, fetchOptions)
      fetchedCount += 1
      const finalUrl = page.finalUrl || item.url
      fetchedKeys.add(makeCrawlKey(finalUrl))

      const body = normalizeTextBlock(page.doc?.content || '')
      if (body.length >= 30) {
        extractedItems.push({
          ...page.doc,
          original_url: item.url,
          source_type: page.isPdf ? 'pdf' : 'website',
        })
      } else {
        emptySkippedCount += 1
      }

      if (!page.isPdf && page.rawHtml) {
        const childLinks = extractLinksFromHtml(page.rawHtml, finalUrl, siteHosts)
        const nextDepth = item.depth + 1
        for (const pUrl of childLinks.paginationLinks) {
          addCandidate(pUrl, { depth: nextDepth, isPagination: true, originKind: 'pagination', enqueue: true })
        }
        for (const lUrl of childLinks.links) {
          addCandidate(lUrl, { depth: nextDepth, isPagination: false, originKind: 'link', enqueue: true })
        }
      }
    } catch (err) {
      errors.push({ url: item.url, code: err.code || 'EXTRACTION_FAILED', error: err.message })
    }
  }

  return {
    discoveredUrls: [...discoveredMap.values()],
    queuedCount: attemptedCount,
    fetchedCount,
    extractedItems,
    emptySkippedCount,
    errors,
  }
}

async function discoverAndExtract({
  targetUrl,
  sourceType,
  crawlPolicy = null,
  maxPages,
  fetchOptions,
  rawVideoOrChannel = null,
}) {
  const discoveredUrls = []
  const extractedItems = []
  const errors = []
  let fetchedCount = 0
  let queuedCount = 0
  let emptySkippedCount = 0

  if (sourceType === 'website') {
    return crawlWebsite({ targetUrl, crawlPolicy, maxPages, fetchOptions })
  }

  if (sourceType === 'pdf') {
    const url = canonicalizeDiscoveredUrl(targetUrl)
    if (!url) throw new AppError('Provide a valid public HTTPS PDF URL.', { status: 400, code: 'INVALID_URL' })
    discoveredUrls.push(url)
    queuedCount = 1
    try {
      const doc = await fetchAndExtractPdf(url, fetchOptions)
      fetchedCount = 1
      if (normalizeTextBlock(doc.content || '').length >= 30) {
        extractedItems.push({ ...doc, original_url: url, source_type: 'pdf' })
      } else {
        emptySkippedCount += 1
      }
    } catch (err) {
      errors.push({ url, code: err.code || 'PDF_EXTRACTION_FAILED', error: err.message })
    }
    return { discoveredUrls, queuedCount, fetchedCount, extractedItems, emptySkippedCount, errors }
  }

  if (sourceType === 'sitemap') {
    const url = canonicalizeDiscoveredUrl(targetUrl)
    if (!url) throw new AppError('Provide a valid public HTTPS sitemap URL.', { status: 400, code: 'INVALID_URL' })
    const discovery = await discoverSitemapUrls(url, {
      maxSitemaps: 6,
      maxUrls: Math.max(maxPages * 3, 25),
      fetchOptions,
    })
    const seen = new Set()
    for (const entry of discovery.urls) {
      if (!entry.url || seen.has(entry.url)) continue
      seen.add(entry.url)
      discoveredUrls.push(entry.url)
    }
    const batch = discoveredUrls.slice(0, maxPages)
    queuedCount = batch.length
    for (const pageUrl of batch) {
      try {
        if (/\.pdf(\?.*)?$/i.test(pageUrl)) {
          const doc = await fetchAndExtractPdf(pageUrl, fetchOptions)
          fetchedCount += 1
          if (normalizeTextBlock(doc.content || '').length >= 30) {
            extractedItems.push({ ...doc, original_url: pageUrl, source_type: 'pdf' })
          } else {
            emptySkippedCount += 1
          }
        } else {
          const doc = await fetchAndExtractHtml(pageUrl, fetchOptions)
          fetchedCount += 1
          if (normalizeTextBlock(doc.content || '').length >= 30) {
            extractedItems.push({ ...doc, original_url: pageUrl, source_type: 'website' })
          } else {
            emptySkippedCount += 1
          }
        }
      } catch (err) {
        errors.push({ url: pageUrl, code: err.code || 'EXTRACTION_FAILED', error: err.message })
      }
    }
    return { discoveredUrls, queuedCount, fetchedCount, extractedItems, emptySkippedCount, errors }
  }

  if (sourceType === 'rss') {
    const url = canonicalizeDiscoveredUrl(targetUrl)
    if (!url) throw new AppError('Provide a valid public HTTPS RSS or Atom feed URL.', { status: 400, code: 'INVALID_URL' })
    const feed = await discoverFeedEntries(url, { maxEntries: Math.max(maxPages * 3, 25), fetchOptions })
    for (const entry of feed.entries) {
      if (entry.url && !discoveredUrls.includes(entry.url)) discoveredUrls.push(entry.url)
    }
    const batch = feed.entries.slice(0, maxPages)
    queuedCount = batch.length
    for (const entry of batch) {
      try {
        const htmlDoc = await fetchAndExtractHtml(entry.url, fetchOptions)
        fetchedCount += 1
        extractedItems.push({
          ...htmlDoc,
          original_url: entry.url,
          title: htmlDoc.title || entry.title,
          author: htmlDoc.author || entry.author,
          published_at: htmlDoc.published_at || entry.published_at,
          source_name: htmlDoc.source_name || entry.source_name || feed.title,
          source_type: 'rss',
          metadata: { ...(htmlDoc.metadata || {}), feed_title: feed.title, feed_kind: feed.kind },
        })
      } catch (err) {
        if (entry.content && entry.content.length >= 60) {
          fetchedCount += 1
          extractedItems.push({
            kind: 'rss_entry',
            source_type: 'rss',
            title: entry.title,
            original_url: entry.url,
            canonical_url: entry.url,
            source_url: entry.url,
            source_name: entry.source_name || feed.title,
            organization: entry.source_name || feed.title,
            author: entry.author,
            published_at: entry.published_at,
            language: null,
            sections: [{ heading: entry.title, level: 1, text: entry.content }],
            content: entry.content,
            metadata: { feed_title: feed.title, feed_kind: feed.kind, fallback_from_feed: true },
          })
        } else {
          errors.push({ url: entry.url, code: err.code || 'FEED_ENTRY_FAILED', error: err.message })
        }
      }
    }
    return { discoveredUrls, queuedCount, fetchedCount, extractedItems, emptySkippedCount, errors }
  }

  if (sourceType === 'youtube_channel') {
    const feedUrl = await resolveYoutubeChannelFeedUrl(rawVideoOrChannel || targetUrl, fetchOptions)
    const feed = await discoverFeedEntries(feedUrl, { maxEntries: Math.max(maxPages * 2, 20), fetchOptions })
    for (const entry of feed.entries) {
      if (entry.url && !discoveredUrls.includes(entry.url)) discoveredUrls.push(entry.url)
    }
    const batch = feed.entries.slice(0, maxPages)
    queuedCount = batch.length
    for (const entry of batch) {
      try {
        const body = normalizeTextBlock(
          [entry.title, entry.author ? `Channel: ${entry.author}` : '', entry.content].filter(Boolean).join('\n\n'),
        )
        fetchedCount += 1
        if (!body || body.length < 20) {
          emptySkippedCount += 1
          continue
        }
        extractedItems.push({
          kind: 'youtube_video',
          source_type: 'youtube_channel',
          title: entry.title,
          original_url: entry.url,
          canonical_url: entry.url,
          source_url: entry.url,
          source_name: entry.author || feed.title || 'YouTube',
          organization: entry.author || feed.title || 'YouTube',
          author: entry.author,
          published_at: entry.published_at,
          language: null,
          sections: [{ heading: entry.title, level: 1, text: body }],
          content: body,
          metadata: { feed_url: feedUrl, feed_title: feed.title },
        })
      } catch (err) {
        errors.push({ url: entry.url, code: err.code || 'YOUTUBE_ENTRY_FAILED', error: err.message })
      }
    }
    return { discoveredUrls, queuedCount, fetchedCount, extractedItems, emptySkippedCount, errors }
  }

  if (sourceType === 'youtube_video') {
    const target = rawVideoOrChannel || targetUrl
    const normalized = normalizeYoutubeVideoUrl(target)
    if (normalized) discoveredUrls.push(normalized)
    queuedCount = 1
    try {
      const doc = await extractYoutubeVideoDocument(target, fetchOptions)
      fetchedCount = 1
      extractedItems.push(doc)
    } catch (err) {
      errors.push({ url: normalized || String(target || ''), code: err.code || 'YOUTUBE_VIDEO_FAILED', error: err.message })
    }
    return { discoveredUrls, queuedCount, fetchedCount, extractedItems, emptySkippedCount, errors }
  }

  throw new AppError(`Unsupported source_type "${sourceType}".`, { status: 400, code: 'INVALID_SOURCE_TYPE' })
}

function buildDocumentAndChunks(item, { sourceId, sourceType, category, authority, rightsBasis, now }) {
  const originalUrl = item.original_url || item.canonical_url || item.source_url
  const canonicalUrl = item.canonical_url || originalUrl
  const normalizedBody = normalizeTextBlock(item.content || '')
  if (!normalizedBody || normalizedBody.length < 30) {
    return null
  }
  const contentHash = sha(normalizedBody)
  const documentId = sha(`${sourceId || ''}|${canonicalUrl || originalUrl}|${item.title}`).slice(0, 64)

  const documentRecord = {
    document_id: documentId,
    source_id: sourceId,
    original_url: String(originalUrl).slice(0, 1200),
    canonical_url: canonicalUrl ? String(canonicalUrl).slice(0, 1200) : null,
    title: normalizeTextBlock(item.title || 'Untitled source').slice(0, 500),
    author: item.author ? str(item.author, { max: 300 }) : null,
    organization: item.organization || item.source_name ? str(item.organization || item.source_name, { max: 300 }) : null,
    language: item.language ? str(item.language, { max: 40 }) : null,
    publication_date: item.publication_date || item.published_at ? str(item.publication_date || item.published_at, { max: 120 }) : null,
    category,
    authority: category === 'marja' ? authority : null,
    ...(rightsBasis ? { rights_basis: rightsBasis } : {}),
    content_hash: contentHash,
    extraction_status: 'extracted',
    review_status: 'pending',
    document_metadata: {
      ...(item.metadata || {}),
      page_count: Array.isArray(item.pages) ? item.pages.length : null,
      section_count: Array.isArray(item.sections) ? item.sections.length : null,
      source_type: item.source_type || sourceType,
    },
    created_at: now,
    updated_at: now,
  }

  const structuredChunks = chunkStructuredDocument(
    {
      ...item,
      document_id: documentId,
      source_id: sourceId,
      source_type: item.source_type || sourceType,
    },
    {
      category,
      authority: category === 'marja' ? authority : null,
      source_id: sourceId,
      document_id: documentId,
      source_type: item.source_type || sourceType,
      ingested_at: now,
    },
  )

  const chunks = structuredChunks.map((c) => ({
    id: c.id,
    ...toFirestoreCompatibleChunk(c),
  }))

  return { documentRecord, chunks }
}

/**
 * Inspect extracted content, metadata, and chunk samples without persisting anything.
 */
export async function previewTarget({
  url,
  source_type = 'website',
  category = 'general',
  authority = null,
  max_pages = 2,
  raw_input = null,
  fetchOptions = {},
}) {
  const sourceType = oneOf(source_type, SOURCE_TYPES, null)
  if (!sourceType) throw new AppError(`source_type must be one of: ${SOURCE_TYPES.join(', ')}.`, { status: 400, code: 'INVALID_SOURCE_TYPE' })
  const cat = oneOf(category, CATEGORIES, 'general')
  const auth = cat === 'marja' ? oneOf(String(authority || '').toLowerCase(), AUTHORITIES, null) : null
  if (cat === 'marja' && !auth) {
    throw new AppError(`Marja content requires a specific authority: ${AUTHORITIES.join(', ')}.`, { status: 400, code: 'MARJA_AUTHORITY_REQUIRED' })
  }

  const boundedPages = int(max_pages, 2, 1, 5)
  const opts = buildFetchOptions(null, fetchOptions)
  const { discoveredUrls, extractedItems, errors } = await discoverAndExtract({
    targetUrl: url,
    sourceType,
    maxPages: boundedPages,
    fetchOptions: opts,
    rawVideoOrChannel: raw_input,
  })

  const now = new Date().toISOString()
  const sourceId = makeSourceId(canonicalizeDiscoveredUrl(url) || String(raw_input || url), cat, auth)
  const items = extractedItems.map((item) => {
    const built = buildDocumentAndChunks(item, {
      sourceId,
      sourceType,
      category: cat,
      authority: auth,
      rightsBasis: null,
      now,
    })
    return {
      title: item.title,
      original_url: item.original_url,
      canonical_url: item.canonical_url,
      author: item.author || null,
      organization: item.organization || item.source_name || null,
      language: item.language || null,
      publication_date: item.published_at || null,
      category: cat,
      authority: auth,
      content_preview: normalizeTextBlock(item.content || '').slice(0, 2000),
      content_length: (item.content || '').length,
      page_count: Array.isArray(item.pages) ? item.pages.length : null,
      section_count: Array.isArray(item.sections) ? item.sections.length : null,
      document_metadata: item.metadata || {},
      chunk_count: built?.chunks.length || 0,
      sample_chunks: (built?.chunks || []).slice(0, 3).map((c) => ({
        id: c.id,
        section_heading: c.section_heading ?? null,
        page_number: c.page_number ?? null,
        content: c.content.slice(0, 500),
      })),
    }
  })

  return {
    success: true,
    source_type: sourceType,
    discovered_count: discoveredUrls.length,
    discovered_urls: discoveredUrls.slice(0, 25),
    extracted_count: items.length,
    items,
    errors,
  }
}

/**
 * Full Phase 3 ingestion workflow:
 * Source -> Discovery -> safeFetch -> Extraction -> Cleaning -> Classification -> Document creation -> Chunk preparation -> Pending review
 */
export async function ingestTarget({
  source = null,
  url = null,
  source_type = null,
  category = null,
  authority = null,
  title = null,
  raw_input = null,
  trigger = 'manual',
  actor_uid = 'system',
  max_pages = null,
  prepare_only = false,
  fetchOptions = {},
} = {}) {
  const startedAt = new Date().toISOString()
  const resolvedType = oneOf(source_type || source?.source_type, SOURCE_TYPES, null)
  if (!resolvedType) {
    throw new AppError(`source_type must be one of: ${SOURCE_TYPES.join(', ')}.`, { status: 400, code: 'INVALID_SOURCE_TYPE' })
  }

  const resolvedCategory = oneOf(category || source?.category, CATEGORIES, 'general')
  const rawAuth = str((authority ?? source?.authority) || '', { max: 80 }).toLowerCase()
  let resolvedAuthority = null
  if (resolvedCategory === 'marja') {
    if (!AUTHORITIES.includes(rawAuth)) {
      throw new AppError(`Marja ingestion requires a valid authority: ${AUTHORITIES.join(', ')}.`, {
        status: 400,
        code: 'MARJA_AUTHORITY_REQUIRED',
      })
    }
    resolvedAuthority = rawAuth
  }

  let effectiveTargetUrl = url || source?.base_url
  if (resolvedType === 'sitemap' && !url && source?.crawl_policy?.sitemap_url) {
    effectiveTargetUrl = source.crawl_policy.sitemap_url
  }
  if (resolvedType === 'rss' && !url && source?.crawl_policy?.feed_url) {
    effectiveTargetUrl = source.crawl_policy.feed_url
  }

  const boundedPages = int(max_pages, source?.crawl_policy?.max_pages ?? 5, 1, 20)
  const resolvedSourceId = source?.source_id || makeSourceId(
    canonicalizeDiscoveredUrl(effectiveTargetUrl) || normalizeYoutubeVideoUrl(raw_input || effectiveTargetUrl) || String(title || 'ad-hoc'),
    resolvedCategory,
    resolvedAuthority,
  )

  const jobId = `job_${randomUUID().replace(/-/g, '').slice(0, 24)}`
  const opts = buildFetchOptions(source, fetchOptions)

  const {
    discoveredUrls,
    queuedCount,
    fetchedCount,
    extractedItems,
    emptySkippedCount,
    errors,
  } = await discoverAndExtract({
    targetUrl: effectiveTargetUrl,
    sourceType: resolvedType,
    crawlPolicy: source?.crawl_policy || null,
    maxPages: boundedPages,
    fetchOptions: opts,
    rawVideoOrChannel: raw_input || effectiveTargetUrl,
  })

  const now = new Date().toISOString()
  const preparedDocs = []
  const preparedChunks = []
  const seenDocIds = new Set()
  const seenContentHashes = new Set()
  const seenChunkIds = new Set()
  let inBatchDuplicates = 0
  let inBatchShortSkipped = emptySkippedCount

  for (const item of extractedItems) {
    const built = buildDocumentAndChunks(item, {
      sourceId: resolvedSourceId,
      sourceType: resolvedType,
      category: resolvedCategory,
      authority: resolvedAuthority,
      rightsBasis: source?.rights_basis || null,
      now,
    })
    if (!built) {
      inBatchShortSkipped += 1
      continue
    }
    if (seenDocIds.has(built.documentRecord.document_id) || seenContentHashes.has(built.documentRecord.content_hash)) {
      inBatchDuplicates += 1
      continue
    }
    seenDocIds.add(built.documentRecord.document_id)
    seenContentHashes.add(built.documentRecord.content_hash)
    preparedDocs.push(built.documentRecord)

    for (const chunk of built.chunks) {
      if (!seenChunkIds.has(chunk.id) && preparedChunks.length < 400) {
        seenChunkIds.add(chunk.id)
        preparedChunks.push(chunk)
      }
    }
  }

  const finishedAt = new Date().toISOString()
  const runMode = str(trigger, { max: 80, fallback: 'manual' }) === 'test_ingest' ? 'test_ingest' : 'full_ingest'
  const jobBase = {
    job_id: jobId,
    source_id: resolvedSourceId,
    trigger: str(trigger, { max: 80, fallback: 'manual' }),
    run_mode: runMode,
    max_pages_limit: boundedPages,
    status: extractedItems.length === 0 && errors.length > 0 ? 'failed' : errors.length > 0 ? 'partial' : 'completed',
    urls_discovered: discoveredUrls.length,
    urls_queued: queuedCount,
    urls_fetched: fetchedCount,
    pages_extracted: extractedItems.length,
    documents_created: preparedDocs.length,
    documents_skipped: inBatchDuplicates + inBatchShortSkipped,
    duplicate_documents: inBatchDuplicates,
    failed_urls: errors.length,
    chunks_created: preparedChunks.length,
    chunks_skipped: 0,
    errors: errors.slice(0, 25),
    actor_uid: SAFE_ID.test(actor_uid) ? actor_uid : 'system',
    started_at: startedAt,
    finished_at: finishedAt,
  }

  const firstError = errors[0] || null
  const sourceErrorPatch = errors.length > 0
    ? {
        last_error_at: finishedAt,
        last_error_code: str(firstError?.code || 'EXTRACTION_ERROR', { max: 80 }),
        last_error_message: str(firstError?.error || 'Source extraction returned errors.', { max: 300 }),
      }
    : extractedItems.length > 0
      ? {
          last_error_at: null,
          last_error_code: null,
          last_error_message: null,
        }
      : {}

  if (prepare_only) {
    return {
      success: true,
      prepared: true,
      source_id: resolvedSourceId,
      source_type: resolvedType,
      job: jobBase,
      source_update: source?.source_id
        ? { source_id: source.source_id, last_crawled_at: finishedAt, updated_at: finishedAt, ...sourceErrorPatch }
        : null,
      documents: preparedDocs,
      chunks: preparedChunks,
    }
  }

  const db = await getKnowledgeDb()
  if (!db) {
    throw new AppError('Firestore is not configured. Add FIREBASE_PROJECT_ID and server credentials.', {
      status: 503,
      code: 'FIRESTORE_NOT_CONFIGURED',
    })
  }

  // Deduplicate documents by existing document_id + content_hash
  const docRefs = preparedDocs.map((d) => db.collection(DOCUMENTS_COLLECTION).doc(d.document_id))
  const existingDocSnaps = docRefs.length ? await db.getAll(...docRefs) : []
  const unchangedDocIds = new Set()
  const existingDocMeta = new Map()
  existingDocSnaps.forEach((snap) => {
    if (snap.exists) existingDocMeta.set(snap.id, snap.data())
  })

  let docsWritten = 0
  let existingDuplicates = 0
  const docBatch = db.batch()
  preparedDocs.forEach((docRec, idx) => {
    const prev = existingDocMeta.get(docRec.document_id)
    if (prev && prev.content_hash === docRec.content_hash) {
      unchangedDocIds.add(docRec.document_id)
      existingDuplicates += 1
      return
    }
    const toWrite = prev
      ? {
          ...docRec,
          review_status: prev.review_status || 'pending',
          created_at: prev.created_at || docRec.created_at,
        }
      : docRec
    docBatch.set(docRefs[idx], toWrite)
    docsWritten += 1
  })
  if (docsWritten > 0) await docBatch.commit()

  // Deduplicate chunks strictly by content-addressed id (never overwrites approved/rejected chunks)
  const chunkRefs = preparedChunks.map((c) => db.collection(CHUNKS_COLLECTION).doc(c.id))
  const existingChunkSnaps = chunkRefs.length ? await db.getAll(...chunkRefs) : []
  const existingChunkIds = new Set(existingChunkSnaps.filter((s) => s.exists).map((s) => s.id))

  let chunksWritten = 0
  let chunksSkipped = 0
  for (let i = 0; i < preparedChunks.length; i += 200) {
    const slice = preparedChunks.slice(i, i + 200)
    const batch = db.batch()
    let sliceWrites = 0
    slice.forEach((chunk, offset) => {
      if (existingChunkIds.has(chunk.id) || unchangedDocIds.has(chunk.document_id)) {
        chunksSkipped += 1
        return
      }
      const { id, ...data } = chunk
      batch.set(chunkRefs[i + offset], data)
      chunksWritten += 1
      sliceWrites += 1
    })
    if (sliceWrites > 0) await batch.commit()
  }

  const totalDuplicates = inBatchDuplicates + existingDuplicates
  const totalDocsSkipped = totalDuplicates + inBatchShortSkipped
  const finalJob = {
    ...jobBase,
    documents_created: docsWritten,
    documents_skipped: totalDocsSkipped,
    duplicate_documents: totalDuplicates,
    chunks_created: chunksWritten,
    chunks_skipped: chunksSkipped,
  }
  await db.collection(JOBS_COLLECTION).doc(jobId).set(finalJob)

  if (source?.source_id) {
    const srcRef = db.collection(SOURCES_COLLECTION).doc(source.source_id)
    const srcSnap = await srcRef.get()
    if (srcSnap.exists) {
      await srcRef.update({ last_crawled_at: finishedAt, updated_at: finishedAt, ...sourceErrorPatch })
    }
  }

  return {
    success: true,
    prepared: false,
    source_id: resolvedSourceId,
    source_type: resolvedType,
    job: finalJob,
    ingestion: {
      received: extractedItems.length,
      urls_discovered: finalJob.urls_discovered,
      urls_queued: finalJob.urls_queued,
      urls_fetched: finalJob.urls_fetched,
      pages_extracted: finalJob.pages_extracted,
      documents_created: docsWritten,
      documents_skipped: totalDocsSkipped,
      duplicate_documents: totalDuplicates,
      failed_urls: finalJob.failed_urls,
      chunks_written: chunksWritten,
      chunks_skipped_existing: chunksSkipped,
      pending_review: chunksWritten,
      message: 'Imported content is pending human review and cannot be used in answers yet.',
    },
    documents: preparedDocs,
  }
}

export async function reprocessDocument({ documentId, documentRecord = null, actor_uid = 'system', prepare_only = false, fetchOptions = {} }) {
  let doc = documentRecord
  const db = prepare_only ? null : await getKnowledgeDb()
  if (!doc) {
    if (!db) {
      throw new AppError('Firestore is not configured.', { status: 503, code: 'FIRESTORE_NOT_CONFIGURED' })
    }
    const snap = await db.collection(DOCUMENTS_COLLECTION).doc(documentId).get()
    if (!snap.exists) throw new AppError('Document not found.', { status: 404, code: 'DOCUMENT_NOT_FOUND' })
    doc = { document_id: snap.id, ...snap.data() }
  }

  const docType = oneOf(doc.document_metadata?.source_type, SOURCE_TYPES, /\.pdf(\?.*)?$/i.test(doc.original_url) ? 'pdf' : 'website')
  return ingestTarget({
    url: doc.original_url || doc.canonical_url,
    source_type: docType === 'sitemap' || docType === 'rss' ? 'website' : docType,
    category: doc.category || 'general',
    authority: doc.authority || null,
    trigger: 'reprocess',
    actor_uid,
    max_pages: 1,
    prepare_only,
    fetchOptions,
    source: doc.source_id ? { source_id: doc.source_id, category: doc.category || 'general', authority: doc.authority || null, rights_basis: doc.rights_basis || null } : null,
  })
}
