import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'

import { createApp } from '../app.js'
import {
  DEFAULT_FREE_EMBEDDING_MODEL,
  DEFAULT_FREE_TEXT_MODEL,
  VERIFIED_FREE_TEXT_MODELS,
  callGeminiInteraction,
  getGeminiMetrics,
  resetGeminiMetrics,
  resolveFreeEmbeddingModel,
  resolveFreeTextModels,
} from '../services/geminiManager.js'
import { clearGeminiKeyCooldowns } from '../lib/geminiKeys.js'
import { rankChunks } from '../services/retrieval.js'
import { createChatHandler } from '../services/chatHandler.js'
import {
  BACKUP_FORMAT,
  buildBackupBundle,
  executeNonDestructiveRestore,
  validateBackupRestoreDryRun,
} from '../services/backupService.js'
import {
  cleanupExpiredTelemetry,
  getAnalyticsSummary,
  getUnsyncedTelemetryPayload,
  markTelemetrySynced,
  recordChatTelemetry,
  resetAnalyticsMemory,
} from '../services/analyticsService.js'
import { buildPublicHealthSummary, resetApiSamples } from '../services/resourceMonitor.js'

function startTestServer() {
  const app = createApp()
  const server = http.createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

/* ── A. Gemini Free-Tier Allowlist, Blocking & Resilience ── */

test('Phase 6A: Blocks paid/deprecated Gemini model overrides and enforces verified free-tier allowlist', () => {
  resetGeminiMetrics()
  const prevModel = process.env.GEMINI_MODEL
  const prevEmbed = process.env.GEMINI_EMBEDDING_MODEL
  try {
    process.env.GEMINI_MODEL = 'gemini-4-carbon'
    process.env.GEMINI_EMBEDDING_MODEL = 'text-embedding-004-paid'

    const textModels = resolveFreeTextModels()
    assert.ok(textModels.includes(DEFAULT_FREE_TEXT_MODEL))
    assert.equal(textModels.includes('gemini-4-carbon'), false)

    const embedModel = resolveFreeEmbeddingModel()
    assert.equal(embedModel, DEFAULT_FREE_EMBEDDING_MODEL)

    const metrics = getGeminiMetrics()
    assert.ok(metrics.blocked_non_free_model_attempts >= 2)
    assert.ok(VERIFIED_FREE_TEXT_MODELS.includes('gemini-4-hydrogen'))
    assert.ok(VERIFIED_FREE_TEXT_MODELS.includes('gemini-3.5-flash-lite'))
  } finally {
    if (prevModel === undefined) delete process.env.GEMINI_MODEL
    else process.env.GEMINI_MODEL = prevModel
    if (prevEmbed === undefined) delete process.env.GEMINI_EMBEDDING_MODEL
    else process.env.GEMINI_EMBEDDING_MODEL = prevEmbed
    resetGeminiMetrics()
  }
})

test('Phase 6A: Centralized Gemini manager retries 429 quota failures with bounded backoff, coalesces in-flight, and caches safe requests', async () => {
  resetGeminiMetrics()
  clearGeminiKeyCooldowns()
  const keyNames = [
    'GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_FREE_API_KEY',
    'GOOGLE_API_KEY',
    ...Array.from({ length: 10 }, (_, idx) => `GEMINI_API_KEY_${idx + 1}`),
  ]
  const savedKeys = Object.fromEntries(keyNames.map((name) => [name, process.env[name]]))
  for (const name of keyNames) delete process.env[name]

  const prevModel = process.env.GEMINI_MODEL
  const prevFallback = process.env.GEMINI_FALLBACK_MODEL
  const prevFetch = globalThis.fetch
  let upstreamCalls = 0

  process.env.GEMINI_API_KEY = 'AIzaTestPrimaryKeyForPhase6UnitTests001'
  process.env.GEMINI_MODEL = 'gemini-4-hydrogen'
  process.env.GEMINI_FALLBACK_MODEL = 'gemini-4-hydrogen'
  globalThis.fetch = async () => {
    upstreamCalls += 1
    if (upstreamCalls <= 2) {
      return new Response(JSON.stringify({ error: { message: 'Resource exhausted', code: 429 } }), { status: 429 })
    }
    return new Response(JSON.stringify({ outputs: [{ type: 'text', text: 'Grounded Alipur answer [S1].' }] }), { status: 200 })
  }

  try {
    const cacheKeyPayload = { question: 'Where is Alipur?', sources: ['src_1'], language: 'en' }
    const noSleep = async () => {}
    const [r1, r2] = await Promise.all([
      callGeminiInteraction({ input: 'Where is Alipur?', operation: 'chat', cacheKeyPayload, maxBackoffRetries: 2, sleep: noSleep }),
      callGeminiInteraction({ input: 'Where is Alipur?', operation: 'chat', cacheKeyPayload, maxBackoffRetries: 2, sleep: noSleep }),
    ])
    assert.equal(r1.answer, 'Grounded Alipur answer [S1].')
    assert.equal(r2.answer, 'Grounded Alipur answer [S1].')
    assert.equal(upstreamCalls, 3)

    // Third call hits deterministic cache without hitting upstream
    const r3 = await callGeminiInteraction({ input: 'Where is Alipur?', operation: 'chat', cacheKeyPayload, maxBackoffRetries: 2, sleep: noSleep })
    assert.equal(r3.cache_hit, true)
    assert.equal(upstreamCalls, 3)

    const metrics = getGeminiMetrics()
    assert.ok(metrics.quota_429_count >= 2)
    assert.ok(metrics.response_cache.hits >= 1)
    assert.ok(metrics.in_flight_coalesced >= 1)
  } finally {
    globalThis.fetch = prevFetch
    for (const name of keyNames) {
      if (savedKeys[name] === undefined) delete process.env[name]
      else process.env[name] = savedKeys[name]
    }
    if (prevModel === undefined) delete process.env.GEMINI_MODEL
    else process.env.GEMINI_MODEL = prevModel
    if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL
    else process.env.GEMINI_FALLBACK_MODEL = prevFallback
    clearGeminiKeyCooldowns()
    resetGeminiMetrics()
  }
})

/* ── B. Multilingual Real-World QA Matrix & Safeguards ── */

test('Phase 6B: Multilingual quality matrix across Alipur info, Islamic reference, Marja isolation, PDF citations, freshness, and insufficient evidence', async () => {
  const chunks = [
    {
      id: 'alipur_en',
      title: 'Alipur Village Heritage Guide',
      content: 'Alipur is a Shia-majority village in Gauribidanur taluk of Chikkaballapur district in Karnataka, known for education and healthcare.',
      category: 'alipur',
      authority: null,
      language: 'en',
      review_status: 'approved',
      source_url: 'https://alipur.org/about',
      source_name: 'Alipur Community Portal',
      document_id: 'doc_alipur',
      source_id: 'src_alipur',
      trust_tier: 'official',
      published_at: '2026-06-01T00:00:00Z',
    },
    {
      id: 'alipur_kn',
      title: 'ಅಲೀಪುರ ಗ್ರಾಮದ ಮಾಹಿತಿ',
      content: 'ಅಲೀಪುರ ಕರ್ನಾಟಕದ ಚಿಕ್ಕಬಳ್ಳಾಪುರ ಜಿಲ್ಲೆಯ ಗೌರಿಬಿದನೂರು ತಾಲ್ಲೂಕಿನ ಪ್ರಸಿದ್ಧ ಗ್ರಾಮವಾಗಿದೆ.',
      category: 'alipur',
      authority: null,
      language: 'kn',
      review_status: 'approved',
      source_url: 'https://alipur.org/kn',
      source_name: 'Alipur Portal',
      document_id: 'doc_alipur_kn',
      source_id: 'src_alipur',
      trust_tier: 'reviewed',
      published_at: '2026-05-01T00:00:00Z',
    },
    {
      id: 'islam_ur',
      title: 'نہج البلاغہ خطبہ تقویٰ',
      content: 'امام علی علیہ السلام نے نہج البلاغہ میں تقویٰ، انصاف اور علم کی اہمیت بیان فرمائی ہے اور اہل بیت کی پیروی کا درس دیا ہے۔',
      category: 'islamic_reference',
      authority: null,
      language: 'ur',
      review_status: 'approved',
      source_url: 'https://al-islam.org/nahj',
      source_name: 'Al-Islam.org',
      document_id: 'doc_nahj',
      source_id: 'src_islam',
      trust_tier: 'reviewed',
      page_number: 42,
      section_heading: 'Khutbah on Taqwa',
      published_at: '2025-11-01T00:00:00Z',
    },
    {
      id: 'sistani_roman_old',
      title: 'Sistani Old Travel Guide',
      content: 'Safar mein qasr namaz parhna zaroori hai jab musafat 44 km ho (old 2018 edition).',
      category: 'marja',
      authority: 'sistani',
      language: 'roman-ur',
      review_status: 'approved',
      source_url: 'https://sistani.org/old-guide.pdf',
      source_name: 'Sistani Archive',
      document_id: 'doc_sistani_old',
      source_id: 'src_sistani',
      trust_tier: 'candidate',
      page_number: 18,
      section_heading: 'Safar Rulings',
      published_at: '2018-01-01T00:00:00Z',
    },
    {
      id: 'sistani_roman_official',
      title: 'Sistani Official Minhaj — Travel Prayers',
      content: 'Safar mein qasr namaz char rakat ki jagah do rakat hoti hai agar sharait mukammal hon (official 2026 update).',
      category: 'marja',
      authority: 'sistani',
      language: 'roman-ur',
      review_status: 'approved',
      source_url: 'https://www.sistani.org/english/book/48/2260/',
      source_name: 'Office of Ayatollah Sistani',
      document_id: 'doc_sistani_2026',
      source_id: 'src_sistani',
      trust_tier: 'official',
      page_number: 114,
      section_heading: 'Traveller Prayer (Qasr)',
      published_at: '2026-10-01T00:00:00Z',
    },
    {
      id: 'khamenei_ruling',
      title: 'Khamenei Official Travel Rules',
      content: 'Khamenei ruling on travel prayer states specific conditions for watan and qasr.',
      category: 'marja',
      authority: 'khamenei',
      language: 'en',
      review_status: 'approved',
      source_url: 'https://www.leader.ir/travel',
      source_name: 'Leader.ir',
      document_id: 'doc_khamenei',
      source_id: 'src_khamenei',
      trust_tier: 'official',
      published_at: '2026-10-01T00:00:00Z',
    },
  ]

  // 1. English Alipur info
  const rEn = rankChunks({ query: 'Where is Alipur village in Karnataka?', chunks, authority: null })
  assert.equal(rEn.results[0].chunk.id, 'alipur_en')

  // 2. Kannada Alipur info
  const rKn = rankChunks({ query: 'ಅಲೀಪುರ ಕರ್ನಾಟಕ ಜಿಲ್ಲೆ', chunks, authority: null })
  assert.equal(rKn.results[0].chunk.id, 'alipur_kn')

  // 3. Urdu Islamic reference + PDF page citation preserved
  const rUr = rankChunks({ query: 'نہج البلاغہ تقویٰ', chunks, authority: null })
  assert.equal(rUr.results[0].chunk.id, 'islam_ur')
  assert.equal(rUr.results[0].chunk.page_number, 42)
  assert.equal(rUr.results[0].chunk.section_heading, 'Khutbah on Taqwa')

  // 4. Roman Urdu + Marja Isolation + Official Freshness wins over older candidate
  const rSistani = rankChunks({ query: 'Safar mein qasr namaz', chunks, authority: 'sistani' })
  assert.equal(rSistani.results[0].chunk.id, 'sistani_roman_official')
  assert.ok(rSistani.results.every((r) => r.chunk.authority === 'sistani'))

  // 5. No Marja leaked without selecting authority
  const rGeneral = rankChunks({ query: 'travel qasr prayer ruling', chunks, authority: null })
  assert.equal(rGeneral.results.some((r) => r.chunk.category === 'marja'), false)

  // 6. Insufficient evidence handling for unverified local/Marja queries & unavailable knowledge store
  let telemetryRecorded = null
  let generatePayload = null
  const handler = createChatHandler({
    retrieve: async () => Object.assign([], { method: 'hybrid_v2', confidence: { level: 'none' } }),
    baseline: () => [],
    liveSearch: null,
    generate: async (payload) => {
      generatePayload = payload
      return { answer: "I couldn't verify this from the approved sources available to me.", model: 'gemini-4-hydrogen' }
    },
    recordTelemetry: (entry) => { telemetryRecorded = entry },
  })
  let out
  await handler({ body: { message: 'What does Sistani say about Mars rover fasting?', language: 'en' } }, { json: (v) => { out = v } })
  assert.equal(out.kind, 'answer')
  assert.equal(out.confidence, 'none')
  assert.equal(out.sources.length, 0)
  assert.equal(generatePayload.confidence.level, 'none')
  assert.equal(telemetryRecorded.insufficientReason, 'no_authority_sources')

  const unavailableHandler = createChatHandler({
    retrieve: async () => { throw Object.assign(new Error('No Firestore'), { code: 'PERMISSION_DENIED' }) },
    baseline: () => [],
    liveSearch: null,
    generate: async () => { throw new Error('Should not call Gemini when local/Marja store is unavailable') },
    recordTelemetry: () => {},
  })
  await assert.rejects(
    () => unavailableHandler({ body: { message: 'Who built the Alipur central clocktower in 1901?', language: 'en' } }, { json: () => {} }),
    { code: 'KNOWLEDGE_NOT_CONFIGURED' },
  )
})

/* ── C. Secret-Free Backup Export, Dry-Run Validation & Non-Destructive Restore ── */

test('Phase 6C: Backup export redacts secrets/PII/rules, dry-run validates strictly, and restore never overwrites existing approved/reviewed data', async () => {
  const sources = [
    {
      source_id: 'src_existing_verified',
      title: 'Official Alipur Portal',
      base_url: 'https://alipur.org',
      domain: 'alipur.org',
      category: 'alipur',
      source_type: 'website',
      trust_tier: 'official',
      verification_status: 'verified',
      enabled: true,
      verified_by: 'admin_uid_secret_123',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ]
  const documents = [
    {
      document_id: 'doc_existing_approved',
      source_id: 'src_existing_verified',
      original_url: 'https://alipur.org/history',
      title: 'Alipur History',
      content_hash: 'abc123',
      extraction_status: 'extracted',
      review_status: 'approved',
      quality_reviewed_by: 'admin_uid_secret_123',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ]
  const chunks = [
    {
      id: 'a'.repeat(64),
      document_id: 'doc_existing_approved',
      source_id: 'src_existing_verified',
      title: 'Alipur History',
      content: 'Approved community article contact@secret.com AIzaSyFakeKey123456789012345',
      source_url: 'https://alipur.org/history',
      category: 'alipur',
      source_hash: 'deadbeef1234',
      chunk_index: 0,
      chunk_count: 1,
      review_status: 'approved',
      rights_status: 'reviewer_declared_basis',
      rights_basis: 'public_domain',
      reviewed_by: 'admin_uid_secret_123',
      embedding: [0.1, 0.2, 0.3],
      ingested_at: '2026-01-01T00:00:00Z',
    },
  ]

  const bundle = buildBackupBundle({ sources, documents, chunks })
  assert.equal(bundle.format, BACKUP_FORMAT)
  assert.equal(bundle.pii_and_secrets_redacted, true)
  assert.equal(bundle.embeddings_included, false)
  const serialized = JSON.stringify(bundle)
  assert.equal(serialized.includes('admin_uid_secret_123'), false)
  assert.equal(serialized.includes('AIzaSyFakeKey'), false)
  assert.equal(serialized.includes('contact@secret.com'), false)
  assert.equal(serialized.includes('service cloud.firestore'), false)

  // Reject executable security rules or secret fields on restore
  assert.throws(() => {
    validateBackupRestoreDryRun({
      bundle: {
        format: BACKUP_FORMAT,
        data: { sources: [], documents: [], chunks: [], firestore_rules: 'allow read, write: if true;' },
      },
    })
  }, /forbidden|rule/i)

  // Restore bundle containing 1 existing approved record + 1 new missing source + 1 new chunk + 1 invalid Marja record
  const restoreBundle = {
    format: BACKUP_FORMAT,
    data: {
      sources: [
        { ...bundle.data.sources[0], title: 'OVERWRITTEN HACKED TITLE', verification_status: 'rejected' },
        {
          source_id: 'src_new_missing',
          title: 'New Islamic Source',
          base_url: 'https://al-islam.org',
          domain: 'al-islam.org',
          category: 'islamic_reference',
          source_type: 'website',
          trust_tier: 'candidate',
          verification_status: 'unverified',
          enabled: false,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        },
        {
          source_id: 'src_bad_marja',
          title: 'Missing Authority Marja',
          base_url: 'https://example.org/marja',
          category: 'marja',
          authority: null,
        },
      ],
      documents: [...bundle.data.documents],
      chunks: [
        { ...bundle.data.chunks[0], content: 'OVERWRITTEN CONTENT' },
        {
          id: 'b'.repeat(64),
          document_id: 'doc_new_missing',
          source_id: 'src_new_missing',
          title: 'New Restored Chunk',
          content: 'Restored reference content staged safely for review.',
          source_url: 'https://al-islam.org/intro',
          category: 'islamic_reference',
          source_hash: 'cafe1234',
          chunk_index: 0,
          chunk_count: 1,
          review_status: 'approved',
          rights_basis: 'license_allows_rag',
          ingested_at: '2026-12-01T00:00:00Z',
        },
      ],
    },
  }

  const dryRun = validateBackupRestoreDryRun({
    bundle: restoreBundle,
    existingSources: sources,
    existingDocuments: documents,
    existingChunks: chunks,
  })
  assert.equal(dryRun.dry_run, true)
  assert.equal(dryRun.preview.sources.new_to_insert, 1)
  assert.equal(dryRun.preview.sources.skipped_protected_reviewed, 1)
  assert.equal(dryRun.preview.sources.invalid_rejected, 1)
  assert.equal(dryRun.preview.chunks.new_to_insert, 1)
  assert.equal(dryRun.preview.chunks.skipped_protected_reviewed, 1)
  // Restored missing chunk is staged as pending per firestore.rules create policy
  assert.equal(dryRun.plan.chunks_to_create[0].record.review_status, 'pending')

  // Execute non-destructive restore against in-memory fake Firestore DB
  const store = new Map()
  store.set('alipur_sources/src_existing_verified', { ...sources[0] })
  store.set('alipur_documents/doc_existing_approved', { ...documents[0] })
  store.set(`alipur_knowledge_chunks/${'a'.repeat(64)}`, { ...chunks[0] })

  const fakeDb = {
    collection(col) {
      return {
        async get() {
          const docs = []
          for (const [k, v] of store.entries()) {
            if (k.startsWith(`${col}/`)) docs.push({ id: k.split('/')[1], data: () => v })
          }
          return { docs }
        },
        doc(id) {
          const key = `${col}/${id}`
          return {
            key,
            async get() {
              const v = store.get(key)
              return { exists: Boolean(v), id, data: () => v }
            },
            async set(data) {
              store.set(key, data)
            },
          }
        },
      }
    },
    batch() {
      const ops = []
      return {
        set(ref, data) { ops.push({ ref, data }) },
        async commit() { for (const op of ops) await op.ref.set(op.data) },
      }
    },
  }

  const res = await executeNonDestructiveRestore({ bundle: restoreBundle, dbOverride: fakeDb })
  assert.equal(res.restored.sources_inserted, 1)
  assert.equal(res.restored.chunks_inserted, 1)
  // Verify existing approved/verified records were NEVER overwritten
  assert.equal(store.get('alipur_sources/src_existing_verified').title, 'Official Alipur Portal')
  assert.equal(store.get('alipur_sources/src_existing_verified').verification_status, 'verified')
  assert.equal(store.get(`alipur_knowledge_chunks/${'a'.repeat(64)}`).review_status, 'approved')
  assert.equal(store.get(`alipur_knowledge_chunks/${'b'.repeat(64)}`).review_status, 'pending')
})

/* ── D. Telemetry Storage Distinction, Retention Pruning & Rules Check ── */

test('Phase 6D: Distinguishes temporary server-memory events vs Firestore-synced events and blocks anonymous telemetry writes in firestore.rules', async () => {
  resetAnalyticsMemory()
  const nowMs = Date.parse('2026-12-05T10:00:00.000Z')
  await recordChatTelemetry({
    question: 'Question with Bearer mySecretToken123 and email@example.org',
    language: 'en',
    category: 'alipur',
    sources: [],
    confidence: { level: 'none' },
    nowMs,
  })

  const beforeSync = await getAnalyticsSummary()
  assert.equal(beforeSync.telemetry_status.mode, 'temporary_server_memory')
  assert.equal(beforeSync.telemetry_status.memory_only_events, 1)
  assert.equal(beforeSync.telemetry_status.firestore_synced_events, 0)
  assert.equal(beforeSync.telemetry_status.anonymous_firestore_writes_blocked, true)

  const unsynced = getUnsyncedTelemetryPayload(nowMs)
  assert.equal(unsynced.count, 1)
  assert.equal(JSON.stringify(unsynced.events).includes('mySecretToken123'), false)
  assert.equal(JSON.stringify(unsynced.events).includes('email@example.org'), false)

  markTelemetrySynced([unsynced.events[0].id])
  const afterSync = await getAnalyticsSummary()
  assert.equal(afterSync.telemetry_status.mode, 'firestore_persisted')
  assert.equal(afterSync.telemetry_status.firestore_synced_events, 1)
  assert.equal(afterSync.telemetry_status.memory_only_events, 0)

  // Cleanup after 31 days prunes expired item
  const cleaned = await cleanupExpiredTelemetry(nowMs + 31 * 86_400_000)
  assert.ok(cleaned.memory_removed >= 1)
  resetAnalyticsMemory()

  // Verify firestore.rules requires isAdmin() for create/update/delete/read on alipur_retrieval_telemetry
  const rulesText = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8')
  const matchSection = rulesText.match(/match \/alipur_retrieval_telemetry\/\{eventId\}[\s\S]*?\n\s{4}\}/)?.[0] || ''
  assert.ok(matchSection.includes('allow create: if isAdmin()'))
  assert.ok(matchSection.includes('allow delete: if isAdmin()'))
  assert.equal(/allow\s+(create|write|read|update)\s*:\s*if\s+true/.test(matchSection), false)
})

/* ── E. Public Health Redaction & Protected Phase 6 Admin Endpoints ── */

test('Phase 6E: /api/health returns safe public JSON without secrets/PII and Phase 6 admin routes require auth (401)', async () => {
  resetApiSamples()
  const { baseUrl, close } = await startTestServer()
  try {
    const healthRes = await fetch(`${baseUrl}/api/health`)
    assert.equal(healthRes.status, 200)
    const healthJson = await healthRes.json()
    assert.equal(healthJson.ok, true)
    assert.ok(healthJson.components?.retrieval_cache)
    assert.ok(healthJson.api_5m)
    const raw = JSON.stringify(healthJson)
    assert.equal(raw.includes('AIza'), false)
    assert.equal(raw.includes('GEMINI_API_KEY'), false)
    assert.equal(raw.includes('@'), false)

    const summary = buildPublicHealthSummary({ uptimeSeconds: 10 })
    assert.equal(summary.service, 'alipur-ai-api')

    const protectedEndpoints = [
      ['GET', '/api/admin/resources'],
      ['GET', '/api/admin/backup/export'],
      ['POST', '/api/admin/backup/export'],
      ['POST', '/api/admin/backup/restore/dry-run'],
      ['POST', '/api/admin/backup/restore'],
      ['GET', '/api/admin/analytics/unsynced'],
      ['POST', '/api/admin/analytics/mark-synced'],
      ['POST', '/api/admin/analytics/cleanup'],
    ]
    for (const [method, endpoint] of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify({}),
      })
      assert.equal(res.status, 401, `${method} ${endpoint} must reject unauthenticated callers`)
    }
  } finally {
    await close()
  }
})
