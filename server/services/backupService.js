import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError } from '../lib/errors.js'
import { AUTHORITIES, RIGHTS_BASES, REVIEW_STATUSES, SAFE_ID, DOC_ID, httpsUrl, oneOf, str } from '../lib/validate.js'
import { getKnowledgeDb, fieldValue } from './firebaseAdmin.js'
import { COLLECTION, invalidateKnowledgeCache, loadLibrarySnapshot } from './knowledgeStore.js'
import { SOURCES_COLLECTION, DOCUMENTS_COLLECTION } from './sourceRegistry.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(here, '../..')

export const BACKUP_FORMAT = 'alipur-ai-backup-v1'
export const MAX_BACKUP_RECORDS_PER_COLLECTION = 2000

const SOURCE_EXPORT_KEYS = [
  'source_id', 'title', 'base_url', 'domain', 'category', 'subcategory',
  'source_type', 'authority', 'trust_tier', 'verification_status', 'crawl_policy',
  'enabled', 'rights_basis', 'rights_restriction', 'verification_checklist',
  'verified_at', 'reverify_after', 'last_error_at', 'last_error_code', 'last_error_message',
  'last_crawled_at', 'archived_at', 'created_at', 'updated_at',
]

const DOCUMENT_EXPORT_KEYS = [
  'document_id', 'source_id', 'original_url', 'canonical_url', 'title',
  'author', 'organization', 'language', 'original_language', 'publication_date',
  'category', 'authority', 'rights_basis', 'content_hash', 'extraction_status',
  'review_status', 'document_metadata', 'quality_status', 'quality_issues',
  'quality_reviewed_at', 'translations', 'archived_at', 'created_at', 'updated_at',
]

const CHUNK_EXPORT_KEYS = [
  'id', 'document_id', 'source_id', 'source_type', 'section_heading', 'page_number',
  'title', 'content', 'source_url', 'source_name', 'author', 'published_at',
  'language', 'original_language', 'translations', 'category', 'authority',
  'source_hash', 'chunk_index', 'chunk_count', 'upstream_verification',
  'review_status', 'rights_status', 'rights_basis', 'quality_status',
  'quality_issues', 'quality_reviewed_at', 'review_note', 'archived_at', 'ingested_at',
]

const FORBIDDEN_RESTORE_KEYS = new Set([
  'firestore_rules', 'security_rules', 'rules', 'admins', 'admin_emails',
  'alipur_audit_log', 'api_key', 'apiKey', 'gemini_api_key', 'secret',
  'secrets', 'password', 'token', 'access_token', 'refresh_token', 'credentials',
])

const SECRET_STRING_PATTERNS = [
  /\bAIza[0-9A-Za-z\-_]{16,}\b/,
  /\bBearer\s+[A-Za-z0-9\-._~+/=]{12,}/i,
  /-----BEGIN\s+[A-Z ]*PRIVATE\s+KEY-----/i,
]

function sha256File(filePath) {
  try {
    if (!existsSync(filePath)) return null
    return createHash('sha256').update(readFileSync(filePath, 'utf8')).digest('hex')
  } catch {
    return null
  }
}

function scrubSensitiveValue(val) {
  if (typeof val === 'string') {
    let out = val
    for (const pattern of SECRET_STRING_PATTERNS) {
      if (pattern.test(out)) out = out.replace(pattern, '[REDACTED_SECRET]')
    }
    out = out.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]')
    return out
  }
  if (Array.isArray(val)) return val.map(scrubSensitiveValue)
  if (val && typeof val === 'object') {
    const clean = {}
    for (const [k, v] of Object.entries(val)) {
      const low = k.toLowerCase()
      if (
        low.includes('secret') ||
        low.includes('token') ||
        low.includes('password') ||
        low.includes('credential') ||
        low.includes('apikey') ||
        low === 'email' ||
        low === 'uid' ||
        low === 'actor' ||
        low === 'actor_uid' ||
        low === 'verified_by' ||
        low === 'reviewed_by' ||
        low === 'rights_reviewed_by' ||
        low === 'quality_reviewed_by' ||
        low === 'added_by'
      ) {
        continue
      }
      clean[k] = scrubSensitiveValue(v)
    }
    return clean
  }
  return val
}

