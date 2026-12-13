import test from 'node:test'
import assert from 'node:assert/strict'
import { createChatHandler } from '../services/chatHandler.js'
import { hasRelevantApprovedCoverage } from '../services/chatLogic.js'
import { generateGroundedAnswer } from '../services/gemini.js'
import {
  callGeminiInteraction,
  extractInteractionGroundingSources,
  getGeminiMetrics,
  resetGeminiMetrics,
} from '../services/geminiManager.js'
import { clearGeminiKeyCooldowns } from '../lib/geminiKeys.js'

async function runChat(body, deps) {
  let out
  await createChatHandler({ recordTelemetry: () => {}, ...deps })({ body }, { json: (v) => { out = v } })
  return out
}

test('Google fallback: callGeminiInteraction attaches grounding sources when google_search succeeds and fails over on 429 without cooling key', async () => {
  resetGeminiMetrics()
  clearGeminiKeyCooldowns()
  const oldKey = process.env.GEMINI_API_KEY
  const oldModel = process.env.GEMINI_MODEL
  const oldFetch = globalThis.fetch
  process.env.GEMINI_API_KEY = 'AIzaTestGoogleFallbackKey000000000001'
  delete process.env.GEMINI_MODEL

  try {
    // 1. Google Search grounding succeeds and emits grounding sources
    let capturedBody = null
    globalThis.fetch = async (_url, options) => {
      capturedBody = JSON.parse(options.body)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'gemini-4-hydrogen',
          outputs: [
            {
              type: 'text',
              text: 'Ayatollah Seyyed Ali Khamenei is an Iranian Shia cleric and the Supreme Leader of Iran since 1989.',
              annotations: [
                { url: 'https://www.leader.ir/en/biography', title: 'Leader.ir Biography' },
              ],
            },
          ],
          grounding_metadata: {
            grounding_chunks: [
              { web: { uri: 'https://en.wikipedia.org/wiki/Ali_Khamenei', title: 'Ali Khamenei - Wikipedia' } },
              { web: { uri: 'http://insecure.example/ignored', title: 'Ignored HTTP URL' } },
            ],
          },
        }),
      }
    }

    const withSearch = await callGeminiInteraction({
      operation: 'chat',
      input: 'who is ayatollah Khameini',
      systemInstruction: 'Be helpful.',
      enableGoogleSearch: true,
    })
    assert.deepEqual(capturedBody.tools, [{ type: 'google_search' }])
    assert.equal(withSearch.google_search_used, true)
    assert.equal(withSearch.grounding_sources.length, 2)
    assert.equal(withSearch.grounding_sources[0].url, 'https://en.wikipedia.org/wiki/Ali_Khamenei')
    assert.equal(withSearch.grounding_sources[1].url, 'https://www.leader.ir/en/biography')
    assert.equal(withSearch.grounding_sources[0].google_search, true)

    // 2. When google_search returns 429 on free-tier keys, same key seamlessly falls back to standard inference without quota penalty
    resetGeminiMetrics()
    clearGeminiKeyCooldowns()
    const calls = []
    globalThis.fetch = async (_url, options) => {
      const parsed = JSON.parse(options.body)
      calls.push({ model: parsed.model, hasSearchTool: Array.isArray(parsed.tools) })
      if (Array.isArray(parsed.tools)) {
        return { ok: false, status: 429, json: async () => ({ error: { code: 'too_many_requests' } }) }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: parsed.model,
          output_text: 'Ayatollah Ali Khamenei is the Supreme Leader of Iran (source: leader.ir / Encyclopaedia Britannica).',
        }),
      }
    }

    const fallbackOk = await callGeminiInteraction({
      operation: 'chat',
      input: 'who is ayatollah Khameini',
      systemInstruction: 'Be helpful.',
      enableGoogleSearch: true,
    })
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[0], { model: 'gemini-4-hydrogen', hasSearchTool: true })
    assert.deepEqual(calls[1], { model: 'gemini-4-hydrogen', hasSearchTool: false })
    assert.equal(fallbackOk.google_search_used, undefined)
    assert.match(fallbackOk.answer, /Khamenei/)
    const m = getGeminiMetrics()
    assert.equal(m.requests_ok, 1)
    assert.equal(m.quota_429_count, 0)

    // 3. Direct helper test for empty/invalid URLs
    assert.deepEqual(extractInteractionGroundingSources({}), [])
  } finally {
    clearGeminiKeyCooldowns()
    resetGeminiMetrics()
    globalThis.fetch = oldFetch
    if (oldKey) process.env.GEMINI_API_KEY = oldKey
    else delete process.env.GEMINI_API_KEY
    if (oldModel) process.env.GEMINI_MODEL = oldModel
    else delete process.env.GEMINI_MODEL
  }
})

