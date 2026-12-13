import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clearSafeFetchCaches,
  isAllowedByRobots,
  isDisallowedIp,
  parseRobotsTxt,
  resolvePublicAddresses,
  safeFetch,
  validateFetchUrl,
} from '../lib/safeFetch.js'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

test('invalid URLs and non-HTTPS schemes are rejected', () => {
  assert.throws(() => validateFetchUrl('not a url'), { code: 'INVALID_URL' })
  assert.throws(() => validateFetchUrl('http://example.com/page'), { code: 'INVALID_URL' })
  assert.throws(() => validateFetchUrl('https://user:pass@example.com/page'), { code: 'INVALID_URL' })
  assert.throws(() => validateFetchUrl('https://example.com:8443/page'), { code: 'INVALID_URL' })
  assert.throws(() => validateFetchUrl('https://localhost/admin'), { code: 'PRIVATE_HOST_BLOCKED' })
  assert.throws(() => validateFetchUrl('https://127.0.0.1/secret'), { code: 'PRIVATE_HOST_BLOCKED' })
})

test('private, loopback, metadata, and internal IPs are blocked', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.10.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456:789a::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ]) {
    assert.equal(isDisallowedIp(ip), true, `Expected ${ip} to be blocked`)
  }
  assert.equal(isDisallowedIp('93.184.216.34'), false)
  assert.equal(isDisallowedIp('2606:2800:220:1:248:1893:25c8:1946'), false)
})

test('DNS rebinding and split-DNS private responses are blocked and resolved IP is pinned', async () => {
  await assert.rejects(
    resolvePublicAddresses('rebind.example', async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]),
    { code: 'DNS_REBINDING_BLOCKED' },
  )

  clearSafeFetchCaches()
  let lookupCalls = 0
  let pinnedUsed = null
  const res = await safeFetch('https://example.com/article', {
    respectRobots: false,
    minDelayMs: 0,
    lookup: async () => {
      lookupCalls += 1
      // First lookup succeeds with public IP; simulate attacker flipping DNS to loopback afterward.
      if (lookupCalls === 1) return [{ address: '93.184.216.34', family: 4 }]
      return [{ address: '127.0.0.1', family: 4 }]
    },
    transport: async (_url, opts) => {
      pinnedUsed = opts.pinnedAddress
      return { status: 200, headers: { 'content-type': 'text/html' }, buffer: Buffer.from('<p>ok</p>') }
    },
  })
  assert.equal(res.status, 200)
  assert.equal(pinnedUsed.address, '93.184.216.34')
})

test('redirect-by-redirect validation allows public hops and blocks private or looping hops', async () => {
  clearSafeFetchCaches()
  const okRes = await safeFetch('https://example.com/start', {
    respectRobots: false,
    minDelayMs: 0,
    lookup: publicLookup,
    transport: async (url) => {
      if (url === 'https://example.com/start') {
        return { status: 302, headers: { location: 'https://example.org/final' }, buffer: Buffer.alloc(0) }
      }
      return { status: 200, headers: { 'content-type': 'text/html' }, buffer: Buffer.from('<h1>Final</h1>') }
    },
  })
  assert.equal(okRes.url, 'https://example.org/final')
  assert.equal(okRes.redirects, 1)

  await assert.rejects(
    safeFetch('https://example.com/ssrf-hop', {
      respectRobots: false,
      minDelayMs: 0,
      lookup: publicLookup,
      transport: async () => ({
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        buffer: Buffer.alloc(0),
      }),
    }),
    { code: 'INVALID_URL' },
  )

  await assert.rejects(
    safeFetch('https://example.com/rebind-hop', {
      respectRobots: false,
      minDelayMs: 0,
      lookup: async (host) => (host === 'internal.example' ? [{ address: '10.0.0.4', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]),
      transport: async () => ({
        status: 301,
        headers: { location: 'https://internal.example/secret' },
        buffer: Buffer.alloc(0),
      }),
    }),
    { code: 'DNS_REBINDING_BLOCKED' },
  )
})

test('oversized responses are rejected via Content-Length and streamed byte caps', async () => {
  clearSafeFetchCaches()
  await assert.rejects(
    safeFetch('https://example.com/big-header', {
      respectRobots: false,
      minDelayMs: 0,
      maxBytes: 1024,
      lookup: publicLookup,
      transport: async () => ({
        status: 200,
        headers: { 'content-type': 'text/html', 'content-length': '50000' },
        buffer: Buffer.from('small'),
      }),
    }),
    { code: 'RESPONSE_TOO_LARGE' },
  )

  await assert.rejects(
    safeFetch('https://example.com/big-stream', {
      respectRobots: false,
      minDelayMs: 0,
      maxBytes: 500,
      lookup: publicLookup,
      transport: async () => ({
        status: 200,
        headers: { 'content-type': 'text/html' },
        buffer: Buffer.alloc(1200, 65),
      }),
    }),
    { code: 'RESPONSE_TOO_LARGE' },
  )
})

test('unsupported Content-Type headers are rejected', async () => {
  clearSafeFetchCaches()
  await assert.rejects(
    safeFetch('https://example.com/binary', {
      respectRobots: false,
      minDelayMs: 0,
      allowedTypes: ['text/html'],
      lookup: publicLookup,
      transport: async () => ({
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
        buffer: Buffer.from('binary'),
      }),
    }),
    { code: 'UNSUPPORTED_CONTENT_TYPE' },
  )
})

test('timeout handling aborts slow sources cleanly', async () => {
  clearSafeFetchCaches()
  await assert.rejects(
    safeFetch('https://example.com/slow', {
      respectRobots: false,
      minDelayMs: 0,
      timeoutMs: 25,
      lookup: publicLookup,
      transport: async (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true })
        }),
    }),
    { code: 'FETCH_TIMEOUT' },
  )
})

test('robots.txt compliance blocks disallowed paths and enforces Crawl-delay', async () => {
  const parsed = parseRobotsTxt([
    'User-agent: *',
    'Disallow: /private/',
    'Allow: /private/public-doc',
    'Crawl-delay: 2',
  ].join('\n'))
  assert.equal(isAllowedByRobots(parsed, '/public/page'), true)
  assert.equal(isAllowedByRobots(parsed, '/private/secret'), false)
  assert.equal(isAllowedByRobots(parsed, '/private/public-doc'), true)
  assert.equal(parsed.crawlDelay, 2)

  clearSafeFetchCaches()
  await assert.rejects(
    safeFetch('https://robots-test.example/private/secret', {
      respectRobots: true,
      minDelayMs: 0,
      lookup: publicLookup,
      transport: async (url) => {
        if (url.endsWith('/robots.txt')) {
          return { status: 200, headers: { 'content-type': 'text/plain' }, buffer: Buffer.from('User-agent: *\nDisallow: /private/\n') }
        }
        return { status: 200, headers: { 'content-type': 'text/html' }, buffer: Buffer.from('should not fetch') }
      },
    }),
    { code: 'ROBOTS_DISALLOWED' },
  )
})