function pickAllowlisted(record, allowedKeys) {
  const out = {}
  for (const key of allowedKeys) {
    if (record[key] !== undefined) out[key] = scrubSensitiveValue(record[key])
  }
  return out
}

export function getRulesIntegritySnapshot() {
  const currentPath = path.join(ROOT_DIR, 'firestore.rules')
  const baselinePath = path.join(ROOT_DIR, 'server/config/firestoreRulesBaseline.txt')
  return {
    current_rules_present: existsSync(currentPath),
    current_rules_sha256: sha256File(currentPath),
    baseline_backup_present: existsSync(baselinePath),
    baseline_rules_sha256: sha256File(baselinePath),
    executable_rules_included_in_backups: false,
  }
}

/**
 * Produces a schema-versioned, secret-free, PII-redacted backup bundle of the knowledge library.
 * Never exports API keys, tokens, admin credentials, user emails/UIDs, or executable security rules.
 */
export function buildBackupBundle({
  sources = [],
  documents = [],
  chunks = [],
  jobs = [],
  includeEmbeddings = false,
} = {}) {
  const safeSources = (sources || [])
    .slice(0, MAX_BACKUP_RECORDS_PER_COLLECTION)
    .map((s) => pickAllowlisted(s, SOURCE_EXPORT_KEYS))

  const safeDocuments = (documents || [])
    .slice(0, MAX_BACKUP_RECORDS_PER_COLLECTION)
    .map((d) => pickAllowlisted(d, DOCUMENT_EXPORT_KEYS))

  const chunkKeys = includeEmbeddings
    ? [...CHUNK_EXPORT_KEYS, 'embedding', 'embedding_model', 'embedding_dims']
    : CHUNK_EXPORT_KEYS

  const safeChunks = (chunks || [])
    .slice(0, MAX_BACKUP_RECORDS_PER_COLLECTION)
    .map((c) => pickAllowlisted(c, chunkKeys))

  const rulesInfo = getRulesIntegritySnapshot()

  return {
    format: BACKUP_FORMAT,
    exported_at: new Date().toISOString(),
    app_version: process.env.npm_package_version || '0.11.0',
    pii_and_secrets_redacted: true,
    embeddings_included: Boolean(includeEmbeddings),
    schema_info: {
      note: 'Read-only metadata. Restore operations validate schemas strictly and never alter firestore.rules or overwrite existing approved/reviewed data.',
      rules_sha256: rulesInfo.current_rules_sha256,
      baseline_rules_sha256: rulesInfo.baseline_rules_sha256,
    },
    counts: {
      sources: safeSources.length,
      documents: safeDocuments.length,
      chunks: safeChunks.length,
      jobs_observed: Array.isArray(jobs) ? jobs.length : 0,
    },
    data: {
      sources: safeSources,
      documents: safeDocuments,
      chunks: safeChunks,
    },
  }
}

function containsForbiddenKeyOrSecret(obj, depth = 0) {
  if (depth > 8 || obj == null) return null
  if (typeof obj === 'string') {
    for (const pat of SECRET_STRING_PATTERNS) {
      if (pat.test(obj)) return 'Secret credential pattern detected in backup payload.'
    }
    return null
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const err = containsForbiddenKeyOrSecret(item, depth + 1)
      if (err) return err
    }
    return null
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (FORBIDDEN_RESTORE_KEYS.has(k) || FORBIDDEN_RESTORE_KEYS.has(k.toLowerCase())) {
        return `Disallowed field or executable security rule key "${k}" is forbidden in backup restore.`
      }
      const err = containsForbiddenKeyOrSecret(v, depth + 1)
      if (err) return err
    }
  }
  return null
}

