import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'

import { createApp } from '../app.js'
import { createChatHandler } from '../services/chatHandler.js'
import {
  detectAuthorities,
  detectQueryLanguage,
  evaluateEvidenceTransparency,
  toPublicSources,
  validateCitations,
} from '../services/chatLogic.js'
import { rankChunks } from '../services/retrieval.js'
import { callGeminiInteraction, resetGeminiMetrics } from '../services/geminiManager.js'
import { clearGeminiKeyCooldowns } from '../lib/geminiKeys.js'
import {
  cleanupExpiredFeedback,
  getUnsyncedFeedbackPayload,
  markFeedbackSynced,
  recordCommunityFeedback,
  resetFeedbackMemory,
  updateFeedbackStatus,
} from '../services/feedbackService.js'
import { buildCommunityInsightsReport, getCommunityInsightsReport } from '../services/insightsService.js'
import { resetAnalyticsMemory } from '../services/analyticsService.js'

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

function makeFakeFirestore() {
  const store = new Map()
  return {
    store,
    collection(col) {
      return {
        limit(n) {
          return {
            async get() {
              const docs = []
              for (const [k, v] of store.entries()) {
                if (k.startsWith(`${col}/`)) docs.push({ id: k.split('/')[1], data: () => v, ref: { _key: k } })
                if (docs.length >= n) break
              }
              return { docs, size: docs.length, empty: docs.length === 0 }
            },
          }
        },
        where(field, op, value) {
          return {
            limit(n) {
              return {
                async get() {
                  const docs = []
                  for (const [k, v] of store.entries()) {
                    if (!k.startsWith(`${col}/`)) continue
                    const matches = op === '<=' ? String(v[field] || '') <= String(value) : v[field] === value
                    if (matches) docs.push({ id: k.split('/')[1], data: () => v, ref: { _key: k } })
                    if (docs.length >= n) break
                  }
                  return { docs, size: docs.length, empty: docs.length === 0 }
                },
              }
            },
          }
        },
        doc(id) {
          const key = `${col}/${id}`
          return {
            _key: key,
            async get() {
              const v = store.get(key)
              return { exists: Boolean(v), id, data: () => v }
            },
            async set(data) {
              store.set(key, { ...data })
            },
            async update(patch) {
              const prev = store.get(key) || {}
              store.set(key, { ...prev, ...patch })
            },
          }
        },
      }
    },
    batch() {
      const deletes = []
      return {
        delete(ref) {
          deletes.push(ref._key)
        },
        async commit() {
          for (const key of deletes) store.delete(key)
        },
      }
    },
  }
}

/* ── 1. Real-World Village, Islamic & 5-Marja Isolation QA Matrix ── */

