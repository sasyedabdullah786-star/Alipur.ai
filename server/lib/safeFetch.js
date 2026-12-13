import dns from 'node:dns/promises'
import https from 'node:https'
import net from 'node:net'
import { AppError } from './errors.js'
import { isPrivateHost } from './validate.js'

const USER_AGENT = 'AlipurAI-SourceBot/1.0 (+https://alipur.ai; community-knowledge-indexer)'
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024
const DEFAULT_MAX_REDIRECTS = 5
const DEFAULT_DOMAIN_DELAY_MS = 1000
const ROBOTS_TTL_MS = 15 * 60 * 1000
const ROBOTS_MAX_BYTES = 256 * 1024

const robotsCache = new Map()
const domainLastHit = new Map()

export function clearSafeFetchCaches() {
  robotsCache.clear()
  domainLastHit.clear()
}

function parseIpv4(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
}

function isDisallowedIpv4(ip) {
  const n = parseIpv4(ip)
  if (n === null) return true
  const inRange = (cidrBase, prefixBits) => {
    const mask = prefixBits === 0 ? 0 : (0xffffffff << (32 - prefixBits)) >>> 0
    return (n & mask) === (parseIpv4(cidrBase) & mask)
  }
  return (
    inRange('0.0.0.0', 8) ||       // "This" network
    inRange('10.0.0.0', 8) ||      // Private RFC1918
    inRange('100.64.0.0', 10) ||   // Carrier-grade NAT RFC6598
    inRange('127.0.0.0', 8) ||     // Loopback
    inRange('169.254.0.0', 16) ||  // Link-local / cloud metadata
    inRange('172.16.0.0', 12) ||   // Private RFC1918
    inRange('192.0.0.0', 24) ||    // IETF protocol assignments
    inRange('192.0.2.0', 24) ||    // TEST-NET-1
    inRange('192.168.0.0', 16) ||  // Private RFC1918
    inRange('198.18.0.0', 15) ||   // Benchmarking
    inRange('198.51.100.0', 24) || // TEST-NET-2
    inRange('203.0.113.0', 24) ||  // TEST-NET-3
    inRange('224.0.0.0', 4) ||     // Multicast
    inRange('240.0.0.0', 4)        // Reserved / broadcast
  )
}

