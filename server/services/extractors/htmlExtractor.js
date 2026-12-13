import { load } from 'cheerio'
import { parseHTML } from 'linkedom'
import { Readability } from '@mozilla/readability'
import { httpsUrl } from '../../lib/validate.js'
import { safeFetch } from '../../lib/safeFetch.js'

const BLOCKED_TAGS = 'script, style, noscript, template, iframe, svg, canvas, nav, footer, aside, form, [role="navigation"], [role="banner"], [role="contentinfo"], .sidebar, .nav, .navbar, .footer, .cookie-banner'

const NON_HTML_ASSET_RE = /\.(?:css|js|mjs|json|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|mp4|webm|mp3|wav|ogg|m4a|zip|tar|gz|rar|7z|dmg|exe|apk|xml)$/i
const IGNORED_UTILITY_PATH_RE = /(?:^|\/)(?:wp-login\.php|xmlrpc\.php|wp-json\/|cdn-cgi\/|cart|checkout|my-account|login|logout|signin|signup|register)(?:\/|$)/i
const PAGINATION_PATH_RE = /(?:\/page\/\d+|[?&](?:page|paged|p)=\d+)/i

export function normalizeSiteHost(hostname) {
  return String(hostname || '').trim().toLowerCase().replace(/^www\./, '')
}

export function normalizeTextBlock(input) {
  return String(input || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function extractLinksFromHtml(rawHtml, pageUrl, siteHosts = null) {
  const html = String(rawHtml || '')
  const $ = load(html)
  let parsedBase
  try {
    parsedBase = new URL(pageUrl)
  } catch {
    return { links: [], paginationLinks: [], sitemaps: [], feeds: [] }
  }

  const allowedHosts = siteHosts instanceof Set && siteHosts.size
    ? siteHosts
    : new Set([normalizeSiteHost(parsedBase.hostname)])

  const sitemaps = []
  const feeds = []
  const paginationLinks = []
  const links = []
  const seen = new Set()

  const normalizeCandidate = (rawHref) => {
    const trimmed = String(rawHref || '').trim()
    if (!trimmed || trimmed.startsWith('#') || /^(?:mailto|tel|javascript|data|blob):/i.test(trimmed)) return null
    let resolved
    try {
      resolved = new URL(trimmed, parsedBase)
    } catch {
      return null
    }
    if (resolved.protocol !== 'https:' || resolved.username || resolved.password) return null
    if (resolved.port && resolved.port !== '443') return null
    resolved.hash = ''
    for (const k of [...resolved.searchParams.keys()]) {
      if (/^(?:utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(k)) resolved.searchParams.delete(k)
    }
    return resolved
  }

  $('link[rel="sitemap"]').each((_, el) => {
    const resolved = normalizeCandidate($(el).attr('href'))
    if (resolved && allowedHosts.has(normalizeSiteHost(resolved.hostname))) {
      const s = resolved.toString()
      if (!sitemaps.includes(s)) sitemaps.push(s)
    }
  })

  $('link[rel="alternate"]').each((_, el) => {
    const type = String($(el).attr('type') || '').toLowerCase()
    if (!type.includes('rss') && !type.includes('atom') && !type.includes('xml')) return
    const resolved = normalizeCandidate($(el).attr('href'))
    if (resolved && allowedHosts.has(normalizeSiteHost(resolved.hostname))) {
      const f = resolved.toString()
      if (!feeds.includes(f)) feeds.push(f)
    }
  })

  const considerLink = (rawHref, isExplicitPagination = false) => {
    const resolved = normalizeCandidate(rawHref)
    if (!resolved) return
    if (!allowedHosts.has(normalizeSiteHost(resolved.hostname))) return
    if (IGNORED_UTILITY_PATH_RE.test(resolved.pathname)) return
    const isPdf = /\.pdf$/i.test(resolved.pathname)
    if (!isPdf && NON_HTML_ASSET_RE.test(resolved.pathname)) return
    const urlStr = resolved.toString()
    if (seen.has(urlStr)) return
    seen.add(urlStr)

    if (isExplicitPagination || PAGINATION_PATH_RE.test(`${resolved.pathname}${resolved.search}`)) {
      paginationLinks.push(urlStr)
    } else {
      links.push(urlStr)
    }
  }

  $('link[rel="next"]').each((_, el) => considerLink($(el).attr('href'), true))
  $('a[rel="next"], .pagination a, .nav-links a, .pager a, a.next, a.page-numbers').each((_, el) =>
    considerLink($(el).attr('href'), true),
  )
  $('a[href]').each((_, el) => considerLink($(el).attr('href'), false))

  return { links, paginationLinks, sitemaps, feeds }
}

function detectLanguageHint(htmlLang, textSample) {
  if (typeof htmlLang === 'string' && htmlLang.trim()) {
    return htmlLang.trim().toLowerCase().split(/[-_]/)[0].slice(0, 12)
  }
  const sample = String(textSample || '').slice(0, 1500)
  if (/[\u0C80-\u0CFF]/.test(sample)) return 'kn'
  if (/[\u0600-\u06FF]/.test(sample)) return 'ur'
  return null
}

function parseJsonLd($) {
  const items = []
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html()
    if (!raw || raw.length > 100_000) return
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) items.push(...parsed)
      else if (parsed && typeof parsed === 'object') items.push(parsed)
    } catch {
      // Ignore malformed JSON-LD blocks on untrusted web pages
    }
  })
  return items
}