test('Phase 7A: Covers Alipur local life, Islamic education, general knowledge, all 5 isolated Marjas, and multilingual detection', async () => {
  const corpus = [
    {
      id: 'alipur_hist',
      title: 'Alipur Village History & Demographics',
      content: 'Alipur is a historic Shia-majority village in Gauribidanur taluk, Chikkaballapur district, Karnataka.',
      category: 'alipur',
      authority: null,
      language: 'en',
      review_status: 'approved',
      source_url: 'https://alipur.org/history',
      source_name: 'Alipur Heritage',
      trust_tier: 'official',
      published_at: '2026-07-01T00:00:00Z',
    },
    {
      id: 'alipur_edu_places',
      title: 'Alipur Schools, Anjuman Hospital & Muharram Events',
      content: 'Anjuman-e-Jafaria administers schools, community hospital services, main Imambargah, and annual Muharram majlis programs in Alipur.',
      category: 'alipur',
      authority: null,
      language: 'en',
      review_status: 'approved',
      source_url: 'https://alipur.org/institutions',
      source_name: 'Alipur Anjuman',
      trust_tier: 'reviewed',
      published_at: '2026-09-01T00:00:00Z',
    },
    {
      id: 'islam_quran_hadith',
      title: 'Quran, Hadith & Ahlul Bayt Primer',
      content: 'In Twelver Shia Islam, Hadith al-Thaqalayn emphasizes holding fast to the Quran and the Ahlul Bayt.',
      category: 'islamic_reference',
      authority: null,
      language: 'en',
      review_status: 'approved',
      source_url: 'https://al-islam.org/thaqalayn',
      source_name: 'Al-Islam.org',
      trust_tier: 'reviewed',
      section_heading: 'Hadith al-Thaqalayn',
      page_number: 12,
    },
    ...['sistani', 'shirazi', 'khamenei', 'makarem', 'wahid'].map((auth) => ({
      id: `marja_${auth}`,
      title: `Official ${auth} Khums Ruling`,
      content: `According to ${auth}, khums (one-fifth) applies to annual surplus income after legitimate household expenses.`,
      category: 'marja',
      authority: auth,
      language: 'en',
      review_status: 'approved',
      source_url: `https://example.org/${auth}/khums`,
      source_name: `Office of ${auth}`,
      trust_tier: 'official',
      published_at: '2026-10-01T00:00:00Z',
    })),
  ]

  // Verify each of the 5 Marjas stays 100% isolated
  for (const auth of ['sistani', 'shirazi', 'khamenei', 'makarem', 'wahid']) {
    const res = rankChunks({ query: 'khums annual surplus ruling', chunks: corpus, authority: auth })
    assert.ok(res.results.length >= 1, `Expected result for ${auth}`)
    assert.ok(res.results.every((r) => r.chunk.authority === auth), `Leaked another Marja into ${auth}`)
  }

  // Verify mixed-language, Kannada, Urdu, and Roman Urdu detection while respecting explicit language
  assert.deepEqual(detectQueryLanguage('ಅಲೀಪುರ ಶಾಲೆಗಳ ಬಗ್ಗೆ ತಿಳಿಸಿ'), { detected_language: 'kn', mixed_language: false })
  assert.deepEqual(detectQueryLanguage('علی پور کے مدارس اور ہسپتال کے بارے میں بتائیں'), { detected_language: 'ur', mixed_language: false })
  assert.deepEqual(detectQueryLanguage('Alipur mein school aur hospital kahan hain?'), { detected_language: 'roman-ur', mixed_language: false })
  const mixed = detectQueryLanguage('Where is Alipur and yahan namaz kab hoti hai?')
  assert.equal(mixed.detected_language, 'roman-ur')
  assert.equal(mixed.mixed_language, true)
  assert.deepEqual(detectAuthorities('Makarem Shirazi vs Sistani'), ['sistani', 'makarem'])

  // End-to-end chatHandler honors explicit selection ('kn') over English/Roman Urdu query and falls back safely on unsupported 'fr'
  const handler = createChatHandler({
    retrieve: async (q, opts) => Object.assign(
      rankChunks({ query: q, chunks: corpus, authority: opts.authority }).results.map((r) => r.chunk),
      { method: 'hybrid_v2', confidence: { level: 'high' } },
    ),
    baseline: () => [],
    liveSearch: null,
    generate: async ({ language, sources }) => ({
      answer: sources.length ? `Verified reply in ${language} [S1].` : `General reply in ${language}.`,
      model: 'gemini-4-hydrogen',
    }),
    recordTelemetry: () => {},
  })

  let explicitRes
  await handler({ body: { message: 'Tell me about Alipur schools and hospital', language: 'kn' } }, { json: (v) => { explicitRes = v } })
  assert.equal(explicitRes.transparency.selected_language, 'kn')
  assert.equal(explicitRes.transparency.detected_input_language, 'en')
  assert.equal(explicitRes.transparency.evidence_level, 'verified_sources')
  assert.equal(explicitRes.sources[0].machine_translated, true)
  assert.equal(explicitRes.sources[0].original_language, 'en')

  let unsupportedLangRes
  await handler({ body: { message: 'Alipur ke baare mein bataiye', language: 'fr' } }, { json: (v) => { unsupportedLangRes = v } })
  assert.equal(unsupportedLangRes.transparency.selected_language, 'roman-ur')
  assert.equal(unsupportedLangRes.transparency.unsupported_language_fallback, 'fr')

  // Makarem Shirazi must isolate to 'makarem' (never 'shirazi')
  let makaremRes
  await handler({ body: { message: 'What does Ayatollah Makarem Shirazi say about khums?', language: 'ur' } }, { json: (v) => { makaremRes = v } })
  assert.equal(makaremRes.authority, 'makarem')
  assert.equal(makaremRes.notice, 'not_a_fatwa')
  assert.equal(makaremRes.transparency.marja_isolated, 'makarem')
  assert.equal(makaremRes.transparency.official_translation_warning, true)
})