function validateSourceForRestore(raw) {
  const sourceId = str(raw?.source_id, { max: 128 })
  if (!SAFE_ID.test(sourceId)) return { ok: false, reason: 'Invalid or missing source_id.' }
  const title = str(raw?.title, { max: 300 })
  const baseUrl = httpsUrl(raw?.base_url, { max: 1200 })
  if (!title || !baseUrl) return { ok: false, reason: 'Source missing valid title or HTTPS base_url.' }
  const category = oneOf(raw?.category, ['alipur', 'islamic_reference', 'marja', 'iranian_institution', 'academic_research', 'general'], null)
  if (!category) return { ok: false, reason: `Unsupported category "${raw?.category}".` }
  const authority = category === 'marja' ? oneOf(raw?.authority, AUTHORITIES, null) : null
  if (category === 'marja' && !authority) return { ok: false, reason: 'Marja source requires a single valid authority.' }
  const sourceType = oneOf(raw?.source_type, ['website', 'sitemap', 'rss', 'pdf', 'youtube_channel', 'youtube_video'], 'website')
  const trustTier = oneOf(raw?.trust_tier, ['candidate', 'reviewed', 'official', 'archived'], 'candidate')
  const verStatus = oneOf(raw?.verification_status, ['unverified', 'verified', 'rejected', 'archived'], 'unverified')
  const domain = str(raw?.domain, { max: 255 }) || new URL(baseUrl).hostname.replace(/^www\./, '')
  const now = new Date().toISOString()

  return {
    ok: true,
    record: {
      source_id: sourceId,
      title,
      base_url: baseUrl,
      domain,
      category,
      subcategory: str(raw?.subcategory, { max: 120 }) || null,
      source_type: sourceType,
      authority,
      trust_tier: trustTier,
      verification_status: verStatus,
      crawl_policy: raw?.crawl_policy && typeof raw.crawl_policy === 'object' ? raw.crawl_policy : { max_pages: 5, max_depth: 1, respect_robots: true, rate_limit_ms: 1200 },
      enabled: Boolean(raw?.enabled),
      rights_basis: oneOf(raw?.rights_basis, RIGHTS_BASES, null),
      rights_restriction: oneOf(raw?.rights_restriction, ['none', 'conditional', 'restricted'], 'none'),
      created_at: str(raw?.created_at, { max: 64 }) || now,
      updated_at: str(raw?.updated_at, { max: 64 }) || now,
    },
  }
}

function validateDocumentForRestore(raw) {
  const docId = str(raw?.document_id, { max: 128 })
  const sourceId = str(raw?.source_id, { max: 128 })
  if (!SAFE_ID.test(docId) || !SAFE_ID.test(sourceId)) return { ok: false, reason: 'Invalid document_id or source_id.' }
  const originalUrl = httpsUrl(raw?.original_url, { max: 1200 })
  const title = str(raw?.title, { max: 500 })
  const contentHash = str(raw?.content_hash, { max: 128 })
  if (!originalUrl || !title || !contentHash) return { ok: false, reason: 'Document missing HTTPS original_url, title, or content_hash.' }
  const category = oneOf(raw?.category, ['alipur', 'islamic_reference', 'marja', 'iranian_institution', 'academic_research', 'general'], 'general')
  const authority = category === 'marja' ? oneOf(raw?.authority, AUTHORITIES, null) : null
  if (category === 'marja' && !authority) return { ok: false, reason: 'Marja document missing valid authority.' }
  const extractionStatus = oneOf(raw?.extraction_status, ['extracted', 'failed', 'skipped', 'archived'], 'extracted')
  const reviewStatus = oneOf(raw?.review_status, REVIEW_STATUSES, 'pending')
  const now = new Date().toISOString()

  return {
    ok: true,
    record: {
      document_id: docId,
      source_id: sourceId,
      original_url: originalUrl,
      canonical_url: httpsUrl(raw?.canonical_url, { max: 1200 }) || originalUrl,
      title,
      author: str(raw?.author, { max: 300 }) || null,
      organization: str(raw?.organization, { max: 300 }) || null,
      language: str(raw?.language, { max: 40 }) || null,
      original_language: str(raw?.original_language, { max: 40 }) || null,
      publication_date: str(raw?.publication_date, { max: 120 }) || null,
      category,
      authority,
      rights_basis: oneOf(raw?.rights_basis, RIGHTS_BASES, null),
      content_hash: contentHash,
      extraction_status: extractionStatus,
      review_status: reviewStatus,
      ...(raw?.document_metadata && typeof raw.document_metadata === 'object' ? { document_metadata: raw.document_metadata } : {}),
      created_at: str(raw?.created_at, { max: 64 }) || now,
      updated_at: str(raw?.updated_at, { max: 64 }) || now,
    },
  }
}