function pickJsonLdField(items, keys) {
  for (const item of items) {
    const graph = Array.isArray(item?.['@graph']) ? item['@graph'] : [item]
    for (const node of graph) {
      if (!node || typeof node !== 'object') continue
      for (const k of keys) {
        const val = node[k]
        if (typeof val === 'string' && val.trim()) return val.trim()
        if (Array.isArray(val) && val[0]?.name) return String(val[0].name).trim()
        if (val && typeof val === 'object' && typeof val.name === 'string' && val.name.trim()) return val.name.trim()
      }
    }
  }
  return null
}

function extractSectionsFromHtml(htmlFragment, fallbackTitle) {
  const $ = load(htmlFragment || '')
  $(BLOCKED_TAGS).remove()

  const sections = []
  let current = { heading: fallbackTitle || null, level: 1, parts: [] }

  const flush = () => {
    const text = normalizeTextBlock(current.parts.join('\n\n'))
    if (text) sections.push({ heading: current.heading, level: current.level, text })
  }

  const root = $('article').first().length ? $('article').first() : $('main').first().length ? $('main').first() : $('body')
  const nodes = root.find('h1, h2, h3, h4, p, li, blockquote, pre, td, th')

  if (nodes.length) {
    nodes.each((_, el) => {
      const tag = el.tagName?.toLowerCase()
      const text = normalizeTextBlock($(el).text())
      if (!text) return
      if (/^h[1-4]$/.test(tag)) {
        flush()
        current = { heading: text.slice(0, 240), level: Number(tag[1]), parts: [] }
      } else if (!$(el).parents('p, blockquote, li').length) {
        current.parts.push(text)
      }
    })
    flush()
  } else {
    const bodyText = normalizeTextBlock(root.text())
    if (bodyText) sections.push({ heading: fallbackTitle || null, level: 1, text: bodyText })
  }

  return sections
}

