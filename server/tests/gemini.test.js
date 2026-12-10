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