function validateChunkForRestore(raw) {
  const id = str(raw?.id, { max: 128 })
  const sourceHash = str(raw?.source_hash, { max: 128 })
  if (!DOC_ID.test(id) || !sourceHash || !/^[a-f0-9]+$/i.test(sourceHash)) {
    return { ok: false, reason: 'Chunk id or hex source_hash is invalid.' }
  }
  const title = str(raw?.title, { max: 500 })
  const content = str(raw?.content, { max: 12000 })
  if (!title || !content) return { ok: false, reason: 'Chunk title or content missing.' }
  const category = oneOf(raw?.category, ['alipur', 'islamic_reference', 'marja', 'iranian_institution', 'academic_research', 'general'], 'general')
  const authority = category === 'marja' ? oneOf(raw?.authority, AUTHORITIES, null) : null
  if (category === 'marja' && !authority) return { ok: false, reason: 'Marja chunk missing single isolated authority.' }

  const chunkIndex = Number.isInteger(raw?.chunk_index) && raw.chunk_index >= 0 ? raw.chunk_index : 0
  const chunkCount = Number.isInteger(raw?.chunk_count) && raw.chunk_count >= 1 ? raw.chunk_count : 1
  const sourceUrl = httpsUrl(raw?.source_url, { max: 1200 })
  const rightsBasis = oneOf(raw?.rights_basis, RIGHTS_BASES, null)

  // Per firestore.rules (allow create on alipur_knowledge_chunks): new chunks MUST start as 'pending' review_status.
  return {
    ok: true,
    id,
    original_review_status: raw?.review_status || 'pending',
    record: {
      ...(SAFE_ID.test(str(raw?.document_id, { max: 128 })) ? { document_id: str(raw.document_id, { max: 128 }) } : {}),
      ...(SAFE_ID.test(str(raw?.source_id, { max: 128 })) ? { source_id: str(raw.source_id, { max: 128 }) } : {}),
      ...(raw?.source_type ? { source_type: str(raw.source_type, { max: 60 }) } : {}),
      ...(raw?.section_heading ? { section_heading: str(raw.section_heading, { max: 300 }) } : {}),
      ...(Number.isInteger(raw?.page_number) ? { page_number: raw.page_number } : {}),
      title,
      content,
      source_url: sourceUrl || null,
      source_name: str(raw?.source_name, { max: 300 }) || null,
      author: str(raw?.author, { max: 300 }) || null,
      published_at: str(raw?.published_at, { max: 120 }) || null,
      language: str(raw?.language, { max: 40 }) || null,
      ...(raw?.original_language ? { original_language: str(raw.original_language, { max: 40 }) } : {}),
      ...(raw?.translations && typeof raw.translations === 'object' ? { translations: raw.translations } : {}),
      category,
      authority,
      source_hash: sourceHash,
      chunk_index: chunkIndex,
      chunk_count: chunkCount,
      upstream_verification: str(raw?.upstream_verification, { max: 80 }) || 'BACKUP_RESTORED',
      review_status: 'pending',
      rights_status: rightsBasis ? 'restored_pending_reapproval' : 'unverified',
      ...(rightsBasis ? { rights_basis: rightsBasis } : {}),
      ingested_at: str(raw?.ingested_at, { max: 64 }) || new Date().toISOString(),
    },
  }
}

/**
 * Dry-run validator and preview builder for backup restoration.
 * Strictly NEVER overwrites existing records (especially approved, verified, rejected, or archived records).
 */
