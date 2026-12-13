import test from 'node:test'
import assert from 'node:assert/strict'
import { createChatHandler } from '../services/chatHandler.js'
import { mergeLiveSources, toPublicSources } from '../services/chatLogic.js'
import { checkUrlFreshness, clearLiveSearchCache, searchApprovedLiveSources, selectEligibleLiveSources } from '../services/liveSearch.js'
import { clearSafeFetchCaches } from '../lib/safeFetch.js'
import { restLoadVerifiedSources } from '../services/firestoreRest.js'
import { normalizeText, rankChunks } from '../services/retrieval.js'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

const mkChunk = (id, title, content, extra = {}) => ({
  id,
  title,
  content,
  review_status: 'approved',
  category: 'alipur',
  source_hash: `hash_${id}`,
  source_url: `https://alipur.info/${id}`,
  ...extra,
})

test('Phase 4: Arabic/Urdu script normalization unifies ی/ك variants cleanly while keeping Kannada marks', () => {
  assert.equal(normalizeText('علي پور كا مسجد'), normalizeText('علی پور کا مسجد'))
  assert.ok(normalizeText('ಅಲೀಪುರ').includes('ಅಲೀಪುರ'))
})

test('Phase 4: Multilingual matching finds English chunks from Kannada, Urdu, and Roman Urdu queries', () => {
  const chunks = [
    mkChunk('c1', 'Alipur Community School', 'Alipur English High School and Madrasa in Chikkaballapur district of Karnataka serves local students.'),
    mkChunk('c2', 'Alipur Bus Route', 'Direct KSRTC buses run between Bengaluru and Alipur daily.'),
  ]

  const kn = rankChunks({ query: 'ಅಲೀಪುರ ಶಾಲೆ', chunks })
  assert.equal(kn.results[0].chunk.id, 'c1')

  const ur = rankChunks({ query: 'علی پور اسکول', chunks })
  assert.equal(ur.results[0].chunk.id, 'c1')

  const roman = rankChunks({ query: 'Allipura bus Bengaluru', chunks })
  assert.equal(roman.results[0].chunk.id, 'c2')
})

test('Phase 4: Two-stage reranker prioritizes official verified & fresher sources over older unverified commentary', () => {
  const now = Date.parse('2026-12-01T00:00:00Z')
  const sourceMap = new Map([
    ['src_official', { source_id: 'src_official', trust_tier: 'official', verification_status: 'verified' }],
    ['src_blog', { source_id: 'src_blog', trust_tier: 'candidate', verification_status: 'unverified' }],
  ])

  const chunks = [
    mkChunk('old_blog', 'Prayer Times Guide', 'Prayer times guide and salah schedule summary for community members.', {
      source_id: 'src_blog',
      published_at: '2018-01-01T00:00:00Z',
    }),
    mkChunk('fresh_official', 'Prayer Times Guide', 'Official prayer times guide and salah schedule updated for 2026.', {
      source_id: 'src_official',
      section_heading: 'Monthly Prayer Schedule',
      published_at: '2026-11-15T00:00:00Z',
    }),
  ]

  const ranked = rankChunks({ query: 'prayer times schedule', chunks, sourceMap, now })
  assert.equal(ranked.method, 'lexical_rerank_v2')
  assert.equal(ranked.results[0].chunk.id, 'fresh_official')
  assert.equal(ranked.confidence.level, 'high')
  assert.equal(ranked.confidence.has_verified_source, true)
})

test('Phase 4: Confidence drops to low/none when query terms have little or no overlap', () => {
  const chunks = [mkChunk('c1', 'Alipur Check Dam', 'Check dam irrigation project near Alipur lake.')]
  const weak = rankChunks({ query: 'Alipur ancient astronomy observatory coordinates 1820', chunks })
  assert.ok(['low', 'none'].includes(weak.confidence.level))
})

test('Phase 4: Better citations preserve document_id, section_heading, PDF page_number, and live flag', () => {
  const cited = toPublicSources([{
    id: 'chunk_1',
    title: 'Islamic Laws PDF',
    source_url: 'https://www.sistani.org/books/laws.pdf',
    source_name: 'Office of Ayatollah Sistani',
    category: 'marja',
    authority: 'sistani',
    language: 'en',
    excerpt: 'Page 14 ruling on fasting during travel.',
    document_id: 'doc_sistani_laws',
    source_id: 'src_sistani',
    section_heading: 'Chapter 3: Fasting Rules',
    page_number: 14,
    published_at: '2026-01-10',
    trust_tier: 'official',
    live: true,
  }])

  assert.equal(cited[0].document_id, 'doc_sistani_laws')
  assert.equal(cited[0].section_heading, 'Chapter 3: Fasting Rules')
  assert.equal(cited[0].page_number, 14)
  assert.equal(cited[0].trust_tier, 'official')
  assert.equal(cited[0].live, true)
})