test('Google fallback: generateGroundedAnswer enables Google fallback prompt when sources array is empty', async () => {
  const oldKey = process.env.GEMINI_API_KEY
  const oldFetch = globalThis.fetch
  process.env.GEMINI_API_KEY = 'AIzaTestPromptKey000000000000000002'
  let seenBody = null

  globalThis.fetch = async (_url, options) => {
    seenBody = JSON.parse(options.body)
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: 'gemini-4-hydrogen',
        output_text: 'Ayatollah Ali Khamenei is an Iranian Shia cleric and political leader (reference: leader.ir).',
      }),
    }
  }

  try {
    const out = await generateGroundedAnswer({
      question: 'who is ayatollah Khameini',
      language: 'en',
      sources: [],
      authority: 'khamenei',
      ruling: false,
      enableGoogleSearch: true,
    })
    assert.deepEqual(seenBody.tools, [{ type: 'google_search' }])
    assert.match(seenBody.system_instruction, /helpful general AI model/i)
    assert.match(seenBody.input, /No approved ABD"I sources matched/i)
    assert.match(out.answer, /leader\.ir/)
  } finally {
    globalThis.fetch = oldFetch
    if (oldKey) process.env.GEMINI_API_KEY = oldKey
    else delete process.env.GEMINI_API_KEY
  }
})