export function validateBackupRestoreDryRun({
  bundle,
  existingSources = [],
  existingDocuments = [],
  existingChunks = [],
} = {}) {
  if (!bundle || typeof bundle !== 'object') {
    throw new AppError('Backup JSON payload must be an object.', { status: 400, code: 'INVALID_BACKUP_FORMAT' })
  }
  if (bundle.format !== BACKUP_FORMAT) {
    throw new AppError(`Unsupported backup format. Expected "${BACKUP_FORMAT}".`, { status: 400, code: 'UNSUPPORTED_BACKUP_FORMAT' })
  }
  const secretErr = containsForbiddenKeyOrSecret(bundle)
  if (secretErr) {
    throw new AppError(secretErr, { status: 400, code: 'FORBIDDEN_BACKUP_CONTENT' })
  }
  const data = bundle.data
  if (!data || typeof data !== 'object') {
    throw new AppError('Backup bundle is missing data.{sources, documents, chunks}.', { status: 400, code: 'INVALID_BACKUP_DATA' })
  }

  const existingSourceMap = new Map((existingSources || []).map((s) => [s.source_id, s]))
  const existingDocMap = new Map((existingDocuments || []).map((d) => [d.document_id, d]))
  const existingChunkMap = new Map((existingChunks || []).map((c) => [c.id, c]))

  const plan = {
    sources_to_create: [],
    documents_to_create: [],
    chunks_to_create: [],
  }

  const stats = {
    sources: { total_in_backup: 0, new_to_insert: 0, skipped_existing: 0, skipped_protected_reviewed: 0, invalid_rejected: 0 },
    documents: { total_in_backup: 0, new_to_insert: 0, skipped_existing: 0, skipped_protected_reviewed: 0, invalid_rejected: 0 },
    chunks: { total_in_backup: 0, new_to_insert: 0, skipped_existing: 0, skipped_protected_reviewed: 0, invalid_rejected: 0 },
  }
  const warnings = []

  for (const raw of (data.sources || []).slice(0, MAX_BACKUP_RECORDS_PER_COLLECTION)) {
    stats.sources.total_in_backup += 1
    const v = validateSourceForRestore(raw)
    if (!v.ok) {
      stats.sources.invalid_rejected += 1
      if (warnings.length < 25) warnings.push({ collection: 'alipur_sources', id: raw?.source_id || null, reason: v.reason })
      continue
    }
    const existing = existingSourceMap.get(v.record.source_id)
    if (existing) {
      stats.sources.skipped_existing += 1
      if (existing.verification_status === 'verified' || existing.verification_status === 'rejected' || existing.verification_status === 'archived') {
        stats.sources.skipped_protected_reviewed += 1
      }
      continue
    }
    stats.sources.new_to_insert += 1
    plan.sources_to_create.push(v.record)
  }

  for (const raw of (data.documents || []).slice(0, MAX_BACKUP_RECORDS_PER_COLLECTION)) {
    stats.documents.total_in_backup += 1
    const v = validateDocumentForRestore(raw)
    if (!v.ok) {
      stats.documents.invalid_rejected += 1
      if (warnings.length < 25) warnings.push({ collection: 'alipur_documents', id: raw?.document_id || null, reason: v.reason })
      continue
    }
    const existing = existingDocMap.get(v.record.document_id)
    if (existing) {
      stats.documents.skipped_existing += 1
      if (existing.review_status && existing.review_status !== 'pending') {
        stats.documents.skipped_protected_reviewed += 1
      }
      continue
    }
    stats.documents.new_to_insert += 1
    plan.documents_to_create.push(v.record)
  }

  for (const raw of (data.chunks || []).slice(0, MAX_BACKUP_RECORDS_PER_COLLECTION)) {
    stats.chunks.total_in_backup += 1
    const v = validateChunkForRestore(raw)
    if (!v.ok) {
      stats.chunks.invalid_rejected += 1
      if (warnings.length < 25) warnings.push({ collection: 'alipur_knowledge_chunks', id: raw?.id || null, reason: v.reason })
      continue
    }
    const existing = existingChunkMap.get(v.id)
    if (existing) {
      stats.chunks.skipped_existing += 1
      if (existing.review_status && existing.review_status !== 'pending') {
        stats.chunks.skipped_protected_reviewed += 1
      }
      continue
    }
    stats.chunks.new_to_insert += 1
    plan.chunks_to_create.push({ id: v.id, record: v.record })
  }

  const totalToCreate = plan.sources_to_create.length + plan.documents_to_create.length + plan.chunks_to_create.length
  const totalInvalid = stats.sources.invalid_rejected + stats.documents.invalid_rejected + stats.chunks.invalid_rejected

  return {
    dry_run: true,
    valid: totalInvalid === 0 || totalToCreate > 0,
    non_destructive_guarantee: 'Existing records (especially approved, verified, rejected, and archived items) are strictly skipped and never overwritten.',
    security_guarantee: 'Backup contains no API keys, tokens, admin credentials, PII, or executable security rules.',
    restored_chunk_policy: 'Newly restored knowledge chunks start with review_status="pending" per Firestore create rules so human review stays enforced.',
    preview: stats,
    total_to_insert: totalToCreate,
    warnings,
    plan,
  }
}