function expandIpv6Hextets(raw) {
  let addr = raw.toLowerCase().split('%')[0]
  const lastColon = addr.lastIndexOf(':')
  if (addr.includes('.')) {
    const ipv4 = addr.slice(lastColon + 1)
    const n = parseIpv4(ipv4)
    if (n === null) return null
    const hi = ((n >>> 16) & 0xffff).toString(16)
    const lo = (n & 0xffff).toString(16)
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`
  }
  const halves = addr.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - (left.length + right.length)
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null
  const full = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right]
  if (full.length !== 8) return null
  const hextets = full.map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN))
  return hextets.some(Number.isNaN) ? null : hextets
}

export function isDisallowedIp(ip) {
  const normalized = String(ip || '').trim().split('%')[0]
  const family = net.isIP(normalized)
  if (family === 4) return isDisallowedIpv4(normalized)
  if (family === 6) {
    const h = expandIpv6Hextets(normalized)
    if (!h) return true
    const isZeroPrefix = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0
    // Unspecified :: or loopback ::1
    if (isZeroPrefix && h[5] === 0 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true
    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
    if (isZeroPrefix && (h[5] === 0xffff || h[5] === 0)) {
      const ipv4 = `${h[6] >>> 8}.${h[6] & 0xff}.${h[7] >>> 8}.${h[7] & 0xff}`
      return isDisallowedIpv4(ipv4)
    }
    if ((h[0] & 0xfe00) === 0xfc00) return true // fc00::/7 Unique local address
    if ((h[0] & 0xffc0) === 0xfe80) return true // fe80::/10 Link-local
    if ((h[0] & 0xff00) === 0xff00) return true // ff00::/8 Multicast
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true // 100::/64 discard
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true // 2001:db8::/32 documentation
    if (h[0] === 0x2001 && h[1] === 0x0000) return true // Teredo
    if (h[0] === 0x2002) return true // 6to4
    return false
  }
  return true
}

export function validateFetchUrl(rawUrl) {
  let url
  try {
    url = new URL(String(rawUrl || '').trim())
  } catch {
    throw new AppError('Enter a valid public HTTPS URL.', { status: 400, code: 'INVALID_URL' })
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new AppError('Only public HTTPS URLs without embedded credentials are allowed.', { status: 400, code: 'INVALID_URL' })
  }
  if (url.port && url.port !== '443') {
    throw new AppError('Custom ports are not permitted for source fetching.', { status: 400, code: 'INVALID_URL' })
  }
  if (isPrivateHost(url.hostname) || net.isIP(url.hostname)) {
    throw new AppError('Private, local, or IP-literal hosts are blocked.', { status: 400, code: 'PRIVATE_HOST_BLOCKED' })
  }
  return url
}

export async function resolvePublicAddresses(hostname, lookup = dns.lookup) {
  let entries
  try {
    entries = await lookup(hostname, { all: true, verbatim: true })
  } catch {
    throw new AppError(`Could not resolve host ${hostname}.`, { status: 502, code: 'DNS_RESOLUTION_FAILED' })
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new AppError(`No DNS addresses returned for ${hostname}.`, { status: 502, code: 'DNS_RESOLUTION_FAILED' })
  }
  for (const entry of entries) {
    if (!entry?.address || isDisallowedIp(entry.address)) {
      throw new AppError(`Blocked disallowed IP address during DNS check for ${hostname}.`, { status: 403, code: 'DNS_REBINDING_BLOCKED' })
    }
  }
  return entries.map((e) => ({ address: e.address, family: e.family || net.isIP(e.address) }))
}

/* ───────────── robots.txt parser & cache ───────────── */

export function extractSitemapsFromRobots(text, baseOrigin = null) {
  const sitemaps = []
  const seen = new Set()
  const lines = String(text || '').replace(/\r/g, '').split('\n')
  for (const rawLine of lines) {
    const idx = rawLine.indexOf(':')
    if (idx <= 0) continue
    const field = rawLine.slice(0, idx).trim().toLowerCase()
    if (field !== 'sitemap') continue
    const rawVal = rawLine.slice(idx + 1).trim()
    if (!rawVal) continue
    try {
      const resolved = baseOrigin ? new URL(rawVal, baseOrigin).toString() : rawVal
      const validated = validateFetchUrl(resolved).toString()
      if (!seen.has(validated)) {
        seen.add(validated)
        sitemaps.push(validated)
      }
    } catch {
      // Ignore malformed or private sitemap directives in robots.txt
    }
  }
  return sitemaps
}

export function parseRobotsTxt(text, botName = 'AlipurAI') {
  const groups = []
  let current = null
  const lines = String(text || '').replace(/\r/g, '').split('\n')

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0].trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const field = line.slice(0, idx).trim().toLowerCase()
    const value = line.slice(idx + 1).trim()
    if (field === 'user-agent') {
      if (!current || current.hasRules) {
        current = { agents: [], rules: [], crawlDelay: null, hasRules: false }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
    } else if (current) {
      current.hasRules = true
      if (field === 'disallow' || field === 'allow') {
        if (value) current.rules.push({ type: field, pattern: value })
        else if (field === 'disallow') current.rules.push({ type: 'allow', pattern: '/' })
      } else if (field === 'crawl-delay') {
        const sec = Number(value)
        if (Number.isFinite(sec) && sec >= 0) current.crawlDelay = Math.min(30, sec)
      }
    }
  }

  const bot = botName.toLowerCase()
  const specific = groups.filter((g) => g.agents.some((a) => bot.includes(a) && a !== '*'))
  const wild = groups.filter((g) => g.agents.includes('*'))
  const active = specific.length ? specific : wild

  const rules = active.flatMap((g) => g.rules)
  const crawlDelay = active.reduce((acc, g) => (g.crawlDelay != null ? Math.max(acc ?? 0, g.crawlDelay) : acc), null)
  return { rules, crawlDelay }
}

function matchesRobotsPattern(pathWithQuery, pattern) {
  const anchoredEnd = pattern.endsWith('$')
  const raw = anchoredEnd ? pattern.slice(0, -1) : pattern
  const escaped = raw.split('*').map((seg) => seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  const regex = new RegExp(`^${escaped}${anchoredEnd ? '$' : ''}`)
  return regex.test(pathWithQuery)
}

export function isAllowedByRobots(parsed, pathWithQuery) {
  if (!parsed?.rules?.length) return true
  let best = null
  for (const rule of parsed.rules) {
    if (!matchesRobotsPattern(pathWithQuery, rule.pattern)) continue
    if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.type === 'allow')) {
      best = rule
    }
  }
  return best ? best.type === 'allow' : true
}

/* ───────────── pinned-IP HTTPS transport ───────────── */

function normalizeHeaders(headers) {
  const out = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (v !== undefined) out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
  }
  return out
}

function requestViaPinnedHttps(url, { pinnedAddress, headers, timeoutMs, maxBytes, signal }) {
  return new Promise((resolve, reject) => {
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      reject(err)
    }

    const req = https.request({
      protocol: 'https:',
      hostname: url.hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      servername: url.hostname,
      headers,
      // Pin the already-validated IP so the socket never re-resolves DNS (blocks DNS rebinding TOCTOU).
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'function') return opts(null, pinnedAddress.address, pinnedAddress.family)
        if (opts && opts.all) return cb(null, [{ address: pinnedAddress.address, family: pinnedAddress.family }])
        return cb(null, pinnedAddress.address, pinnedAddress.family)
      },
    }, (res) => {
      const resHeaders = normalizeHeaders(res.headers)
      const status = res.statusCode || 0
      const contentLength = Number(resHeaders['content-length'])
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        res.destroy()
        return fail(new AppError(`Response exceeded the ${Math.round(maxBytes / 1024)} KB size limit.`, { status: 413, code: 'RESPONSE_TOO_LARGE' }))
      }

      const chunks = []
      let total = 0
      res.on('data', (chunk) => {
        total += chunk.length
        if (total > maxBytes) {
          res.destroy()
          return fail(new AppError(`Response exceeded the ${Math.round(maxBytes / 1024)} KB size limit.`, { status: 413, code: 'RESPONSE_TOO_LARGE' }))
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        if (settled) return
        settled = true
        resolve({ status, headers: resHeaders, buffer: Buffer.concat(chunks) })
      })
      res.on('error', (err) => fail(new AppError(err.message || 'Upstream read failed.', { status: 502, code: 'NETWORK_ERROR' })))
    })

    const onAbort = () => {
      req.destroy()
      fail(new AppError('The source request timed out.', { status: 504, code: 'FETCH_TIMEOUT' }))
    }

    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    }

    req.setTimeout(timeoutMs, onAbort)
    req.on('error', (err) => fail(new AppError(err.message || 'Failed to connect to source host.', { status: 502, code: 'NETWORK_ERROR' })))
    req.end()
  })
}

async function readStreamWithLimit(response, maxBytes, signal) {
  const lenHeader = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    throw new AppError(`Response exceeded the ${Math.round(maxBytes / 1024)} KB size limit.`, { status: 413, code: 'RESPONSE_TOO_LARGE' })
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer()
    if (ab.byteLength > maxBytes) throw new AppError('Response exceeded size limit.', { status: 413, code: 'RESPONSE_TOO_LARGE' })
    return Buffer.from(ab)
  }
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      if (signal?.aborted) throw new AppError('The source request timed out.', { status: 504, code: 'FETCH_TIMEOUT' })
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new AppError(`Response exceeded the ${Math.round(maxBytes / 1024)} KB size limit.`, { status: 413, code: 'RESPONSE_TOO_LARGE' })
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

async function performSingleHop(url, {
  pinnedAddress,
  headers,
  timeoutMs,
  maxBytes,
  transport = null,
}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    if (typeof transport === 'function') {
      const response = await transport(url.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
        pinnedAddress,
      })
      const rawHeaders = {}
      if (response.headers?.forEach) response.headers.forEach((v, k) => { rawHeaders[k.toLowerCase()] = v })
      else Object.assign(rawHeaders, normalizeHeaders(response.headers))
      const declaredLen = Number(rawHeaders['content-length'])
      if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
        throw new AppError(`Response exceeded the ${Math.round(maxBytes / 1024)} KB size limit.`, { status: 413, code: 'RESPONSE_TOO_LARGE' })
      }
      const buffer = Buffer.isBuffer(response.buffer)
        ? response.buffer
        : await readStreamWithLimit(response, maxBytes, controller.signal)
      if (buffer.byteLength > maxBytes) {
        throw new AppError(`Response exceeded the ${Math.round(maxBytes / 1024)} KB size limit.`, { status: 413, code: 'RESPONSE_TOO_LARGE' })
      }
      return { status: response.status, headers: rawHeaders, buffer }
    }
    return await requestViaPinnedHttps(url, { pinnedAddress, headers, timeoutMs, maxBytes, signal: controller.signal })
  } catch (error) {
    if (error instanceof AppError) throw error
    if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') {
      throw new AppError('The source request timed out.', { status: 504, code: 'FETCH_TIMEOUT' })
    }
    throw new AppError(error?.message || 'Failed to fetch remote source.', { status: 502, code: 'NETWORK_ERROR' })
  } finally {
    clearTimeout(timer)
  }
}

async function throttleDomain(hostname, delayMs, sleepFn) {
  if (delayMs <= 0) return
  const prev = domainLastHit.get(hostname) || 0
  const wait = prev + delayMs - Date.now()
  if (wait > 0) await sleepFn(wait)
  domainLastHit.set(hostname, Date.now())
}

async function getRobotsForOrigin(url, { lookup, transport, timeoutMs, minDelayMs, sleepFn }) {
  const origin = url.origin
  const cached = robotsCache.get(origin)
  if (cached && cached.expiresAt > Date.now()) return cached.parsed

  const robotsUrl = new URL('/robots.txt', origin)
  try {
    const addresses = await resolvePublicAddresses(robotsUrl.hostname, lookup)
    await throttleDomain(robotsUrl.hostname, minDelayMs, sleepFn)
    const res = await performSingleHop(robotsUrl, {
      pinnedAddress: addresses[0],
      headers: { 'user-agent': USER_AGENT, accept: 'text/plain,*/*;q=0.1' },
      timeoutMs: Math.min(timeoutMs, 8000),
      maxBytes: ROBOTS_MAX_BYTES,
      transport,
    })
    const ok = res.status >= 200 && res.status < 300
    const bodyText = ok ? res.buffer.toString('utf8') : ''
    const parsed = ok
      ? { ...parseRobotsTxt(bodyText), sitemaps: extractSitemapsFromRobots(bodyText, origin) }
      : { rules: [], crawlDelay: null, sitemaps: [] }
    robotsCache.set(origin, { expiresAt: Date.now() + ROBOTS_TTL_MS, parsed })
    return parsed
  } catch (error) {
    // Re-throw security blocks (DNS rebinding / private IP); treat missing/unreachable robots as empty.
    if (error instanceof AppError && ['DNS_REBINDING_BLOCKED', 'PRIVATE_HOST_BLOCKED'].includes(error.code)) {
      throw error
    }
    const empty = { rules: [], crawlDelay: null, sitemaps: [] }
    robotsCache.set(origin, { expiresAt: Date.now() + 60_000, parsed: empty })
    return empty
  }
}

export async function getOriginSitemaps(rawUrl, options = {}) {
  try {
    const url = validateFetchUrl(rawUrl)
    const robots = await getRobotsForOrigin(url, {
      lookup: options.lookup || dns.lookup,
      transport: options.transport || null,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      minDelayMs: options.minDelayMs ?? DEFAULT_DOMAIN_DELAY_MS,
      sleepFn: options.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))),
    })
    return Array.isArray(robots?.sitemaps) ? robots.sitemaps : []
  } catch {
    return []
  }
}

function normalizeMime(contentType) {
  return String(contentType || '').split(';')[0].trim().toLowerCase()
}

/**
 * SSRF-hardened HTTPS fetcher with DNS-rebinding pinning, hop-by-hop redirect validation,
 * robots.txt compliance, per-domain rate limiting, size caps, timeout, and MIME checking.
 */
export async function safeFetch(rawUrl, options = {}) {
  const {
    allowedTypes = null,
    maxBytes = DEFAULT_MAX_BYTES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    respectRobots = true,
    minDelayMs = DEFAULT_DOMAIN_DELAY_MS,
    accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5',
    extraHeaders = null,
    allowNotModified = false,
    lookup = dns.lookup,
    transport = null,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = options

  const safeExtraHeaders = {}
  if (extraHeaders && typeof extraHeaders === 'object') {
    for (const [key, val] of Object.entries(extraHeaders)) {
      const lower = String(key).toLowerCase()
      if (['if-none-match', 'if-modified-since'].includes(lower) && typeof val === 'string' && val.trim()) {
        safeExtraHeaders[lower] = val.trim().slice(0, 300)
      }
    }
  }

  let currentUrl = validateFetchUrl(rawUrl)
  const visitedHops = new Set([currentUrl.toString()])

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const addresses = await resolvePublicAddresses(currentUrl.hostname, lookup)

    let crawlDelayMs = 0
    if (respectRobots) {
      const robots = await getRobotsForOrigin(currentUrl, { lookup, transport, timeoutMs, minDelayMs, sleepFn: sleep })
      if (!isAllowedByRobots(robots, `${currentUrl.pathname}${currentUrl.search}`)) {
        throw new AppError(`Fetching ${currentUrl.pathname} is disallowed by ${currentUrl.hostname}/robots.txt.`, { status: 403, code: 'ROBOTS_DISALLOWED' })
      }
      if (robots.crawlDelay != null) crawlDelayMs = Math.min(10_000, robots.crawlDelay * 1000)
    }

    await throttleDomain(currentUrl.hostname, Math.max(minDelayMs, crawlDelayMs), sleep)

    const res = await performSingleHop(currentUrl, {
      pinnedAddress: addresses[0],
      headers: { ...safeExtraHeaders, 'user-agent': USER_AGENT, accept },
      timeoutMs,
      maxBytes,
      transport,
    })

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (hop >= maxRedirects) {
        throw new AppError(`Source exceeded the maximum of ${maxRedirects} redirects.`, { status: 502, code: 'TOO_MANY_REDIRECTS' })
      }
      const location = res.headers.location
      if (!location) {
        throw new AppError('Redirect response missing Location header.', { status: 502, code: 'INVALID_REDIRECT' })
      }
      let nextUrl
      try {
        nextUrl = validateFetchUrl(new URL(location, currentUrl).toString())
      } catch (err) {
        if (err instanceof AppError) throw err
        throw new AppError('Redirect target is not a valid public HTTPS URL.', { status: 400, code: 'INVALID_REDIRECT' })
      }
      if (visitedHops.has(nextUrl.toString())) {
        throw new AppError('Redirect loop detected.', { status: 502, code: 'REDIRECT_LOOP' })
      }
      visitedHops.add(nextUrl.toString())
      currentUrl = nextUrl
      continue
    }

    if (res.status === 304 && allowNotModified) {
      return {
        url: currentUrl.toString(),
        status: 304,
        notModified: true,
        contentType: normalizeMime(res.headers['content-type']),
        headers: res.headers,
        buffer: Buffer.alloc(0),
        text: () => '',
        redirects: hop,
      }
    }

    if (res.status < 200 || res.status >= 300) {
      throw new AppError(`Upstream source returned HTTP ${res.status}.`, { status: res.status >= 500 ? 502 : res.status, code: 'UPSTREAM_HTTP_ERROR' })
    }

    const contentType = normalizeMime(res.headers['content-type'])
    if (Array.isArray(allowedTypes) && allowedTypes.length > 0) {
      const ok = allowedTypes.some((type) => contentType === type || (type.endsWith('/*') && contentType.startsWith(type.slice(0, -1))))
      if (!ok) {
        throw new AppError(`Unsupported Content-Type "${contentType || 'unknown'}".`, { status: 415, code: 'UNSUPPORTED_CONTENT_TYPE' })
      }
    }

    return {
      url: currentUrl.toString(),
      status: res.status,
      notModified: false,
      contentType,
      headers: res.headers,
      buffer: res.buffer,
      text: () => res.buffer.toString('utf8'),
      redirects: hop,
    }
  }

  throw new AppError('Source redirect limit exceeded.', { status: 502, code: 'TOO_MANY_REDIRECTS' })
}