test('Phase 4: Approved-only live search enforces verification & Marja isolation and ignores unverified/disabled sources', async () => {
  clearSafeFetchCaches()
  clearLiveSearchCache()

  const fetchedUrls = []
  const registry = [
    {
      source_id: 'src_disabled',
      title: 'Disabled Alipur Source',
      base_url: 'https://disabled.example/alipur',
      domain: 'disabled.example',
      category: 'alipur',
      authority: null,
      trust_tier: 'official',
      verification_status: 'verified',
      enabled: false,
      crawl_policy: { respect_robots: false },
    },
    {
      source_id: 'src_unverified',
      title: 'Unverified Blog',
      base_url: 'https://unverified.example/alipur',
      domain: 'unverified.example',
      category: 'alipur',
      authority: null,
      trust_tier: 'candidate',
      verification_status: 'unverified',
      enabled: true,
      crawl_policy: { respect_robots: false },
    },
    {
      source_id: 'src_khamenei',
      title: 'Khamenei Official',
      base_url: 'https://khamenei.example/fatwa',
      domain: 'khamenei.example',
      category: 'marja',
      authority: 'khamenei',
      trust_tier: 'official',
      verification_status: 'verified',
      enabled: true,
      crawl_policy: { respect_robots: false },
    },
    {
      source_id: 'src_sistani',
      title: 'Sistani Official',
      base_url: 'https://sistani.example/fasting',
      domain: 'sistani.example',
      category: 'marja',
      authority: 'sistani',
      trust_tier: 'official',
      verification_status: 'verified',
      enabled: true,
      crawl_policy: { respect_robots: false },
    },
    {
      source_id: 'src_alipur',
      title: 'Alipur Verified Portal',
      base_url: 'https://alipur.example/library',
      domain: 'alipur.example',
      category: 'alipur',
      authority: null,
      trust_tier: 'official',
      verification_status: 'verified',
      enabled: true,
      crawl_policy: { respect_robots: false },
    },
  ]

  // Generic query must NEVER select marja, disabled, or unverified sources
  const genericCandidates = selectEligibleLiveSources(registry, { query: 'Alipur public library timings', authority: null })
  assert.deepEqual(genericCandidates.map((s) => s.source_id), ['src_alipur'])

  // Sistani query must ONLY select sistani source
  const sistaniCandidates = selectEligibleLiveSources(registry, { query: 'Sistani fasting ruling', authority: 'sistani' })
  assert.deepEqual(sistaniCandidates.map((s) => s.source_id), ['src_sistani'])

  const transport = async (url) => {
    fetchedUrls.push(url)
    return {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      buffer: Buffer.from(`<!doctype html><html><head><title>Alipur Public Library</title></head><body><main><h1>Public Library Timings</h1><p>The Alipur Public Library opens Monday to Saturday from 9 AM to 6 PM for community readers.</p></main></body></html>`),
    }
  }

  const live = await searchApprovedLiveSources({
    query: 'Alipur Public Library timings',
    authority: null,
    sourcesRegistry: registry,
    fetchOptions: { lookup: publicLookup, transport, minDelayMs: 0, sleep: async () => {} },
  })

  assert.equal(fetchedUrls.length, 1)
  assert.equal(fetchedUrls[0], 'https://alipur.example/library')
  assert.equal(live.sources.length, 1)
  assert.equal(live.sources[0].live, true)
  assert.equal(live.sources[0].section_heading, 'Public Library Timings')
})

test('Phase 4: Freshness detection supports 304 unchanged and detects updated page content hash', async () => {
  clearSafeFetchCaches()

  const unchanged = await checkUrlFreshness({
    url: 'https://alipur.example/notice',
    etag: '"v1"',
    fetchOptions: {
      lookup: publicLookup,
      minDelayMs: 0,
      respectRobots: false,
      sleep: async () => {},
      transport: async (_url, init) => {
        assert.equal(init.headers['if-none-match'], '"v1"')
        return { status: 304, headers: { etag: '"v1"' }, buffer: Buffer.alloc(0) }
      },
    },
  })
  assert.equal(unchanged.checked, true)
  assert.equal(unchanged.fresh, true)
  assert.equal(unchanged.changed, false)

  const updated = await checkUrlFreshness({
    url: 'https://alipur.example/notice',
    knownHash: 'old_hash_value',
    fetchOptions: {
      lookup: publicLookup,
      minDelayMs: 0,
      respectRobots: false,
      sleep: async () => {},
      transport: async () => ({
        status: 200,
        headers: { 'content-type': 'text/html', etag: '"v2"' },
        buffer: Buffer.from('<html><head><title>Notice</title></head><body><main><p>Updated clinic schedule effective today.</p></main></body></html>'),
      }),
    },
  })
  assert.equal(updated.checked, true)
  assert.equal(updated.changed, true)
  assert.equal(updated.etag, '"v2"')
})