/**
 * Applies a validated non-destructive restore against Firestore Admin SDK (if available),
 * or returns `prepared` plan records when running on Starter Tier so client Web SDK can write safely.
 */
export async function executeNonDestructiveRestore({ bundle, dbOverride = null, prepareOnly = false } = {}) {
  const db = dbOverride || (prepareOnly ? null : await getKnowledgeDb())
  if (!db) {
    const dryRun = validateBackupRestoreDryRun({ bundle, existingSources: [], existingDocuments: [], existingChunks: [] })
    return {
      prepared: true,
      ...dryRun,
      dry_run: false,
    }
  }

  const snapshot = dbOverride
    ? {
        sources: (await db.collection(SOURCES_COLLECTION).get()).docs.map((d) => ({ source_id: d.id, ...d.data() })),
        documents: (await db.collection(DOCUMENTS_COLLECTION).get()).docs.map((d) => ({ document_id: d.id, ...d.data() })),
        chunks: (await db.collection(COLLECTION).get()).docs.map((d) => ({ id: d.id, ...d.data() })),
      }
    : await loadLibrarySnapshot()

  const dryRun = validateBackupRestoreDryRun({
    bundle,
    existingSources: snapshot.sources,
    existingDocuments: snapshot.documents,
    existingChunks: snapshot.chunks,
  })

  const FV = await fieldValue()
  let insertedSources = 0
  let insertedDocuments = 0
  let insertedChunks = 0

  for (const s of dryRun.plan.sources_to_create) {
    const ref = db.collection(SOURCES_COLLECTION).doc(s.source_id)
    const snap = await ref.get()
    if (snap.exists) continue
    await ref.set(s)
    insertedSources += 1
  }

  for (const d of dryRun.plan.documents_to_create) {
    const ref = db.collection(DOCUMENTS_COLLECTION).doc(d.document_id)
    const snap = await ref.get()
    if (snap.exists) continue
    await ref.set(d)
    insertedDocuments += 1
  }

  for (let i = 0; i < dryRun.plan.chunks_to_create.length; i += 200) {
    const batch = db.batch()
    let batchCount = 0
    for (const item of dryRun.plan.chunks_to_create.slice(i, i + 200)) {
      const ref = db.collection(COLLECTION).doc(item.id)
      batch.set(ref, { ...item.record, updated_at: FV.serverTimestamp() })
      batchCount += 1
    }
    if (batchCount) {
      await batch.commit()
      insertedChunks += batchCount
    }
  }

  invalidateKnowledgeCache()

  return {
    dry_run: false,
    restored: {
      sources_inserted: insertedSources,
      documents_inserted: insertedDocuments,
      chunks_inserted: insertedChunks,
      skipped_existing:
        dryRun.preview.sources.skipped_existing +
        dryRun.preview.documents.skipped_existing +
        dryRun.preview.chunks.skipped_existing,
      skipped_protected_reviewed:
        dryRun.preview.sources.skipped_protected_reviewed +
        dryRun.preview.documents.skipped_protected_reviewed +
        dryRun.preview.chunks.skipped_protected_reviewed,
      invalid_rejected:
        dryRun.preview.sources.invalid_rejected +
        dryRun.preview.documents.invalid_rejected +
        dryRun.preview.chunks.invalid_rejected,
    },
    preview: dryRun.preview,
    warnings: dryRun.warnings,
    non_destructive_guarantee: dryRun.non_destructive_guarantee,
  }
}
