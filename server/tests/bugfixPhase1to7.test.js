import test from 'node:test'
import assert from 'node:assert/strict'
import { __setForTests } from '../services/firebaseAdmin.js'
import { createFakeDb, FakeFieldValue } from './helpers/fakeFirestore.js'
import { clearSafeFetchCaches } from '../lib/safeFetch.js'
import { clearGeminiKeyCooldowns } from '../lib/geminiKeys.js'
import { createChatHandler } from '../services/chatHandler.js'
import {
  buildRetrievalQuery,
  buildSafeFallbackAnswer,
  classifyQueryIntent,
} from '../services/chatLogic.js'
import { retrieveBaseline } from '../services/baselineKnowledge.js'
import { generateGroundedAnswer } from '../services/gemini.js'
import { extractInteractionOutput } from '../services/geminiManager.js'
import { extractHtmlDocument } from '../services/extractors/htmlExtractor.js'
import { createSource, getSourceHistory, summarizeSourcesIntelligence } from '../services/sourceRegistry.js'
import { ingestTarget } from '../services/ingestionService.js'
import { invalidateKnowledgeCache, listByStatus, updateReviewStatus } from '../services/knowledgeStore.js'

const lookupPublic = async () => [{ address: '93.184.216.34', family: 4 }]

function createMockTransport(routes) {
  return async (url) => {
    const entry = routes[url]
    if (!entry) {
      return {
        status: 404,
        headers: { 'content-type': 'text/plain' },
        buffer: Buffer.from('Not found'),
      }
    }
    return {
      status: entry.status || 200,
      headers: entry.headers || { 'content-type': 'text/html; charset=utf-8' },
      buffer: Buffer.isBuffer(entry.body) ? entry.body : Buffer.from(entry.body || ''),
    }
  }
}

async function runChat(body, deps) {
  let out
  await createChatHandler(deps)({ body }, { json: (v) => { out = v } })
  return out
}

function setupDb() {
  delete process.env.GEMINI_API_KEY
  delete process.env.NOTTE_API_KEY
  const db = createFakeDb()
  __setForTests({ db, FieldValue: FakeFieldValue, auth: null })
  invalidateKnowledgeCache()
  clearSafeFetchCaches()
  return db
}

/* ── BUG 1: Entity-only queries & safe fallbacks ── */

test('Bug 1: classifyQueryIntent recognizes entity-only queries and preserves clean retrieval queries', () => {
  const khamenei = classifyQueryIntent('Ayatollah Khamenei')
  assert.equal(khamenei.kind, 'entity_only')
  assert.equal(khamenei.authority, 'khamenei')
  assert.equal(khamenei.entity_type, 'person')

  const khomeini = classifyQueryIntent('Imam Khomeini')
  assert.equal(khomeini.kind, 'entity_only')
  assert.equal(khomeini.entity_type, 'person')

  const hospital = classifyQueryIntent('Alipur Hospital')
  assert.equal(hospital.kind, 'entity_only')
  assert.equal(hospital.entity_type, 'institution')

  const anjuman = classifyQueryIntent('Anjuman-e-Jafaria')
  assert.equal(anjuman.kind, 'entity_only')
  assert.equal(anjuman.entity_type, 'institution')

  // Unrelated prior turn history must NOT pollute standalone entity queries, while follow-ups keep context
  const history = [{ role: 'user', text: 'What is Sistani ruling on fasting?' }]
  assert.equal(buildRetrievalQuery('Alipur Hospital', history, { intent: hospital }), 'Alipur Hospital')
  assert.match(buildRetrievalQuery('and why?', history), /Sistani ruling on fasting/)
})

test('Bug 1: Anjuman-e-Jafaria / Alipur Hospital match baseline knowledge via spelling synonyms', () => {
  const anjumanHits = retrieveBaseline('Anjuman-e-Jafaria')
  assert.ok(anjumanHits.length >= 1)
  assert.ok(anjumanHits.some((s) => /Anjuman-e-Jafria/i.test(s.title) || /Anjuman-e-Jafria/i.test(s.excerpt)))

  const hospitalHits = retrieveBaseline('Alipur Hospital')
  assert.ok(hospitalHits.length >= 1)
})