test('Phase 4: chatHandler runs live search on weak/empty stored retrieval and merges fresher pages cleanly', async () => {
  const emptyStored = Object.assign([], { method: 'lexical_rerank_v2', confidence: { level: 'none', score: 0 } })
  const seenPrompts = []

  const handler = createChatHandler({
    retrieve: async () => emptyStored,
    liveSearch: async ({ query, authority }) => {
      assert.equal(authority, null)
      assert.match(query, /clinic/)
      return {
        sources: [{
          id: 'live_1',
          title: 'Alipur Health Clinic',
          excerpt: 'Updated clinic hours: 8 AM to 4 PM.',
          source_url: 'https://alipur.info/clinic',
          source_name: 'Alipur Portal',
          category: 'alipur',
          authority: null,
          section_heading: 'Clinic Schedule',
          trust_tier: 'official',
          live: true,
          score: 0.9,
        }],
        confidence: { level: 'high', score: 0.85 },
        method: 'live_verified_v1',
      }
    },
    baseline: () => [],
    generate: async (args) => {
      seenPrompts.push(args)
      return { answer: 'Clinic hours are 8 AM to 4 PM [S1].', model: 'test-model' }
    },
  })

  let output
  await handler({ body: { message: 'What are Alipur clinic hours?' } }, { json: (v) => { output = v } })
  assert.equal(output.kind, 'answer')
  assert.equal(output.confidence, 'high')
  assert.equal(output.live_search_used, true)
  assert.equal(output.sources[0].live, true)
  assert.equal(output.sources[0].section_heading, 'Clinic Schedule')
  assert.equal(seenPrompts[0].confidence.level, 'high')
})

test('Phase 4: live search failure degrades gracefully without crashing chatHandler', async () => {
  const handler = createChatHandler({
    retrieve: async () => Object.assign([], { method: 'lexical_rerank_v2', confidence: { level: 'none' } }),
    liveSearch: async () => { throw new Error('Upstream network timeout') },
    baseline: () => [],
    generate: async () => ({ answer: 'I could not verify this from the approved sources available to me.', model: 'm' }),
  })

  let output
  await handler({ body: { message: 'Tell me about Alipur festival dates' } }, { json: (v) => { output = v } })
  assert.equal(output.kind, 'answer')
  assert.equal(output.live_search_used, false)
  assert.equal(output.confidence, 'none')
})

test('Phase 4: mergeLiveSources enforces Marja isolation and prefers live URL over stale stored duplicate', () => {
  const stored = [
    { id: 's_old', title: 'Old Notice', source_url: 'https://alipur.info/a', category: 'alipur', authority: null, score: 0.9 },
    { id: 's_leak', title: 'Leaked Marja', source_url: 'https://sistani.org/x', category: 'marja', authority: 'sistani', score: 0.99 },
  ]
  const live = [
    { id: 'l_new', title: 'Fresh Notice', source_url: 'https://alipur.info/a', category: 'alipur', authority: null, live: true, score: 0.85 },
  ]
  const merged = mergeLiveSources(stored, live, { authority: null, limit: 5 })
  assert.deepEqual(merged.map((x) => x.id), ['l_new'])
})

test('Phase 4: restLoadVerifiedSources filters strictly verified + enabled sources without composite index', async () => {
  process.env.FIREBASE_PROJECT_ID = 'test-proj'
  process.env.FIREBASE_WEB_API_KEY = 'test-key'

  const res = await restLoadVerifiedSources({
    fetchImpl: async (_url, init) => {
      const parsed = JSON.parse(init.body)
      assert.equal(parsed.structuredQuery.where.fieldFilter.field.fieldPath, 'verification_status')
      assert.equal(parsed.structuredQuery.where.fieldFilter.value.stringValue, 'verified')
      return {
        ok: true,
        json: async () => [
          {
            document: {
              name: 'projects/test-proj/databases/(default)/documents/alipur_sources/s1',
              fields: {
                source_id: { stringValue: 's1' },
                title: { stringValue: 'Enabled Source' },
                verification_status: { stringValue: 'verified' },
                enabled: { booleanValue: true },
              },
            },
          },
          {
            document: {
              name: 'projects/test-proj/databases/(default)/documents/alipur_sources/s2',
              fields: {
                source_id: { stringValue: 's2' },
                title: { stringValue: 'Disabled Source' },
                verification_status: { stringValue: 'verified' },
                enabled: { booleanValue: false },
              },
            },
          },
        ],
      }
    },
  })

  assert.deepEqual(res.map((s) => s.source_id), ['s1'])
})
