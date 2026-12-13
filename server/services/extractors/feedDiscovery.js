import { load } from 'cheerio'
import { httpsUrl } from '../../lib/validate.js'
import { safeFetch } from '../../lib/safeFetch.js'
import { normalizeTextBlock } from './htmlExtractor.js'

const TRACKING_PARAMS = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'mc_cid', 'mc_eid'])

export function canonicalizeDiscoveredUrl(raw, baseUrl = undefined) {
  let resolved
  try {
    resolved = baseUrl ? new URL(raw, baseUrl).toString() : raw
  } catch {
    return null
  }
  const clean = httpsUrl(resolved, { max: 1200 })
  if (!clean) return null
  const u = new URL(clean)
  u.hash = ''
  for (const key of [...u.searchParams.keys()]) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) u.searchParams.delete(key)
  }
  return u.toString()
}

function stripInlineHtml(raw) {
  if (!raw) return ''
  const $ = load(String(raw))
  return normalizeTextBlock($.text())
}

export function parseSitemapXml(xml, baseUrl) {
  const $ = load(String(xml || ''), { xmlMode: true })
  const sitemaps = []
  const urls = []
  const seen = new Set()

  $('sitemapindex > sitemap, sitemap').each((_, el) => {
    const loc = canonicalizeDiscoveredUrl($(el).find('loc').first().text().trim(), baseUrl)
    if (loc && !seen.has(loc)) {
      seen.add(loc)
      sitemaps.push({
        url: loc,
        lastmod: $(el).find('lastmod').first().text().trim() || null,
      })
    }
  })

  $('urlset > url, url').each((_, el) => {
    // Avoid double-reading <url> inside <sitemap> if non-standard
    if ($(el).parents('sitemap').length) return
    const loc = canonicalizeDiscoveredUrl($(el).find('loc').first().text().trim(), baseUrl)
    if (loc && !seen.has(loc)) {
      seen.add(loc)
      urls.push({
        url: loc,
        lastmod: $(el).find('lastmod').first().text().trim() || null,
        changefreq: $(el).find('changefreq').first().text().trim() || null,
        priority: $(el).find('priority').first().text().trim() || null,
      })
    }
  })

  return {
    kind: sitemaps.length && !urls.length ? 'sitemapindex' : 'urlset',
    sitemaps,
    urls,
  }
}

export function parseFeedXml(xml, feedUrl) {
  const $ = load(String(xml || ''), { xmlMode: true })
  const isAtom = $('feed').length > 0 && $('entry').length > 0
  const isRss = $('rss').length > 0 || $('channel > item').length > 0
  const seen = new Set()
  const entries = []

  if (isAtom) {
    const feedTitle = normalizeTextBlock($('feed > title').first().text()) || null
    $('feed > entry').each((_, el) => {
      const $el = $(el)
      const href =
        $el.find('link[rel="alternate"]').attr('href') ||
        $el.find('link').not('[rel="self"]').first().attr('href') ||
        $el.find('link').first().attr('href') ||
        ''
      const url = canonicalizeDiscoveredUrl(href, feedUrl)
      if (!url || seen.has(url)) return
      seen.add(url)
      const summary = stripInlineHtml($el.find('content').first().text() || $el.find('summary').first().text())
      entries.push({
        url,
        title: normalizeTextBlock($el.find('title').first().text()) || 'Untitled entry',
        content: summary,
        source_name: feedTitle,
        author: normalizeTextBlock($el.find('author > name').first().text()) || null,
        published_at: normalizeTextBlock($el.find('published, updated').first().text()) || null,
      })
    })
    return { kind: 'atom', title: feedTitle, entries }
  }

  if (isRss) {
    const feedTitle = normalizeTextBlock($('channel > title').first().text()) || null
    $('channel > item').each((_, el) => {
      const $el = $(el)
      const href = $el.find('link').first().text().trim() || $el.find('guid[isPermaLink="true"]').first().text().trim()
      const url = canonicalizeDiscoveredUrl(href, feedUrl)
      if (!url || seen.has(url)) return
      seen.add(url)
      const encoded = $el.find('content\\:encoded').first().text() || $el.find('description').first().text()
      entries.push({
        url,
        title: normalizeTextBlock($el.find('title').first().text()) || 'Untitled item',
        content: stripInlineHtml(encoded),
        source_name: feedTitle,
        author: normalizeTextBlock($el.find('dc\\:creator, author').first().text()) || null,
        published_at: normalizeTextBlock($el.find('pubDate').first().text()) || null,
      })
    })
    return { kind: 'rss', title: feedTitle, entries }
  }

  return { kind: 'unknown', title: null, entries: [] }
}

const FEED_AND_XML_TYPES = ['application/xml', 'text/xml', 'application/rss+xml', 'application/atom+xml', 'text/plain']

export async function discoverSitemapUrls(rootSitemapUrl, {
  maxSitemaps = 8,
  maxUrls = 200,
  fetchOptions = {},
} = {}) {
  const queue = [canonicalizeDiscoveredUrl(rootSitemapUrl)].filter(Boolean)
  const visitedSitemaps = new Set()
  const discoveredUrls = new Map()

  while (queue.length > 0 && visitedSitemaps.size < maxSitemaps && discoveredUrls.size < maxUrls) {
    const sitemapUrl = queue.shift()
    if (!sitemapUrl || visitedSitemaps.has(sitemapUrl)) continue
    visitedSitemaps.add(sitemapUrl)

    const res = await safeFetch(sitemapUrl, {
      ...fetchOptions,
      allowedTypes: FEED_AND_XML_TYPES,
      maxBytes: fetchOptions.maxBytes ?? 4 * 1024 * 1024,
    })
    const parsed = parseSitemapXml(res.text(), res.url)

    for (const child of parsed.sitemaps) {
      if (!visitedSitemaps.has(child.url) && queue.length + visitedSitemaps.size < maxSitemaps * 2) {
        queue.push(child.url)
      }
    }
    for (const entry of parsed.urls) {
      if (!discoveredUrls.has(entry.url)) {
        discoveredUrls.set(entry.url, entry)
        if (discoveredUrls.size >= maxUrls) break
      }
    }
  }

  return {
    sitemaps_processed: visitedSitemaps.size,
    urls: [...discoveredUrls.values()],
  }
}

export async function discoverFeedEntries(feedUrl, { maxEntries = 100, fetchOptions = {} } = {}) {
  const res = await safeFetch(feedUrl, {
    ...fetchOptions,
    allowedTypes: FEED_AND_XML_TYPES,
    maxBytes: fetchOptions.maxBytes ?? 2 * 1024 * 1024,
  })
  const parsed = parseFeedXml(res.text(), res.url)
  return {
    kind: parsed.kind,
    title: parsed.title,
    entries: parsed.entries.slice(0, maxEntries),
  }
}
