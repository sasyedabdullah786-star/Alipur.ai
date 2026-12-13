import test from 'node:test'
import assert from 'node:assert/strict'
import { restLoadApproved, restStillApproved } from '../services/firestoreRest.js'

test('restLoadApproved decodes Firestore REST responses and filters strictly to approved chunks', async () => {
  const rows = [
    {
      document: {
        name: 'projects/p/databases/d/documents/alipur_knowledge_chunks/abc123',
        fields: {
          title: { stringValue: 'Approved Source' },
          content: { stringValue: 'Verified local text' },
          review_status: { stringValue: 'approved' },
          category: { stringValue: 'alipur' },
          chunk_index: { integerValue: '0' },
          embedding: { arrayValue: { values: [{ doubleValue: 0.5 }, { doubleValue: 0.5 }] } },
        },
      },
    },
    {
      document: {
        name: 'projects/p/databases/d/documents/alipur_knowledge_chunks/def456',
        fields: {
          title: { stringValue: 'Pending Leak' },
          content: { stringValue: 'Unreviewed' },
          review_status: { stringValue: 'pending' },
        },
      },
    },
  ]

  const items = await restLoadApproved({
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      assert.equal(body.structuredQuery.where.fieldFilter.field.fieldPath, 'review_status')
      assert.equal(body.structuredQuery.where.fieldFilter.value.stringValue, 'approved')
      return { ok: true, json: async () => rows }
    },
  })
  assert.equal(items.length, 1)
  assert.equal(items[0].id, 'abc123')
  assert.deepEqual(items[0].embedding, [0.5, 0.5])
})

test('restStillApproved re-verifies selected IDs via REST GET', async () => {
  const keep = await restStillApproved(['doc-ok', 'doc-pending'], {
    fetchImpl: async (url) => {
      if (url.includes('/doc-ok')) {
        return {
          ok: true,
          json: async () => ({
            name: 'projects/p/databases/d/documents/alipur_knowledge_chunks/doc-ok',
            fields: { review_status: { stringValue: 'approved' } },
          }),
        }
      }
      return { ok: false, status: 403 }
    },
  })
  assert.deepEqual([...keep], ['doc-ok'])
})