export function extractHtmlDocument(html, sourceUrl) {
  const rawHtml = String(html || '')
  const $ = load(rawHtml)
  const jsonLd = parseJsonLd($)

  const parsedUrl = new URL(sourceUrl)
  const rawCanonical = $('link[rel="canonical"]').attr('href') || $('meta[property="og:url"]').attr('content')
  const resolvedCanonical = rawCanonical ? (() => { try { return httpsUrl(new URL(rawCanonical, parsedUrl).toString()) } catch { return null } })() : null
  // Guard against misconfigured CMS sites setting <link rel="canonical" href="https://site.com/"> on subpages
  const isBogusRootCollapse = (() => {
    if (!resolvedCanonical) return false
    try {
      const can = new URL(resolvedCanonical)
      const sourceHasSubpath = parsedUrl.pathname && parsedUrl.pathname !== '/'
      const canonicalIsRoot = !can.pathname || can.pathname === '/'
      const sameSite = normalizeSiteHost(can.hostname) === normalizeSiteHost(parsedUrl.hostname)
      return sameSite && sourceHasSubpath && canonicalIsRoot && !can.search
    } catch {
      return false
    }
  })()
  const canonicalUrl = resolvedCanonical && !isBogusRootCollapse ? resolvedCanonical : sourceUrl

  const metaTitle =
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('title').first().text() ||
    $('h1').first().text()

  const author =
    $('meta[name="author"]').attr('content')?.trim() ||
    $('meta[property="article:author"]').attr('content')?.trim() ||
    pickJsonLdField(jsonLd, ['author', 'creator']) ||
    $('.byline, .author').first().text().trim().slice(0, 200) ||
    null

  const organization =
    $('meta[property="og:site_name"]').attr('content')?.trim() ||
    $('meta[name="publisher"]').attr('content')?.trim() ||
    pickJsonLdField(jsonLd, ['publisher', 'sourceOrganization']) ||
    parsedUrl.hostname.replace(/^www\./, '')

  const publishedAt =
    $('meta[property="article:published_time"]').attr('content')?.trim() ||
    $('meta[name="date"]').attr('content')?.trim() ||
    $('meta[name="pubdate"]').attr('content')?.trim() ||
    $('time[datetime]').first().attr('datetime')?.trim() ||
    pickJsonLdField(jsonLd, ['datePublished', 'dateCreated']) ||
    null

  const description =
    $('meta[name="description"]').attr('content')?.trim() ||
    $('meta[property="og:description"]').attr('content')?.trim() ||
    null

  const keywordsRaw = $('meta[name="keywords"]').attr('content') || ''
  const keywords = keywordsRaw.split(',').map((k) => k.trim()).filter(Boolean).slice(0, 25)

  const headings = []
  $('h1, h2, h3, h4').each((_, el) => {
    const text = normalizeTextBlock($(el).text())
    if (text && headings.length < 100) {
      headings.push({ level: Number(el.tagName.slice(1)), text: text.slice(0, 240) })
    }
  })

  // Clean DOM clone before Readability extraction
  const { document } = parseHTML(rawHtml)
  for (const el of document.querySelectorAll('script, style, noscript, iframe, svg')) el.remove()

  let article = null
  try {
    article = new Readability(document).parse()
  } catch {
    article = null
  }

  const title = normalizeTextBlock(article?.title || metaTitle || 'Untitled page').slice(0, 500)
  const sectionsFromArticle = article?.content ? extractSectionsFromHtml(article.content, title) : []
  const fallbackSections = sectionsFromArticle.length ? sectionsFromArticle : extractSectionsFromHtml(rawHtml, title)

  const combinedText = normalizeTextBlock(
    fallbackSections.length
      ? fallbackSections.map((s) => (s.heading && s.heading !== title ? `${s.heading}\n${s.text}` : s.text)).join('\n\n')
      : article?.textContent || '',
  )

  const htmlLang = $('html').attr('lang') || $('meta[property="og:locale"]').attr('content') || ''
  const language = detectLanguageHint(htmlLang, combinedText)

  return {
    kind: 'webpage',
    title,
    canonical_url: canonicalUrl,
    source_url: canonicalUrl,
    source_name: organization,
    organization,
    author,
    published_at: publishedAt ? publishedAt.slice(0, 120) : null,
    language,
    headings,
    sections: fallbackSections,
    content: combinedText,
    metadata: {
      description,
      keywords,
      og_type: $('meta[property="og:type"]').attr('content')?.trim() || null,
      json_ld_types: jsonLd.map((n) => n?.['@type']).filter(Boolean).slice(0, 10),
    },
  }
}

export async function fetchAndExtractHtml(url, fetchOptions = {}) {
  const res = await safeFetch(url, {
    ...fetchOptions,
    allowedTypes: ['text/html', 'application/xhtml+xml'],
    maxBytes: fetchOptions.maxBytes ?? 2 * 1024 * 1024,
  })
  return extractHtmlDocument(res.text(), res.url)
}
