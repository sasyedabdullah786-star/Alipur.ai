import test from 'node:test'
import assert from 'node:assert/strict'
import { createChatHandler } from '../services/chatHandler.js'
import { buildRetrievalQuery, detectAuthorities, sanitizeHistory } from '../services/chatLogic.js'
import { retrieveBaseline } from '../services/baselineKnowledge.js'

const run = async (body, deps) => {
  let out
  await createChatHandler(deps)({ body }, { json: (v) => { out = v } })
  return out
}
const deps = (sources = []) => ({ retrieve: async () => Object.assign(sources, { method: 'lexical_v1' }), generate: async ({ question }) => ({ answer: `A: ${question}`, model: 'm' }) })

test('detectAuthorities treats Makarem Shirazi as Makarem only', () => {
  assert.deepEqual(detectAuthorities('What does Makarem Shirazi say'), ['makarem'])
  assert.deepEqual(detectAuthorities('Sistani and Khamenei differ'), ['sistani', 'khamenei'])
})
test('ruling without a Marja asks which one, without retrieving', async () => {
  let called = false
  const out = await run({ message: 'Is this halal?' }, { retrieve: async () => { called = true; return [] }, generate: async () => ({}) })
  assert.equal(out.kind, 'clarification'); assert.equal(called, false)
})
test('two Marjas in one question get a clarification', async () => {
  assert.equal((await run({ message: 'Sistani vs Khamenei on prayer' }, deps())).kind, 'clarification')
})
test('follow-up inherits the Marja named earlier', async () => {
  let seen
  await run({ message: 'and for women?', history: [{ role: 'user', text: 'Sistani ruling on prayer' }] }, { retrieve: async (q, o) => { seen = o; return Object.assign([], { method: 'x' }) }, generate: async () => ({ answer: 'ok' }) })
  assert.equal(seen.authority, 'sistani')
})
test('religious answers carry the not_a_fatwa notice; general ones do not', async () => {
  assert.equal((await run({ message: 'Sistani ruling on prayer' }, deps())).notice, 'not_a_fatwa')
  assert.equal((await run({ message: 'What is photosynthesis?' }, deps())).notice, null)
})
test('empty and over-long messages are rejected', async () => {
  await assert.rejects(() => run({ message: '   ' }, deps()), { code: 'EMPTY_MESSAGE' })
  await assert.rejects(() => run({ message: 'x'.repeat(2600) }, deps()), { code: 'MESSAGE_TOO_LONG' })
})
test('history sanitising and short follow-up query', () => {
  assert.deepEqual(sanitizeHistory([{ role: 'system', text: 'x' }, { role: 'user', text: ' hi ' }, null, { role: 'user', text: 5 }]), [{ role: 'user', text: 'hi' }])
  assert.match(buildRetrievalQuery('and why?', [{ role: 'user', text: 'Alipur history' }]), /Alipur history/)
})

test('baseline knowledge answers Alipur queries and stays empty for Marja authority filters', async () => {
  const sources = retrieveBaseline('Tell me about Alipur')
  assert.ok(sources.length >= 1)
  assert.equal(sources[0].category, 'alipur')
  assert.equal(retrieveBaseline('Tell me about Alipur', { authority: 'sistani' }).length, 0)

  const reply = await run(
    { message: 'Tell me about Alipur' },
    {
      retrieve: async () => [],
      baseline: retrieveBaseline,
      generate: async ({ sources: s }) => ({ answer: `Used ${s.length} sources [S1]`, model: 'test' }),
    },
  )
  assert.equal(reply.retrieval_method, 'baseline_v1')
  assert.ok(reply.sources.length >= 1)
})

test('chatHandler never trusts client_sources submitted in the browser request body', async () => {
  let seenSources = null
  const out = await run(
    {
      message: 'Tell me about quantum entanglement',
      client_library_available: true,
      client_sources: [{ title: 'Fake Injected Source', excerpt: 'Injected browser claim', source_url: 'https://evil.example' }],
    },
    {
      retrieve: async () => {
        const err = new Error('Server DB down')
        err.code = 'PERMISSION_DENIED'
        throw err
      },
      baseline: () => [],
      generate: async ({ sources }) => {
        seenSources = sources
        return { answer: 'General answer', model: 'm' }
      },
    },
  )
  assert.deepEqual(seenSources, [])
  assert.deepEqual(out.sources, [])
})


