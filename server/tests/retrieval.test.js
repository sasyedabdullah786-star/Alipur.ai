import test from 'node:test'
import assert from 'node:assert/strict'
import { rankChunks, tokenize } from '../services/retrieval.js'

const c = (id, content, extra = {}) => ({ id, title: id, content, review_status: 'approved', category: 'alipur', source_hash: id, ...extra })

test('pending/rejected never rank', () => {
  const r = rankChunks({ query: 'alipur school', chunks: [c('a', 'alipur school', { review_status: 'pending' }), c('b', 'alipur school timings')] })
  assert.deepEqual(r.results.map((x) => x.chunk.id), ['b'])
})
test('authority-tagged chunks are excluded unless that authority is requested', () => {
  const chunks = [c('m', 'prayer travel ruling', { category: 'marja', authority: 'sistani' })]
  assert.equal(rankChunks({ query: 'prayer travel', chunks }).results.length, 0)
  assert.equal(rankChunks({ query: 'prayer travel', chunks, authority: 'khamenei' }).results.length, 0)
  assert.equal(rankChunks({ query: 'prayer travel', chunks, authority: 'sistani' }).results.length, 1)
})
test('semantic vectors fuse with lexical', () => {
  const chunks = [c('x', 'unrelated words', { embedding: [1, 0] }), c('y', 'other text', { embedding: [0, 1] })]
  const r = rankChunks({ query: 'zzz', queryEmbedding: [1, 0], chunks, semanticMin: 0.5 })
  assert.equal(r.results[0].chunk.id, 'x')
})
test('Kannada text tokenises without dropping combining marks', () => {
  const t = tokenize('ಅಲೀಪುರ ಗ್ರಾಮ')
  assert.equal(t.length, 2); assert.ok(t[0].length >= 5)
})