test('Bug 1: extractInteractionOutput ignores thought blocks and Gemini client fails over when primary returns empty output', async () => {
  const mixed = {
    outputs: [
      { type: 'thought', text: 'internal chain of thought' },
      { type: 'text', text: 'Verified introduction [S1].' },
    ],
  }
  assert.equal(extractInteractionOutput(mixed), 'Verified introduction [S1].')

  const thoughtOnly = {
    outputs: [{ type: 'thought', text: 'ran out of budget while thinking' }],
  }
  assert.equal(extractInteractionOutput(thoughtOnly), '')

  clearGeminiKeyCooldowns()
  const oldKey = process.env.GEMINI_API_KEY
  const oldModel = process.env.GEMINI_MODEL
  const oldFetch = globalThis.fetch
  process.env.GEMINI_API_KEY = 'test-key-bug1'
  delete process.env.GEMINI_MODEL
  const seenModels = []
  let seenBudget = null

  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body)
    seenModels.push(body.model)
    seenBudget = body.generation_config?.max_output_tokens
    if (body.model === 'gemini-4-hydrogen') {
      return { ok: true, status: 200, json: async () => thoughtOnly }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: body.model,
        output_text: 'Ayatollah Seyyed Ali Khamenei is a senior Shia scholar [S1].',
      }),
    }
  }

  try {
    const intent = classifyQueryIntent('Ayatollah Khamenei')
    const result = await generateGroundedAnswer({
      question: 'Ayatollah Khamenei',
      language: 'en',
      sources: [{ title: 'Leader Biography', excerpt: 'Biographical reference', source_url: 'https://www.leader.ir/' }],
      authority: 'khamenei',
      intent,
    })
    assert.ok(seenBudget >= 2048, `Expected max_output_tokens >= 2048, got ${seenBudget}`)
    assert.deepEqual(seenModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'])
    assert.match(result.answer, /Khamenei/)
  } finally {
    clearGeminiKeyCooldowns()
    globalThis.fetch = oldFetch
    if (oldKey) process.env.GEMINI_API_KEY = oldKey
    else delete process.env.GEMINI_API_KEY
    if (oldModel) process.env.GEMINI_MODEL = oldModel
    else delete process.env.GEMINI_MODEL
  }
})

test('Bug 1: chatHandler NEVER returns blank output even when Gemini throws EMPTY_MODEL_RESPONSE or returns whitespace', async () => {
  // 1. With verified sources present: returns cited summary fallback instead of 502 / blank
  for (const [label, failImpl] of [
    ['throws EMPTY_MODEL_RESPONSE', async () => { throw Object.assign(new Error('empty'), { code: 'EMPTY_MODEL_RESPONSE', status: 502 }) }],
    ['returns whitespace', async () => ({ answer: '   \n  ', model: 'm' })],
  ]) {
    let seenAuthority = 'unset'
    const out = await runChat(
      { message: 'Anjuman-e-Jafaria', language: 'en' },
      {
        retrieve: async (_q, opts) => { seenAuthority = opts.authority; return [] },
        baseline: retrieveBaseline,
        generate: failImpl,
      },
    )
    assert.equal(seenAuthority, null, label)
    assert.ok(out.answer && out.answer.trim().length > 20, `${label}: answer must be non-empty`)
    assert.match(out.answer, /\[S1\]/, `${label}: fallback with sources must include [S1] citation`)
    assert.equal(out.model, 'safe_fallback_v1')
  }

  // 2. Entity-only Marja query preserves authority filter and asks helpful clarification / intro if no docs exist
  let khameneiAuth = null
  const khameneiReply = await runChat(
    { message: 'Ayatollah Khamenei', language: 'en' },
    {
      retrieve: async (_q, opts) => { khameneiAuth = opts.authority; return [] },
      baseline: () => [],
      generate: async () => ({ answer: '   ', model: 'm' }),
    },
  )
  assert.equal(khameneiAuth, 'khamenei')
  assert.ok(khameneiReply.answer && khameneiReply.answer.trim().length > 20)
  assert.match(khameneiReply.answer, /Ayatollah Khamenei/)

  // 3. Localized fallback smoke check (Urdu / Kannada)
  const urFallback = buildSafeFallbackAnswer({
    question: 'Imam Khomeini',
    language: 'ur',
    sources: [],
    intent: classifyQueryIntent('Imam Khomeini'),
  })
  assert.ok(urFallback.trim().length > 20)
  const knFallback = buildSafeFallbackAnswer({
    question: 'Alipur Hospital',
    language: 'kn',
    sources: [{ title: 'Alipur Hospital', excerpt: 'Healthcare center in Alipur serving local residents.' }],
    intent: classifyQueryIntent('Alipur Hospital'),
  })
  assert.match(knFallback, /\[S1\]/)
})