/* ── 2. Honest Confidence Calibration & Citation Validation ── */

test('Phase 7B: Confidence calibration downgrades weak/invalid citations even when [S1] is present, and warns on translated Marja rulings', () => {
  const oneSource = [{ id: 's1', title: 'Sistani Khums', category: 'marja', authority: 'sistani', language: 'en', trust_tier: 'official' }]

  // Valid [S1] + fabricated [S99] must fail citation validation and lower confidence
  const cit = validateCitations('According to [S1] and [S99].', oneSource)
  assert.equal(cit.valid, false)
  assert.deepEqual(cit.invalid_indices, [99])

  const calibratedInvalid = evaluateEvidenceTransparency({
    sources: oneSource,
    retrievalConfidence: { level: 'high' },
    citationValidation: cit,
    selectedLanguage: 'ur',
    detectedLanguage: 'ur',
    authority: 'sistani',
    ruling: true,
  })
  assert.equal(calibratedInvalid.effective_confidence, 'low')
  assert.equal(calibratedInvalid.transparency.evidence_level, 'limited_evidence')
  assert.equal(calibratedInvalid.transparency.official_translation_warning, true)

  // Candidate-only source without official/reviewed/live status cannot claim high confidence
  const candidateOnly = evaluateEvidenceTransparency({
    sources: [{ id: 'c1', title: 'Unverified Note', category: 'general', language: 'en', trust_tier: 'candidate' }],
    retrievalConfidence: { level: 'high' },
    citationValidation: { valid: true, cited_indices: [1], invalid_indices: [] },
    selectedLanguage: 'en',
    detectedLanguage: 'en',
  })
  assert.equal(candidateOnly.effective_confidence, 'low')
  assert.equal(candidateOnly.transparency.evidence_level, 'limited_evidence')

  // Direct public source serialization preserves original language
  const pub = toPublicSources(oneSource, 'kn')
  assert.equal(pub[0].original_language, 'en')
  assert.equal(pub[0].machine_translated, true)
})

/* ── 3. Feedback Privacy, Abuse Protection, Knowledge Isolation & Restart Survival ── */

