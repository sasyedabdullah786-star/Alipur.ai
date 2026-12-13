import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const configPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firebase-applet-config.json')

const restMetrics = {
  run_queries: 0,
  doc_gets: 0,
  estimated_docs_read: 0,
  errors: 0,
}

export function getRestFirestoreStats() {
  return { ...restMetrics }
}

function readAppletConfig() {
  if (!existsSync(configPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'))
    if (!parsed?.projectId || parsed.projectId === 'remixed-project-id') return null
    return parsed
  } catch {
    return null
  }
}

export function resolveRestFirestoreTarget() {
  const cfg = readAppletConfig()
  const projectId = process.env.FIREBASE_PROJECT_ID || cfg?.projectId || null
  const databaseId = process.env.FIRESTORE_DATABASE_ID || cfg?.firestoreDatabaseId || '(default)'
  const apiKey = process.env.FIREBASE_WEB_API_KEY || cfg?.apiKey || null
  if (!projectId || !apiKey) return null
  return { projectId, databaseId, apiKey }
}

export const isRestFirestoreAvailable = () => Boolean(resolveRestFirestoreTarget())

function decodeValue(val) {
  if (!val || typeof val !== 'object') return null
  if ('nullValue' in val) return null
  if ('stringValue' in val) return val.stringValue
  if ('booleanValue' in val) return val.booleanValue
  if ('integerValue' in val) return Number(val.integerValue)
  if ('doubleValue' in val) return Number(val.doubleValue)
  if ('timestampValue' in val) return val.timestampValue
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(decodeValue)
  if ('mapValue' in val) {
    const out = {}
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) out[k] = decodeValue(v)
    return out
  }
  return null
}

function decodeDocument(doc) {
  if (!doc?.name || !doc?.fields) return null
  const id = doc.name.split('/').pop()
  const data = {}
  for (const [k, v] of Object.entries(doc.fields)) data[k] = decodeValue(v)
  return { id, ...data }
}

/**
 * Queries ONLY `review_status == 'approved'` chunks via Google Cloud Firestore REST API.
 * Firestore Security Rules (`firestore.rules`) are strictly enforced server-side on this request
 * without exposing or requiring administrative IAM credentials.
 */
export async function restLoadApproved({
  collection = 'alipur_knowledge_chunks',
  limit = 1000,
  selectFields = null,
  fetchImpl = globalThis.fetch,
} = {}) {
  const target = resolveRestFirestoreTarget()
  if (!target) return null
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}/databases/${encodeURIComponent(target.databaseId)}/documents:runQuery?key=${encodeURIComponent(target.apiKey)}`

  const structuredQuery = {
    from: [{ collectionId: collection }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'review_status' },
        op: 'EQUAL',
        value: { stringValue: 'approved' },
      },
    },
    limit,
  }
  if (Array.isArray(selectFields) && selectFields.length > 0) {
    structuredQuery.select = {
      fields: selectFields.map((fieldPath) => ({ fieldPath })),
    }
  }

  restMetrics.run_queries += 1
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
  })
  if (!response.ok) {
    restMetrics.errors += 1
    const err = new Error(`Firestore REST query failed (${response.status}).`)
    err.status = response.status
    err.code = response.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_REST_ERROR'
    throw err
  }
  const rows = await response.json()
  if (!Array.isArray(rows)) return []
  const docs = rows
    .map((row) => decodeDocument(row?.document))
    .filter((chunk) => chunk && chunk.review_status === 'approved')
  restMetrics.estimated_docs_read += Math.max(1, docs.length)
  return docs
}

export async function restStillApproved(ids, { collection = 'alipur_knowledge_chunks', fetchImpl = globalThis.fetch } = {}) {
  if (!Array.isArray(ids) || !ids.length) return new Set()
  const target = resolveRestFirestoreTarget()
  if (!target) return new Set()
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}/databases/${encodeURIComponent(target.databaseId)}/documents/${encodeURIComponent(collection)}`
  const capped = ids.slice(0, 10)
  const checks = await Promise.all(capped.map(async (id) => {
    restMetrics.doc_gets += 1
    restMetrics.estimated_docs_read += 1
    const response = await fetchImpl(`${base}/${encodeURIComponent(id)}?key=${encodeURIComponent(target.apiKey)}`)
    if (!response.ok) return null
    const doc = decodeDocument(await response.json())
    return doc && doc.review_status === 'approved' ? doc.id : null
  }))
  return new Set(checks.filter(Boolean))
}

/**
 * Loads ONLY enabled + verified sources from `alipur_sources` via Firestore REST API.
 * Uses a single-field filter (`verification_status == 'verified'`) so no composite index is needed,
 * matching the public read rule in `firestore.rules`.
 */
export async function restLoadVerifiedSources({ collection = 'alipur_sources', limit = 200, fetchImpl = globalThis.fetch } = {}) {
  const target = resolveRestFirestoreTarget()
  if (!target) return []
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}/databases/${encodeURIComponent(target.databaseId)}/documents:runQuery?key=${encodeURIComponent(target.apiKey)}`

  restMetrics.run_queries += 1
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'verification_status' },
            op: 'EQUAL',
            value: { stringValue: 'verified' },
          },
        },
        limit,
      },
    }),
  })
  if (!response.ok) {
    restMetrics.errors += 1
    const err = new Error(`Firestore REST verified sources query failed (${response.status}).`)
    err.status = response.status
    err.code = response.status === 403 ? 'PERMISSION_DENIED' : 'FIRESTORE_REST_ERROR'
    throw err
  }
  const rows = await response.json()
  if (!Array.isArray(rows)) return []
  const docs = rows
    .map((row) => decodeDocument(row?.document))
    .filter((src) => src && src.verification_status === 'verified' && src.enabled === true)
    .map((src) => ({ source_id: src.source_id || src.id, ...src }))
  restMetrics.estimated_docs_read += Math.max(1, docs.length)
  return docs
}
