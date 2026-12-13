import test from 'node:test'
import assert from 'node:assert/strict'
import { extractOutput, generateGroundedAnswer } from '../services/gemini.js'

test('extractOutput reads the convenience output_text field', () => {
  assert.equal(extractOutput({ output_text: '  Hello Alipur  ' }), 'Hello Alipur')
})

test('extractOutput joins text blocks from model_output steps only', () => {
  const payload = {
    steps: [
      { type: 'thought', content: [{ type: 'text', text: 'do not show' }] },
      { type: 'model_output', content: [{ type: 'text', text: 'First part' }, { type: 'text', text: 'Second part' }] },
    ],
  }
  assert.equal(extractOutput(payload), 'First part\nSecond part')
})

test('Gemini client refuses to run without a server-side key', async () => {
  const old = process.env.GEMINI_API_KEY
  delete process.env.GEMINI_API_KEY
  await assert.rejects(
    generateGroundedAnswer({ question: 'Hello', language: 'en', sources: [], authority: null }),
    (error) => error.code === 'GEMINI_NOT_CONFIGURED' && error.status === 503,
  )
  if (old) process.env.GEMINI_API_KEY = old
})

test('Gemini client sends a stateless request and parses its response', async () => {
  const oldKey = process.env.GEMINI_API_KEY
  const oldFetch = globalThis.fetch
  process.env.GEMINI_API_KEY = 'test-key-not-real'
  let request
  globalThis.fetch = async (url, options) => {
    request = { url, options }
    return { ok: true, json: async () => ({ model: 'test-model', output_text: 'A grounded answer [S1]' }) }
  }
  try {
    const result = await generateGroundedAnswer({ question: 'Tell me about Alipur', language: 'en', sources: [], authority: null })
    assert.equal(result.answer, 'A grounded answer [S1]')
    assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/interactions')
    assert.equal(request.options.headers['x-goog-api-key'], 'test-key-not-real')
    const body = JSON.parse(request.options.body)
    assert.equal(body.store, false)
    assert.equal(body.model, 'gemini-4-hydrogen')
    assert.ok(body.system_instruction.includes('Alipur AI'))
  } finally {
    globalThis.fetch = oldFetch
    if (oldKey) process.env.GEMINI_API_KEY = oldKey
    else delete process.env.GEMINI_API_KEY
  }
})

test('Gemini client fails over to backup key when primary key hits 429', async () => {
  const { clearGeminiKeyCooldowns } = await import('../lib/geminiKeys.js')
  clearGeminiKeyCooldowns()
  const oldKey = process.env.GEMINI_API_KEY
  const oldKey2 = process.env.GEMINI_API_KEY_2
  const oldFetch = globalThis.fetch
  process.env.GEMINI_API_KEY = 'primary-key'
  process.env.GEMINI_API_KEY_2 = 'backup-key'
  const seenKeys = []
  globalThis.fetch = async (_url, options) => {
    const k = options.headers['x-goog-api-key']
    seenKeys.push(k)
    if (k === 'primary-key') return { ok: false, status: 429, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => ({ model: 'test-model', output_text: 'From backup key' }) }
  }
  try {
    const result = await generateGroundedAnswer({ question: 'Hello', language: 'en', sources: [], authority: null })
    assert.equal(result.answer, 'From backup key')
    assert.deepEqual(seenKeys, ['primary-key', 'backup-key'])
  } finally {
    clearGeminiKeyCooldowns()
    globalThis.fetch = oldFetch
    if (oldKey) process.env.GEMINI_API_KEY = oldKey
    else delete process.env.GEMINI_API_KEY
    if (oldKey2) process.env.GEMINI_API_KEY_2 = oldKey2
    else delete process.env.GEMINI_API_KEY_2
  }
})

test('Gemini client falls back to gemini-3.5-flash-lite when primary model returns 503', async () => {
  const { clearGeminiKeyCooldowns } = await import('../lib/geminiKeys.js')
  clearGeminiKeyCooldowns()
  const oldKey = process.env.GEMINI_API_KEY
  const oldModel = process.env.GEMINI_MODEL
  const oldFetch = globalThis.fetch
  process.env.GEMINI_API_KEY = 'primary-key'
  delete process.env.GEMINI_MODEL
  const seenModels = []
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body)
    seenModels.push(body.model)
    if (body.model === 'gemini-4-hydrogen') {
      return { ok: false, status: 503, json: async () => ({ error: { code: 'service_unavailable' } }) }
    }
    return { ok: true, status: 200, json: async () => ({ model: body.model, output_text: 'Answer from fallback model' }) }
  }
  try {
    const result = await generateGroundedAnswer({ question: 'Hello', language: 'en', sources: [], authority: null })
    assert.equal(result.answer, 'Answer from fallback model')
    assert.equal(result.model, 'gemini-3.5-flash-lite')
    assert.deepEqual(seenModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'])

    const second = await generateGroundedAnswer({ question: 'Follow-up', language: 'en', sources: [], authority: null })
    assert.equal(second.model, 'gemini-3.5-flash-lite')
    assert.deepEqual(seenModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite'])
  } finally {
    clearGeminiKeyCooldowns()
    globalThis.fetch = oldFetch
    if (oldKey) process.env.GEMINI_API_KEY = oldKey
    else delete process.env.GEMINI_API_KEY
    if (oldModel) process.env.GEMINI_MODEL = oldModel
    else delete process.env.GEMINI_MODEL
  }
})

test('Gemini client works with numbered free keys alone when GEMINI_API_KEY is absent', async () => {
  const { clearGeminiKeyCooldowns } = await import('../lib/geminiKeys.js')
  clearGeminiKeyCooldowns()
  const oldKey = process.env.GEMINI_API_KEY
  const oldKey1 = process.env.GEMINI_API_KEY_1
  const oldKey2 = process.env.GEMINI_API_KEY_2
  const oldFetch = globalThis.fetch
  delete process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY_1 = 'free-key-1'
  process.env.GEMINI_API_KEY_2 = 'free-key-2'
  const seen = []
  globalThis.fetch = async (_url, options) => {
    const k = options.headers['x-goog-api-key']
    seen.push(k)
    if (k === 'free-key-1') return { ok: false, status: 403, json: async () => ({ error: { code: 'forbidden' } }) }
    return { ok: true, status: 200, json: async () => ({ model: 'gemini-4-hydrogen', output_text: 'Works with key 2' }) }
  }
  try {
    const result = await generateGroundedAnswer({ question: 'Hi', language: 'en', sources: [], authority: null })
    assert.equal(result.answer, 'Works with key 2')
    assert.deepEqual(seen, ['free-key-1', 'free-key-2'])
  } finally {
    clearGeminiKeyCooldowns()
    globalThis.fetch = oldFetch
    if (oldKey) process.env.GEMINI_API_KEY = oldKey
    if (oldKey1) process.env.GEMINI_API_KEY_1 = oldKey1
    else delete process.env.GEMINI_API_KEY_1
    if (oldKey2) process.env.GEMINI_API_KEY_2 = oldKey2
    else delete process.env.GEMINI_API_KEY_2
  }
})