test('Phase 7C: Community feedback validates inputs, protects privacy, rejects spam/bots, survives server restart after sync, and keeps Firestore rules locked', async () => {
  resetFeedbackMemory()
  resetAnalyticsMemory()
  const fakeDb = makeFakeFirestore()
  const seedKey = 'alipur_knowledge_chunks/approved_seed_1'
  fakeDb.store.set(seedKey, { title: 'Approved Alipur Fact', review_status: 'approved', category: 'alipur' })

  // Honeypot rejection
  await assert.rejects(
    () => recordCommunityFeedback({ rating: 'not_helpful', website: 'https://spam.example' }, { callerKey: '10.0.0.1' }),
    { code: 'INVALID_FEEDBACK' },
  )

  // Missing/invalid rating rejected
  await assert.rejects(
    () => recordCommunityFeedback({ rating: 'unknown_value' }, { callerKey: '10.0.0.1' }),
    { code: 'INVALID_FEEDBACK_RATING' },
  )

  // Valid feedback recorded with PII/secrets redacted & held in temporary memory when no server DB connected
  const nowMs = Date.parse('2026-12-10T08:00:00.000Z')
  const saved = await recordCommunityFeedback(
    {
      rating: 'not_helpful',
      reason: 'citation_problem',
      comment: 'Call me 9876543210 or email villager@example.com; key AIzaSySecretKey12345678901234',
      question: 'Where is the post office in Alipur? email@test.org',
      answer_excerpt: 'Post office info Bearer secret_token_abc',
      language: 'roman-ur',
      detected_language: 'roman-ur',
      category: 'alipur',
      confidence: 'low',
      evidence_level: 'limited_evidence',
      source_refs: [{ source_id: 'src_1', source_name: 'Alipur Directory', title: 'Postal Services' }],
    },
    { callerKey: '10.0.0.2', nowMs },
  )
  assert.equal(saved.rating, 'not_helpful')
  assert.equal(saved.reason, 'citation_problem')
  assert.equal(saved.synced_to_firestore, false)
  assert.equal(saved.storage_source, 'memory_only')

  // Duplicate spam within 15-min window blocked with 429
  await assert.rejects(
    () => recordCommunityFeedback(
      {
        rating: 'not_helpful',
        reason: 'citation_problem',
        question: 'Where is the post office in Alipur? email@test.org',
        answer_excerpt: 'Post office info Bearer secret_token_abc',
      },
      { callerKey: '10.0.0.2', nowMs: nowMs + 60_000 },
    ),
    { status: 429, code: 'DUPLICATE_FEEDBACK' },
  )

  // Verify sanitization + sync to fake Firestore + persistence after simulated server restart
  const unsynced = getUnsyncedFeedbackPayload(nowMs)
  assert.equal(unsynced.count, 1)
  const serialized = JSON.stringify(unsynced.items)
  assert.equal(serialized.includes('villager@example.com'), false)
  assert.equal(serialized.includes('9876543210'), false)
  assert.equal(serialized.includes('AIzaSySecretKey'), false)
  assert.equal(serialized.includes('secret_token_abc'), false)

  for (const item of unsynced.items) {
    await fakeDb.collection('alipur_community_feedback').doc(item.id).set(item)
  }
  const syncState = markFeedbackSynced(unsynced.items.map((i) => i.id))
  assert.equal(syncState.marked, 1)
  assert.equal(syncState.remaining_unsynced, 0)

  // Simulate full server process restart by clearing server memory!
  resetFeedbackMemory()
  const afterRestart = await getCommunityInsightsReport({
    snapshot: { sources: [], documents: [], chunks: [], jobs: [] },
    dbOverride: fakeDb,
  })
  assert.equal(afterRestart.feedback_status.mode, 'firestore_persisted')
  assert.equal(afterRestart.feedback_status.firestore_synced_items, 1)
  assert.equal(afterRestart.community_insights.total_feedback, 1)
  assert.equal(afterRestart.knowledge_gaps.citation_problems_total, 1)
  assert.ok(afterRestart.knowledge_gaps.recommended_actions.every((a) => a.auto_applied === false))

  // Admin triaging feedback updates status only; approved knowledge chunk remains completely untouched
  const triaged = await updateFeedbackStatus(saved.id, {
    status: 'resolved',
    note: 'Verified post office hours & queued new source manually',
    actorUid: 'admin_1',
    dbOverride: fakeDb,
  })
  assert.equal(triaged.status, 'resolved')
  assert.deepEqual(fakeDb.store.get(seedKey), { title: 'Approved Alipur Fact', review_status: 'approved', category: 'alipur' })

  // Retention cleanup at +91 days deletes expired Firestore item
  const pruned = await cleanupExpiredFeedback(nowMs + 91 * 86_400_000, { dbOverride: fakeDb })
  assert.equal(pruned.firestore_deleted, 1)

  // Verify firestore.rules blocks anonymous feedback creation/reads/updates/deletes
  const rulesText = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8')
  const fbMatch = rulesText.match(/match \/alipur_community_feedback\/\{feedbackId\}[\s\S]*?\n\s{4}\}/)?.[0] || ''
  assert.ok(fbMatch.includes('allow get: if isAdmin()'))
  assert.ok(fbMatch.includes('allow list: if isAdmin()'))
  assert.ok(fbMatch.includes('allow create: if isAdmin()'))
  assert.ok(fbMatch.includes('allow update: if isAdmin()'))
  assert.ok(fbMatch.includes('allow delete: if isAdmin()'))
  assert.equal(/allow\s+(create|write|read|update)\s*:\s*if\s+true/.test(fbMatch), false)
})