/* ── BUG 2: Multi-page website crawling & admin metrics ── */

test('Bug 2: htmlExtractor rejects bogus homepage canonical collapse on subpages', () => {
  const html = `<!doctype html><html lang="en"><head>
    <title>Alipur School Overview</title>
    <link rel="canonical" href="https://alipur-portal.example/" />
  </head><body><article><h1>Alipur School</h1><p>${'Detailed overview of community school programs in Alipur village. '.repeat(3)}</p></article></body></html>`
  const doc = extractHtmlDocument(html, 'https://alipur-portal.example/institutions/school')
  assert.equal(doc.canonical_url, 'https://alipur-portal.example/institutions/school')
})

test('Bug 2: multi-page website ingestion discovers >= 5 pages across links, www-host, sitemap index, RSS, pagination, handles partial failures, deduplicates re-ingests, and reports all metrics', async () => {
  setupDb()

  const routes = {
    'https://alipur-portal.example/robots.txt': {
      headers: { 'content-type': 'text/plain' },
      body: [
        'User-agent: *',
        'Allow: /',
        'Disallow: /private/',
        'Sitemap: https://alipur-portal.example/sitemap.xml',
      ].join('\n'),
    },
    'https://alipur-portal.example/': {
      body: `<!doctype html><html lang="en"><head>
        <title>Alipur Community Portal Home</title>
        <link rel="alternate" type="application/rss+xml" href="/feed.xml" />
      </head><body>
        <nav>
          <a href="/about">About Alipur</a>
          <a href="https://www.alipur-portal.example/institutions/hospital">Hospital Page</a>
          <a href="/news">News Archive</a>
          <a href="/assets/banner.png">Banner Image</a>
          <a href="https://external.example.org/out">External Site</a>
        </nav>
        <main><article>
          <h1>Alipur Community Portal</h1>
          <p>${'Welcome to the official Alipur community portal covering local history, education, and public services. '.repeat(3)}</p>
        </article></main>
      </body></html>`,
    },
    'https://alipur-portal.example/sitemap.xml': {
      headers: { 'content-type': 'application/xml' },
      body: `<?xml version="1.0" encoding="UTF-8"?>
        <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap><loc>https://alipur-portal.example/sitemap-pages.xml</loc></sitemap>
        </sitemapindex>`,
    },
    'https://alipur-portal.example/sitemap-pages.xml': {
      headers: { 'content-type': 'application/xml' },
      body: `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://alipur-portal.example/history</loc></url>
          <url><loc>https://alipur-portal.example/duplicate-history</loc></url>
          <url><loc>https://alipur-portal.example/broken-404</loc></url>
          <url><loc>https://alipur-portal.example/private/secret</loc></url>
        </urlset>`,
    },
    'https://alipur-portal.example/feed.xml': {
      headers: { 'content-type': 'application/rss+xml' },
      body: `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Alipur Updates</title>
          <item><title>School Library Expansion</title><link>https://alipur-portal.example/news/library-expansion</link></item>
        </channel></rss>`,
    },
    'https://alipur-portal.example/about': {
      body: `<!doctype html><html lang="en"><head><title>About Alipur Village</title></head><body><article>
        <h1>About Alipur Village</h1>
        <p>${'Alipur is a historic village in Chikkaballapur district known for education and community organizations. '.repeat(3)}</p>
        <a href="/about/geography">Village Geography</a>
      </article></body></html>`,
    },
    'https://alipur-portal.example/about/geography': {
      body: `<!doctype html><html lang="en"><head><title>Alipur Geography</title></head><body><article>
        <h1>Alipur Geography</h1>
        <p>${'Situated along Karnataka State Highway 94 near Gauribidanur and Chikkaballapur. '.repeat(3)}</p>
      </article></body></html>`,
    },
    'https://www.alipur-portal.example/institutions/hospital': {
      body: `<!doctype html><html lang="en"><head><title>Alipur Community Hospital</title></head><body><article>
        <h1>Alipur Community Hospital</h1>
        <p>${'Khomeini Hospital serves residents of Alipur and neighboring villages with medical care. '.repeat(3)}</p>
      </article></body></html>`,
    },
    'https://alipur-portal.example/news': {
      body: `<!doctype html><html lang="en"><head><title>Alipur News Archive Page 1</title></head><body><article>
        <h1>Alipur News Page 1</h1>
        <p>${'Community events, civic announcements, and educational workshops from across Alipur. '.repeat(3)}</p>
        <a rel="next" href="/news?page=2">Next page</a>
      </article></body></html>`,
    },
    'https://alipur-portal.example/news?page=2': {
      body: `<!doctype html><html lang="en"><head><title>Alipur News Archive Page 2</title></head><body><article>
        <h1>Alipur News Page 2</h1>
        <p>${'Older community notices and scholarship drives held by local charitable trusts in Alipur. '.repeat(3)}</p>
      </article></body></html>`,
    },
    'https://alipur-portal.example/news/library-expansion': {
      body: `<!doctype html><html lang="en"><head><title>School Library Expansion</title></head><body><article>
        <h1>School Library Expansion</h1>
        <p>${'Over two thousand Urdu, Kannada, and English reference volumes were added to the Alipur library. '.repeat(3)}</p>
      </article></body></html>`,
    },
    'https://alipur-portal.example/history': {
      body: `<!doctype html><html lang="en"><head>
        <title>History of Alipur Settlement</title>
        <link rel="canonical" href="https://alipur-portal.example/" />
      </head><body><article>
        <h1>History of Alipur Settlement</h1>
        <p>${'Centuries of cultural heritage and scholarly families shaped Alipur into a vibrant community. '.repeat(3)}</p>
      </article></body></html>`,
    },
    'https://alipur-portal.example/duplicate-history': {
      body: `<!doctype html><html lang="en"><head>
        <title>History of Alipur Settlement</title>
      </head><body><article>
        <h1>History of Alipur Settlement</h1>
        <p>${'Centuries of cultural heritage and scholarly families shaped Alipur into a vibrant community. '.repeat(3)}</p>
      </article></body></html>`,
    },
    // broken-404 intentionally omitted -> 404
    'https://alipur-portal.example/private/secret': {
      body: '<html><body><p>Should never be fetched due to robots.txt disallow</p></body></html>',
    },
  }

  const fetchOptions = {
    lookup: lookupPublic,
    transport: createMockTransport(routes),
    sleep: async () => {},
    minDelayMs: 0,
  }

  const source = await createSource({
    title: 'Alipur Portal Test',
    base_url: 'https://alipur-portal.example/',
    category: 'alipur',
    source_type: 'website',
    enabled: true,
    verification_status: 'verified',
    trust_tier: 'reviewed',
    crawl_policy: { max_pages: 15, max_depth: 2, respect_robots: true, rate_limit_ms: 0 },
  })

  // 1. Test Ingest (bounded smoke test: max 2 pages fetched, while discovering full site URLs)
  const testRun = await ingestTarget({
    source,
    trigger: 'test_ingest',
    max_pages: 2,
    actor_uid: 'admin1',
    fetchOptions,
  })
  assert.equal(testRun.job.run_mode, 'test_ingest')
  assert.equal(testRun.job.max_pages_limit, 2)
  assert.ok(testRun.job.urls_discovered >= 6, `Expected >=6 discovered URLs, got ${testRun.job.urls_discovered}`)
  assert.equal(testRun.job.urls_queued, 2)
  assert.equal(testRun.job.urls_fetched, 2)
  assert.equal(testRun.ingestion.documents_created, 2)

  // 2. Full Ingest (processes remaining eligible pages across depth, pagination, sitemaps, feeds, www-host)
  const fullRun = await ingestTarget({
    source,
    trigger: 'manual_source_ingest',
    max_pages: 15,
    actor_uid: 'admin1',
    fetchOptions,
  })
  assert.equal(fullRun.job.run_mode, 'full_ingest')
  assert.equal(fullRun.job.status, 'partial') // broken-404 + /private/secret failed cleanly without stopping crawl
  assert.ok(fullRun.job.urls_discovered >= 10, `Expected >=10 discovered URLs, got ${fullRun.job.urls_discovered}`)
  assert.ok(fullRun.job.urls_fetched >= 8, `Expected >=8 fetched pages, got ${fullRun.job.urls_fetched}`)
  assert.ok(fullRun.job.pages_extracted >= 8, `Expected >=8 extracted pages, got ${fullRun.job.pages_extracted}`)
  assert.ok(fullRun.job.duplicate_documents >= 1, 'Should detect duplicate homepage/duplicate-history documents')
  assert.ok(fullRun.job.failed_urls >= 2, 'Should record broken-404 and robots-disallowed URL failures cleanly')

  const history = await getSourceHistory(source.source_id)
  // At least 7 unique content pages should become separate document records (homepage, about, geography, hospital, news p1, news p2, feed article, history)
  assert.ok(history.documents.length >= 7, `Expected >=7 unique documents created, got ${history.documents.length}`)
  for (const doc of history.documents) {
    assert.equal(doc.review_status, 'pending', 'New documents must NEVER be auto-approved')
  }
  assert.ok(history.documents.some((d) => d.original_url.includes('institutions/hospital')))
  assert.ok(history.documents.some((d) => d.original_url.includes('about/geography')))
  assert.ok(history.documents.some((d) => d.original_url.includes('news?page=2')))
  assert.ok(history.documents.some((d) => d.original_url.includes('history')))

  // 3. Approve one chunk and verify re-ingestion is idempotent and leaves approved status intact
  const pendingChunks = await listByStatus('pending')
  assert.ok(pendingChunks.length >= 7)
  await updateReviewStatus(pendingChunks[0].id, 'approved', 'admin1', 'Verified', 'public_domain')
  invalidateKnowledgeCache()

  const repeatRun = await ingestTarget({
    source,
    trigger: 'manual_source_ingest',
    max_pages: 15,
    actor_uid: 'admin1',
    fetchOptions,
  })
  assert.equal(repeatRun.ingestion.documents_created, 0)
  assert.equal(repeatRun.ingestion.chunks_written, 0)
  assert.ok(repeatRun.job.duplicate_documents >= 7)
  assert.equal((await listByStatus('approved')).length, 1)

  // 4. Verify Admin Intelligence metrics include chunk & latest_job breakdown
  const latestHistory = await getSourceHistory(source.source_id)
  const allApproved = await listByStatus('approved')
  const allPending = await listByStatus('pending')
  const intel = summarizeSourcesIntelligence({
    sources: [source],
    documents: latestHistory.documents,
    chunks: [...allApproved, ...allPending],
    jobs: latestHistory.jobs,
  })
  const metrics = intel.items[0].intelligence
  assert.ok(metrics.total_documents >= 7)
  assert.equal(metrics.published_chunks, 1)
  assert.ok(metrics.pending_chunks >= 6)
  assert.equal(metrics.latest_job.urls_discovered, repeatRun.job.urls_discovered)
  assert.equal(metrics.latest_job.urls_queued, repeatRun.job.urls_queued)
  assert.equal(metrics.latest_job.urls_fetched, repeatRun.job.urls_fetched)
  assert.equal(metrics.latest_job.pages_extracted, repeatRun.job.pages_extracted)
  assert.equal(metrics.latest_job.documents_created, 0)
  assert.ok(metrics.latest_job.duplicate_documents >= 7)
  assert.ok(metrics.latest_job.failed_urls >= 2)
})
