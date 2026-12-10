import test from 'node:test'
import assert from 'node:assert/strict'
import { __setForTests } from '../services/firebaseAdmin.js'
import { createFakeDb, FakeFieldValue } from './helpers/fakeFirestore.js'
import { ingestPayload, invalidateKnowledgeCache, listByStatus, retrieveApproved, updateReviewStatus } from '../services/knowledgeStore.js'

const payload = (title, content, url) => ({ success: true, results: [{ title, content, url, source: 'alipur.info' }] })
const longText = (s) => `${s} `.repeat(30)

function setup() {
  delete process.env.GEMINI_API_KEY
  const db = createFakeDb()
  __setForTests({ db, FieldValue: FakeFieldValue, auth: null })
  invalidateKnowledgeCache()
  return db
}

test('ingest → pending is not retrievable → approve → retrievable → reject → gone', async () => {
  setup()
  const res = await ingestPayload(payload('Alipur bus timings', longText('Alipur bus leaves the village square at dawn'), 'https://example.org/bus'), { category: 'alipur' })
  assert.ok(res.chunks_written >= 1)
  const pending = await listByStatus('pending')
  assert.ok(pending.length >= 1)

  assert.equal((await retrieveApproved('Alipur bus village')).length, 0, 'pending content must not be searchable')

  const id = pending[0].id
  await assert.rejects(() => updateReviewStatus(id, 'approved', 'admin1'), /rights basis/i)
  await updateReviewStatus(id, 'approved', 'admin1', 'ok', 'user_owned_content')
  invalidateKnowledgeCache()
  const found = await retrieveApproved('Alipur bus village')
  assert.ok(found.length >= 1)
  assert.equal(found[0].review_status, 'approved')

  await updateReviewStatus(id, 'rejected', 'admin1', 'wrong')
  invalidateKnowledgeCache()
  assert.equal((await retrieveApproved('Alipur bus village')).length, 0)
})

test('re-import never flips an approved chunk back to pending', async () => {
  setup()
  const p = payload('Village school', longText('The village school opens at nine'), 'https://example.org/school')
  await ingestPayload(p, { category: 'alipur' })
  const [item] = await listByStatus('pending')
  await updateReviewStatus(item.id, 'approved', 'a', '', 'public_domain')
  const again = await ingestPayload(p, { category: 'alipur' })
  assert.equal(again.chunks_written, 0)
  assert.equal((await listByStatus('approved')).length, 1)
  assert.equal((await listByStatus('pending')).length, 0)
})

test('stale cache cannot leak a chunk that was un-approved elsewhere', async () => {
  const db = setup()
  await ingestPayload(payload('Mosque', longText('The village mosque hosts majlis'), 'https://example.org/m'), { category: 'alipur' })
  const [item] = await listByStatus('pending')
  await updateReviewStatus(item.id, 'approved', 'a', '', 'public_domain')
  invalidateKnowledgeCache()
  assert.equal((await retrieveApproved('village mosque majlis')).length, 1) // cache now warm
  db._store.get('alipur_knowledge_chunks').get(item.id).review_status = 'rejected' // changed by another instance
  assert.equal((await retrieveApproved('village mosque majlis')).length, 0)
})

test('Marja content is only returned for that exact authority', async () => {
  setup()
  await ingestPayload(payload('Prayer ruling', longText('Ruling about prayer travel distance'), 'https://example.org/r'), { category: 'marja', authority: 'sistani' })
  const [item] = await listByStatus('pending')
  await updateReviewStatus(item.id, 'approved', 'a', '', 'license_allows_rag')
  invalidateKnowledgeCache()
  assert.equal((await retrieveApproved('prayer travel ruling', { authority: 'khamenei' })).length, 0)
  assert.equal((await retrieveApproved('prayer travel ruling')).length, 0)
  assert.equal((await retrieveApproved('prayer travel ruling', { authority: 'sistani' })).length, 1)
})