/* ── 4. Public Feedback HTTP Rate Limit & Admin Route Auth Protection ── */

test('Phase 7D: Public /api/feedback validates & rate limits requests while /api/admin/insights & /api/admin/feedback/* enforce 401 auth', async () => {
  resetFeedbackMemory()
  const prevLimit = process.env.FEEDBACK_RATE_LIMIT
  process.env.FEEDBACK_RATE_LIMIT = '3'
  const { baseUrl, close } = await startTestServer()

  try {
    // Valid submission -> 201
    const okRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rating: 'helpful',
        question: 'Where is Alipur?',
        answer_excerpt: 'Alipur is in Chikkaballapur district.',
        language: 'en',
        category: 'alipur',
      }),
    })
    assert.equal(okRes.status, 201)
    const okJson = await okRes.json()
    assert.equal(okJson.success, true)

    // 2nd & 3rd different questions allowed, 4th blocked with 429 FEEDBACK_RATE_LIMIT
    for (const q of ['Q2', 'Q3']) {
      const r = await fetch(`${baseUrl}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: 'helpful', question: q, language: 'en' }),
      })
      assert.equal(r.status, 201)
    }
    const limitedRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 'helpful', question: 'Q4', language: 'en' }),
    })
    assert.equal(limitedRes.status, 429)

    // Verify all admin insights & feedback routes reject anonymous requests with 401
    const protectedEndpoints = [
      ['GET', '/api/admin/insights'],
      ['POST', '/api/admin/insights/summarize'],
      ['GET', '/api/admin/feedback/unsynced'],
      ['POST', '/api/admin/feedback/mark-synced'],
      ['POST', '/api/admin/feedback/cleanup'],
      ['PATCH', '/api/admin/feedback/fb_123456'],
    ]
    for (const [method, endpoint] of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify({}),
      })
      assert.equal(res.status, 401, `${method} ${endpoint} must require admin auth`)
    }
  } finally {
    if (prevLimit === undefined) delete process.env.FEEDBACK_RATE_LIMIT
    else process.env.FEEDBACK_RATE_LIMIT = prevLimit
    await close()
    resetFeedbackMemory()
  }
})

/* ── 5. Insights Read-Only Gap Aggregation, Concurrency, Quota Fallback & Edge Cases ── */

test('Phase 7E: Handles concurrent chat load, Gemini 429 key rotation recovery, and overlong/empty input rejection safely', async () => {
  resetGeminiMetrics()
  clearGeminiKeyCooldowns()
  const keyNames = ['GEMINI_API_KEY', 'GEMINI_API_KEYS', 'GEMINI_FREE_API_KEY', 'GOOGLE_API_KEY']
  const savedKeys = Object.fromEntries(keyNames.map((n) => [n, process.env[n]]))
  for (const n of keyNames) delete process.env[n]
  const prevFetch = globalThis.fetch

  process.env.GEMINI_API_KEYS = 'AIzaTestKeyRotateA00000000000000001,AIzaTestKeyRotateB00000000000000002'
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { message: 'Quota exceeded', code: 429 } }), { status: 429 })
    }
    return new Response(JSON.stringify({ outputs: [{ type: 'text', text: 'Alipur is in Karnataka [S1].' }] }), { status: 200 })
  }

  try {
    // Quota 429 on key #1 rotates seamlessly to key #2
    const rotated = await callGeminiInteraction({
      input: 'Alipur location',
      operation: 'chat',
      cacheKeyPayload: { q: 'rotate-test', t: Date.now() },
      maxBackoffRetries: 1,
      sleep: async () => {},
    })
    assert.equal(rotated.answer, 'Alipur is in Karnataka [S1].')
    assert.ok(calls >= 2)

    // 10 concurrent chat executions complete cleanly without cross-talk
    const handler = createChatHandler({
      retrieve: async (_q, opts) => Object.assign(
        opts.authority === 'shirazi'
          ? [{ id: 'sh_1', title: 'Shirazi Guide', category: 'marja', authority: 'shirazi', language: 'en', trust_tier: 'official', excerpt: 'Shirazi excerpt' }]
          : [{ id: 'al_1', title: 'Alipur Portal', category: 'alipur', authority: null, language: 'en', trust_tier: 'official', excerpt: 'Alipur excerpt' }],
        { method: 'hybrid_v2', confidence: { level: 'high' } },
      ),
      baseline: () => [],
      liveSearch: null,
      generate: async ({ authority }) => ({
        answer: authority ? `Answer for ${authority} [S1].` : 'Alipur community info [S1].',
        model: 'gemini-4-hydrogen',
      }),
      recordTelemetry: () => {},
    })

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, idx) => {
        let payload
        const msg = idx % 2 === 0 ? 'Tell me about Alipur village' : 'What does Sayed Shirazi say about prayer?'
        return handler({ body: { message: msg, language: idx % 2 === 0 ? 'en' : 'ur' } }, { json: (v) => { payload = v } }).then(() => payload)
      }),
    )
    assert.equal(results.length, 10)
    results.forEach((r, idx) => {
      if (idx % 2 === 0) {
        assert.equal(r.authority, null)
        assert.equal(r.transparency.selected_language, 'en')
      } else {
        assert.equal(r.authority, 'shirazi')
        assert.equal(r.transparency.selected_language, 'ur')
      }
    })

    // Empty & overlong validation
    await assert.rejects(() => handler({ body: { message: '   ' } }, { json: () => {} }), { status: 400, code: 'EMPTY_MESSAGE' })
    await assert.rejects(() => handler({ body: { message: 'a'.repeat(2501) } }, { json: () => {} }), { status: 413, code: 'MESSAGE_TOO_LONG' })

    // Insights report weak language & frequent gap aggregation sanity
    const insights = buildCommunityInsightsReport({
      coverage: { sections: { local_alipur: [{ key: 'local_events', label: 'Local Events', approved_chunks: 0, approved_documents: 0 }] }, insufficient_categories: [] },
      analytics: {
        totals: { citation_failures: 1 },
        by_language: { kn: 2 },
        low_confidence_queue: [{ question: 'Alipur bus timetable', language: 'kn', category: 'alipur', authority: null, insufficient_reason: 'no_approved_sources' }],
      },
      feedback: {
        retention_days: 90,
        feedback_status: { mode: 'temporary_server_memory', memory_only_items: 1, firestore_synced_items: 0, unsynced_items: 1, overflow_discarded_unsynced: 0, anonymous_firestore_writes_blocked: true, note: 'test' },
        items: [{ id: 'fb_x', rating: 'not_helpful', reason: 'wrong_language', language: 'kn', category: 'alipur', authority: null, status: 'open', question_summary: 'Alipur bus timetable', source_refs: [], created_at: new Date().toISOString() }],
      },
    })
    assert.equal(insights.knowledge_gaps.weak_languages[0].language, 'kn')
    assert.equal(insights.knowledge_gaps.frequent_unanswered_questions[0].question, 'Alipur bus timetable')
    assert.ok(insights.knowledge_gaps.recommended_actions.length >= 2)
    assert.ok(insights.knowledge_gaps.recommended_actions.every((a) => a.auto_applied === false))
  } finally {
    globalThis.fetch = prevFetch
    for (const n of keyNames) {
      if (savedKeys[n] === undefined) delete process.env[n]
      else process.env[n] = savedKeys[n]
    }
    clearGeminiKeyCooldowns()
    resetGeminiMetrics()
  }
})