test('Google vs ABD"I attribution & unrelated low-confidence noise filtering', async () => {
  // 1. Source-based query -> Powered by ABD"I
  const sourceBacked = await runChat(
    { message: 'Tell me about Alipur village', language: 'en' },
    {
      retrieve: async () => Object.assign(
        [{
          id: 'alipur_1',
          title: 'Alipur Village Portal',
          excerpt: 'Alipur is a village in Gauribidanur taluk, Chikkaballapur district, Karnataka.',
          category: 'alipur',
          trust_tier: 'official',
          source_url: 'https://alipur.info/',
          source_name: 'Alipur Portal',
        }],
        { method: 'hybrid_v2', confidence: { level: 'high', term_coverage: 1 } },
      ),
      baseline: () => [],
      liveSearch: null,
      generate: async () => ({ answer: 'Alipur is a historic village in Chikkaballapur district, Karnataka [S1].', model: 'gemini-4-hydrogen' }),
    },
  )
  assert.equal(sourceBacked.powered_by, 'ABD"I')
  assert.equal(sourceBacked.transparency.powered_by, 'ABD"I')
  assert.ok(sourceBacked.answer.endsWith('Powered by ABD"I'))
  assert.equal(sourceBacked.sources.length, 1)

  // 2. Query with no approved sources + Search Grounding URLs -> Powered by Google
  const googleGrounded = await runChat(
    { message: 'who is ayatollah Khameini', language: 'en' },
    {
      retrieve: async () => Object.assign([], { method: 'hybrid_v2', confidence: { level: 'none' } }),
      baseline: () => [],
      liveSearch: null,
      generate: async ({ sources, enableGoogleSearch }) => {
        assert.equal(sources.length, 0)
        assert.equal(enableGoogleSearch, true)
        return {
          answer: 'Ayatollah Seyyed Ali Khamenei has served as Supreme Leader of Iran since 1989 (Source: leader.ir / Britannica).',
          model: 'gemini-4-hydrogen',
          google_search_used: true,
          grounding_sources: [
            { title: 'Ali Khamenei - Britannica', url: 'https://www.britannica.com/biography/Ali-Khamenei', publisher: 'britannica.com', google_search: true },
          ],
        }
      },
    },
  )
  assert.equal(googleGrounded.powered_by, 'Google')
  assert.equal(googleGrounded.transparency.powered_by, 'Google')
  assert.equal(googleGrounded.transparency.google_search_grounded, true)
  assert.equal(googleGrounded.transparency.evidence_level, 'general_knowledge')
  assert.equal(googleGrounded.retrieval_method, 'google_search_grounding')
  assert.equal(googleGrounded.sources.length, 1)
  assert.equal(googleGrounded.sources[0].google_search, true)
  assert.equal(googleGrounded.sources[0].trust_tier, 'google_search')
  assert.ok(googleGrounded.answer.endsWith('Powered by Google'))

  // 3. Query with no approved sources & free-tier Gemini general fallback (no Search Grounding quota) -> Powered by Google
  const googleGeneral = await runChat(
    { message: 'who is ayatollah Khameini', language: 'en' },
    {
      retrieve: async () => Object.assign([], { method: 'hybrid_v2', confidence: { level: 'none' } }),
      baseline: () => [],
      liveSearch: null,
      generate: async () => ({
        answer: 'Ayatollah Seyyed Ali Khamenei is an Iranian Twelver Shia marja and the Supreme Leader of Iran (Reference: Official Office of the Supreme Leader, leader.ir).',
        model: 'gemini-3.5-flash-lite',
      }),
    },
  )
  assert.equal(googleGeneral.powered_by, 'Google')
  assert.equal(googleGeneral.retrieval_method, 'gemini_general_fallback')
  assert.equal(googleGeneral.transparency.evidence_level, 'general_knowledge')
  assert.equal(googleGeneral.sources.length, 0)
  assert.ok(googleGeneral.answer.endsWith('Powered by Google'))

  // 4. Unrelated low-confidence noise ("Alipur Karnataka" returned for "Imam Khomeini") is dropped -> Powered by Google
  const noisyChunks = [
    {
      id: 'noise_1',
      title: 'Alipur Village History',
      excerpt: 'Alipur Karnataka village schools and demographics.',
      category: 'alipur',
      trust_tier: 'official',
    },
  ]
  assert.equal(
    hasRelevantApprovedCoverage(noisyChunks, 'Imam Khomeini', { is_entity_only: true, entity: 'Imam Khomeini' }, { level: 'low', term_coverage: 0 }),
    false,
  )
  assert.equal(
    hasRelevantApprovedCoverage(
      [{ id: 'match_1', title: 'Imam Khomeini Biography', excerpt: 'Imam Ruhollah Khomeini led the 1979 Iranian Revolution.' }],
      'Imam Khomeini',
      { is_entity_only: true, entity: 'Imam Khomeini' },
      { level: 'low', term_coverage: 0 },
    ),
    true,
  )

  let receivedSourcesCount = -1
  const noiseFiltered = await runChat(
    { message: 'Imam Khomeini', language: 'en' },
    {
      retrieve: async () => Object.assign([...noisyChunks], { method: 'semantic_fallback', confidence: { level: 'low', term_coverage: 0 } }),
      baseline: () => [],
      liveSearch: null,
      generate: async ({ sources }) => {
        receivedSourcesCount = sources.length
        return {
          answer: 'Imam Ruhollah Khomeini (1902–1989) was an Iranian Shia marja and founder of the Islamic Republic of Iran (Source: Encyclopaedia Britannica).',
          model: 'gemini-4-hydrogen',
        }
      },
    },
  )
  assert.equal(receivedSourcesCount, 0)
  assert.equal(noiseFiltered.powered_by, 'Google')
  assert.ok(noiseFiltered.answer.endsWith('Powered by Google'))

  // 5. Local/ruling queries still return 503 KNOWLEDGE_NOT_CONFIGURED when Firestore is unavailable and no baseline exists
  await assert.rejects(
    () => runChat(
      { message: 'What is Sistani ruling on fasting?', language: 'en' },
      {
        retrieve: async () => { throw Object.assign(new Error('db down'), { code: 'FIRESTORE_NOT_CONFIGURED' }) },
        baseline: () => [],
        liveSearch: null,
        generate: async () => ({ answer: 'Should not run' }),
      },
    ),
    { status: 503, code: 'KNOWLEDGE_NOT_CONFIGURED' },
  )
})
