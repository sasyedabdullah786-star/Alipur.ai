import { createHash } from 'node:crypto'
import { getKnowledgeDb } from './firebaseAdmin.js'
import { AppError } from '../lib/errors.js'
import {
  AUTHORITIES,
  CATEGORIES,
  RIGHTS_BASES,
  RIGHTS_RESTRICTION_LEVELS,
  SAFE_ID,
  SOURCE_TYPES,
  TRUST_TIERS,
  VERIFICATION_STATUSES,
  bool,
  httpsUrl,
  int,
  oneOf,
  str,
} from '../lib/validate.js'

export const SOURCES_COLLECTION = 'alipur_sources'
export const DOCUMENTS_COLLECTION = 'alipur_documents'
export const JOBS_COLLECTION = 'alipur_ingestion_jobs'
export const CHUNKS_COLLECTION = 'alipur_knowledge_chunks'

const REVERIFY_DEFAULT_DAYS = 180
const DAY_MS = 86_400_000

const sha = (v) => createHash('sha256').update(String(v)).digest('hex')

export const makeSourceId = (baseUrl, category, authority = null) =>
  sha(`${baseUrl}|${category}|${authority || ''}`).slice(0, 32)

/**
 * Unverified candidate presets from the Phase 3 specification.
 * None of these are automatically approved, enabled, or crawled.
 */
export const CANDIDATE_SOURCES = Object.freeze([
  {
    title: 'Alipur Portal (alipur.info)',
    base_url: 'https://alipur.info/',
    category: 'alipur',
    subcategory: 'community_portal',
    source_type: 'website',
    authority: null,
    rights_basis: null,
    crawl_policy: { max_pages: 10, max_depth: 2, respect_robots: true, rate_limit_ms: 1200 },
  },
  {
    title: 'Al-Islam.org Digital Islamic Library',
    base_url: 'https://www.al-islam.org/',
    category: 'islamic_reference',
    subcategory: 'digital_library',
    source_type: 'website',
    authority: null,
    rights_basis: null,
    crawl_policy: { max_pages: 10, max_depth: 2, respect_robots: true, rate_limit_ms: 1500 },
  },
  {
    title: 'WikiShia Encyclopedia',
    base_url: 'https://www.wikishia.net/',
    category: 'islamic_reference',
    subcategory: 'encyclopedia',
    source_type: 'website',
    authority: null,
    rights_basis: null,
    crawl_policy: { max_pages: 10, max_depth: 2, respect_robots: true, rate_limit_ms: 1500 },
  },
  {
    title: 'Official Office of Ayatollah Sistani',
    base_url: 'https://www.sistani.org/',
    category: 'marja',
    subcategory: 'official_office',
    source_type: 'website',
    authority: 'sistani',
    rights_basis: null,
    crawl_policy: { max_pages: 10, max_depth: 2, respect_robots: true, rate_limit_ms: 1500 },
  },
  {
    title: 'Office of the Supreme Leader (leader.ir)',
    base_url: 'https://www.leader.ir/',
    category: 'iranian_institution',
    subcategory: 'official_institution',
    source_type: 'website',
    authority: null,
    rights_basis: null,
    crawl_policy: { max_pages: 10, max_depth: 2, respect_robots: true, rate_limit_ms: 1500 },
  },
  {
    title: 'Office of Ayatollah Makarem Shirazi',
    base_url: 'https://www.makarem.ir/',
    category: 'marja',
    subcategory: 'official_office',
    source_type: 'website',
    authority: 'makarem',
    rights_basis: null,
    crawl_policy: { max_pages: 10, max_depth: 2, respect_robots: true, rate_limit_ms: 1500 },
  },
  {
    title: 'Office of Ayatollah Wahid Khorasani',
    base_url: 'https://www.wahidkhorasani.com/',
    category: 'marja',
    subcategory: 'official_office',
    source_type: 'website',
    authority: 'wahid',
    rights_basis: null,
    crawl_policy: { max_pages: 10, max_depth: 2, respect_robots: true, rate_limit_ms: 1500 },
  },
].map((item) => {
  const domain = new URL(item.base_url).hostname.replace(/^www\./, '')
  return {
    source_id: makeSourceId(item.base_url, item.category, item.authority),
    ...item,
    domain,
    trust_tier: 'candidate',
    verification_status: 'unverified',
    enabled: false,
    last_crawled_at: null,
  }
}))

async function requireDb() {
  const db = await getKnowledgeDb()
  if (!db) {
    throw new AppError('Firestore is not configured. Add FIREBASE_PROJECT_ID and server credentials.', {
      status: 503,
      code: 'FIRESTORE_NOT_CONFIGURED',
    })
  }
  return db
}

export function sanitizeCrawlPolicy(rawPolicy = {}) {
  const policy = rawPolicy && typeof rawPolicy === 'object' ? rawPolicy : {}
  const sitemapUrl = policy.sitemap_url ? httpsUrl(policy.sitemap_url, { max: 1000 }) : null
  const feedUrl = policy.feed_url ? httpsUrl(policy.feed_url, { max: 1000 }) : null
  return {
    max_pages: int(policy.max_pages, 10, 1, 20),
    max_depth: int(policy.max_depth, 2, 1, 3),
    respect_robots: policy.respect_robots !== false,
    rate_limit_ms: int(policy.rate_limit_ms, 1200, 300, 10000),
    ...(sitemapUrl ? { sitemap_url: sitemapUrl } : {}),
    ...(feedUrl ? { feed_url: feedUrl } : {}),
  }
}

export function sanitizeVerificationChecklist(rawChecklist) {
  if (!rawChecklist || typeof rawChecklist !== 'object') return null
  return {
    domain_ownership: Boolean(rawChecklist.domain_ownership),
    content_authenticity: Boolean(rawChecklist.content_authenticity),
    claimed_authority: Boolean(rawChecklist.claimed_authority),
    legal_indexability: Boolean(rawChecklist.legal_indexability),
    category_appropriateness: Boolean(rawChecklist.category_appropriateness),
    notes: str(rawChecklist.notes || '', { max: 600 }) || null,
  }
}

function optionalIso(value) {
  if (!value || typeof value !== 'string') return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

/**
 * Validates and constructs a complete `alipur_sources` record.
 * Enforces HTTPS public URLs, category validation, and strict Marja authority isolation.
 */
export function buildSourceRecord(input, { existing = null, now = new Date().toISOString() } = {}) {
  const baseUrl = httpsUrl(input?.base_url ?? existing?.base_url, { max: 1200 })
  if (!baseUrl) {
    throw new AppError('A valid public HTTPS base_url is required.', { status: 400, code: 'INVALID_SOURCE_URL' })
  }

  const parsed = new URL(baseUrl)
  const domain = parsed.hostname.replace(/^www\./, '').slice(0, 255)
  const title = str(input?.title ?? existing?.title, { max: 300 })
  if (!title) {
    throw new AppError('A source title is required.', { status: 400, code: 'SOURCE_TITLE_REQUIRED' })
  }

  const category = oneOf(input?.category ?? existing?.category, CATEGORIES, null)
  if (!category) {
    throw new AppError(`Category must be one of: ${CATEGORIES.join(', ')}.`, { status: 400, code: 'INVALID_CATEGORY' })
  }

  const rawAuthority = str((input?.authority !== undefined ? input.authority : existing?.authority) || '', { max: 80 }).toLowerCase()
  let authority = null
  if (category === 'marja') {
    if (!AUTHORITIES.includes(rawAuthority)) {
      throw new AppError(`Marja sources require an explicit authority: ${AUTHORITIES.join(', ')}.`, {
        status: 400,
        code: 'MARJA_AUTHORITY_REQUIRED',
      })
    }
    authority = rawAuthority
  }

  const sourceType = oneOf(input?.source_type ?? existing?.source_type, SOURCE_TYPES, 'website')
  const subcategory = str((input?.subcategory !== undefined ? input.subcategory : existing?.subcategory) || '', { max: 120 }) || null

  const trustTier = oneOf(input?.trust_tier ?? existing?.trust_tier, TRUST_TIERS, 'candidate')
  const verificationStatus = oneOf(
    input?.verification_status ?? existing?.verification_status,
    VERIFICATION_STATUSES,
    'unverified',
  )
  const enabled = bool(input?.enabled, existing ? Boolean(existing.enabled) : false)

  const rawRights = input?.rights_basis !== undefined ? input.rights_basis : existing?.rights_basis
  const rightsBasis = rawRights ? oneOf(rawRights, RIGHTS_BASES, null) : null
  if (rawRights && !rightsBasis) {
    throw new AppError(`rights_basis must be one of: ${RIGHTS_BASES.join(', ')}.`, { status: 400, code: 'INVALID_RIGHTS_BASIS' })
  }

  const rawRestriction = input?.rights_restriction !== undefined ? input.rights_restriction : existing?.rights_restriction
  const rightsRestriction = rawRestriction ? oneOf(rawRestriction, RIGHTS_RESTRICTION_LEVELS, null) : null
  if (rawRestriction && !rightsRestriction) {
    throw new AppError(`rights_restriction must be one of: ${RIGHTS_RESTRICTION_LEVELS.join(', ')}.`, {
      status: 400,
      code: 'INVALID_RIGHTS_RESTRICTION',
    })
  }

  const checklist = existing?.verification_checklist
    ? sanitizeVerificationChecklist(existing.verification_checklist)
    : null
  const verifiedBy = existing?.verified_by && SAFE_ID.test(existing.verified_by) ? existing.verified_by : null
  const verifiedAt = optionalIso(existing?.verified_at)
  const reverifyAfter = optionalIso(input?.reverify_after !== undefined ? input.reverify_after : existing?.reverify_after)
  const lastErrorAt = optionalIso(existing?.last_error_at)
  const lastErrorCode = str(existing?.last_error_code || '', { max: 80 }) || null
  const lastErrorMessage = str(existing?.last_error_message || '', { max: 300 }) || null

  const sourceId = existing?.source_id || makeSourceId(baseUrl, category, authority)
  if (!SAFE_ID.test(sourceId)) {
    throw new AppError('Generated source_id is invalid.', { status: 400, code: 'INVALID_SOURCE_ID' })
  }

  return {
    source_id: sourceId,
    title,
    base_url: baseUrl,
    domain,
    category,
    subcategory,
    source_type: sourceType,
    authority,
    trust_tier: trustTier,
    verification_status: verificationStatus,
    crawl_policy: sanitizeCrawlPolicy(input?.crawl_policy ?? existing?.crawl_policy),
    enabled,
    rights_basis: rightsBasis,
    last_crawled_at: existing?.last_crawled_at ?? null,
    created_at: existing?.created_at || now,
    updated_at: now,
    ...(existing?.archived_at ? { archived_at: existing.archived_at } : {}),
    ...(rightsRestriction ? { rights_restriction: rightsRestriction } : {}),
    ...(checklist ? { verification_checklist: checklist } : {}),
    ...(verifiedBy ? { verified_by: verifiedBy } : {}),
    ...(verifiedAt ? { verified_at: verifiedAt } : {}),
    ...(reverifyAfter ? { reverify_after: reverifyAfter } : {}),
    ...(lastErrorAt ? { last_error_at: lastErrorAt } : {}),
    ...(lastErrorCode ? { last_error_code: lastErrorCode } : {}),
    ...(lastErrorMessage ? { last_error_message: lastErrorMessage } : {}),
  }
}

/**
 * Server-authoritative source verification transition (Phase 5A).
 * Rejects unauthenticated/invalid transitions, enforces all 5 checklist points for verification,
 * stamps server-derived verified_by / verified_at, and NEVER approves extracted documents or chunks.
 */
export function verifySourceRecord(existingSource, input = {}, actorUid = 'admin', now = new Date().toISOString()) {
  if (!existingSource || !existingSource.source_id) {
    throw new AppError('Existing source record is required.', { status: 400, code: 'SOURCE_REQUIRED' })
  }
  if (!SAFE_ID.test(actorUid)) {
    throw new AppError('Invalid administrator identity.', { status: 401, code: 'INVALID_ACTOR' })
  }

  const targetStatus = oneOf(input?.verification_status, ['unverified', 'verified', 'rejected'], null)
  if (!targetStatus) {
    throw new AppError('verification_status must be verified, rejected, or unverified.', {
      status: 400,
      code: 'INVALID_VERIFICATION_STATUS',
    })
  }
  if (existingSource.verification_status === 'archived' && targetStatus === 'verified') {
    throw new AppError('Archived sources cannot jump directly to verified. Restore to unverified first.', {
      status: 409,
      code: 'INVALID_STATUS_TRANSITION',
    })
  }

  const checklist = sanitizeVerificationChecklist(input?.verification_checklist ?? existingSource.verification_checklist)
  if (targetStatus === 'verified') {
    const ok =
      checklist &&
      checklist.domain_ownership === true &&
      checklist.content_authenticity === true &&
      checklist.claimed_authority === true &&
      checklist.legal_indexability === true &&
      checklist.category_appropriateness === true
    if (!ok) {
      throw new AppError(
        'All 5 verification checklist items (domain ownership, content authenticity, claimed authority, legal indexability, and category appropriateness) must pass before verifying a source.',
        { status: 400, code: 'VERIFICATION_CHECKLIST_INCOMPLETE' },
      )
    }
  }

  const rawRestriction = input?.rights_restriction !== undefined ? input.rights_restriction : existingSource.rights_restriction
  const rightsRestriction = rawRestriction ? oneOf(rawRestriction, RIGHTS_RESTRICTION_LEVELS, null) : 'none'
  if (rawRestriction && !oneOf(rawRestriction, RIGHTS_RESTRICTION_LEVELS, null)) {
    throw new AppError(`rights_restriction must be one of: ${RIGHTS_RESTRICTION_LEVELS.join(', ')}.`, {
      status: 400,
      code: 'INVALID_RIGHTS_RESTRICTION',
    })
  }

  const nextTrustTier = input?.trust_tier
    ? oneOf(input.trust_tier, ['candidate', 'reviewed', 'official'], existingSource.trust_tier)
    : targetStatus === 'verified' && existingSource.trust_tier === 'candidate'
      ? 'reviewed'
      : targetStatus === 'rejected'
        ? 'candidate'
        : existingSource.trust_tier

  let reverifyAfter = optionalIso(input?.reverify_after)
  if (targetStatus === 'verified' && !reverifyAfter) {
    const days = int(input?.reverify_after_days, REVERIFY_DEFAULT_DAYS, 7, 730)
    reverifyAfter = new Date(Date.parse(now) + days * DAY_MS).toISOString()
  }

  const patch = {
    verification_status: targetStatus,
    trust_tier: nextTrustTier,
    rights_restriction: rightsRestriction,
    ...(input?.rights_basis !== undefined ? { rights_basis: input.rights_basis || null } : {}),
    ...(input?.enabled !== undefined ? { enabled: Boolean(input.enabled) } : targetStatus === 'rejected' ? { enabled: false } : {}),
  }

  const updated = buildSourceRecord(patch, {
    existing: {
      ...existingSource,
      ...(checklist ? { verification_checklist: checklist } : {}),
      ...(targetStatus === 'verified'
        ? { verified_by: actorUid, verified_at: now, reverify_after: reverifyAfter }
        : targetStatus === 'unverified'
          ? { verified_by: null, verified_at: null, reverify_after: null }
          : {}),
    },
    now,
  })
  return updated
}

export function isSourceNeedsReverification(source, nowMs = Date.now()) {
  if (!source || source.verification_status !== 'verified') return false
  if (source.reverify_after) {
    const due = Date.parse(source.reverify_after)
    if (Number.isFinite(due) && due <= nowMs) return true
  }
  if (source.verified_at) {
    const verifiedAt = Date.parse(source.verified_at)
    if (Number.isFinite(verifiedAt) && nowMs - verifiedAt > REVERIFY_DEFAULT_DAYS * DAY_MS) return true
  } else {
    return true
  }
  return false
}

/**
 * Computes Phase 5A per-source metrics and filtered view counts across sources, documents, and ingestion jobs.
 */
export function summarizeSourcesIntelligence({ sources = [], documents = [], chunks = [], jobs = [], nowMs = Date.now() } = {}) {
  const docsBySource = new Map()
  for (const d of documents) {
    if (!d.source_id) continue
    const list = docsBySource.get(d.source_id) || []
    list.push(d)
    docsBySource.set(d.source_id, list)
  }

  const chunksBySource = new Map()
  for (const c of chunks) {
    if (!c.source_id) continue
    const list = chunksBySource.get(c.source_id) || []
    list.push(c)
    chunksBySource.set(c.source_id, list)
  }

  const jobsBySource = new Map()
  for (const j of jobs) {
    if (!j.source_id) continue
    const list = jobsBySource.get(j.source_id) || []
    list.push(j)
    jobsBySource.set(j.source_id, list)
  }

  const views = {
    all: 0,
    unverified: 0,
    verified: 0,
    disabled: 0,
    archived: 0,
    restricted_rights: 0,
    extraction_errors: 0,
    needs_reverification: 0,
  }

  const items = sources.map((src) => {
    const srcDocs = docsBySource.get(src.source_id) || []
    const srcChunks = chunksBySource.get(src.source_id) || []
    const srcJobs = (jobsBySource.get(src.source_id) || []).sort((a, b) =>
      String(b.started_at || '').localeCompare(String(a.started_at || '')),
    )
    const latestJob = srcJobs[0] || null
    const latestJobErrors = Array.isArray(latestJob?.errors) ? latestJob.errors : []
    const failedDocCount = srcDocs.filter((d) => d.extraction_status === 'failed').length

    const hasExtractionErrors = Boolean(
      src.last_error_at ||
      latestJob?.status === 'failed' ||
      latestJobErrors.length > 0 ||
      failedDocCount > 0,
    )
    const hasRestrictedRights = src.rights_restriction === 'restricted' || src.rights_restriction === 'conditional'
    const needsReverification = isSourceNeedsReverification(src, nowMs)

    const tags = []
    if (src.verification_status === 'unverified') tags.push('unverified')
    if (src.verification_status === 'verified') tags.push('verified')
    if (src.verification_status === 'archived') tags.push('archived')
    if (!src.enabled && src.verification_status !== 'archived') tags.push('disabled')
    if (hasRestrictedRights) tags.push('restricted_rights')
    if (hasExtractionErrors) tags.push('extraction_errors')
    if (needsReverification) tags.push('needs_reverification')

    views.all += 1
    for (const tag of tags) views[tag] = (views[tag] || 0) + 1

    const approvedDocuments = srcDocs.filter((d) => d.review_status === 'approved').length
    const pendingDocuments = srcDocs.filter((d) => d.review_status === 'pending').length
    const rejectedDocuments = srcDocs.filter((d) => d.review_status === 'rejected').length
    const publishedChunks = srcChunks.filter((c) => c.review_status === 'approved').length
    const pendingChunks = srcChunks.filter((c) => c.review_status === 'pending').length

    return {
      ...src,
      intelligence: {
        total_documents: srcDocs.length,
        approved_documents: approvedDocuments,
        pending_documents: pendingDocuments,
        rejected_documents: rejectedDocuments,
        failed_documents: failedDocCount,
        total_chunks: srcChunks.length,
        published_chunks: publishedChunks,
        pending_chunks: pendingChunks,
        latest_job_status: latestJob?.status || null,
        latest_job_at: latestJob?.finished_at || latestJob?.started_at || null,
        latest_job: latestJob
          ? {
              job_id: latestJob.job_id,
              trigger: latestJob.trigger,
              run_mode: latestJob.run_mode || (latestJob.trigger === 'test_ingest' ? 'test_ingest' : 'full_ingest'),
              status: latestJob.status,
              urls_discovered: latestJob.urls_discovered ?? 0,
              urls_queued: latestJob.urls_queued ?? latestJob.urls_fetched ?? 0,
              urls_fetched: latestJob.urls_fetched ?? 0,
              pages_extracted: latestJob.pages_extracted ?? latestJob.urls_fetched ?? 0,
              documents_created: latestJob.documents_created ?? 0,
              documents_skipped: latestJob.documents_skipped ?? 0,
              duplicate_documents: latestJob.duplicate_documents ?? 0,
              failed_urls: latestJob.failed_urls ?? latestJobErrors.length,
              chunks_created: latestJob.chunks_created ?? 0,
              chunks_skipped: latestJob.chunks_skipped ?? 0,
            }
          : null,
        latest_errors: latestJobErrors.slice(0, 5),
        has_extraction_errors: hasExtractionErrors,
        has_restricted_rights: hasRestrictedRights,
        needs_reverification: needsReverification,
        view_tags: tags,
      },
    }
  })

  return { count: items.length, view_counts: views, items }
}

export async function listSources({ category = null, verification_status = null, includeArchived = false, limit = 100 } = {}) {
  const db = await requireDb()
  let query = db.collection(SOURCES_COLLECTION)
  if (category) query = query.where('category', '==', category)
  if (verification_status) query = query.where('verification_status', '==', verification_status)
  const snap = await query.limit(Math.min(200, Math.max(1, limit))).get()
  const items = snap.docs
    .map((d) => ({ source_id: d.id, ...d.data() }))
    .filter((s) => includeArchived || s.verification_status !== 'archived')
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
  return items
}

export async function getSource(sourceId) {
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  const db = await requireDb()
  const doc = await db.collection(SOURCES_COLLECTION).doc(sourceId).get()
  if (!doc.exists) throw new AppError('Source not found.', { status: 404, code: 'SOURCE_NOT_FOUND' })
  return { source_id: doc.id, ...doc.data() }
}

export async function createSource(input) {
  const db = await requireDb()
  const record = buildSourceRecord(input)
  const ref = db.collection(SOURCES_COLLECTION).doc(record.source_id)
  const existing = await ref.get()
  if (existing.exists) {
    throw new AppError('A source with this URL, category, and authority already exists.', {
      status: 409,
      code: 'SOURCE_ALREADY_EXISTS',
    })
  }
  await ref.set(record)
  return record
}

export async function registerCandidateSource(candidateId) {
  const candidate = CANDIDATE_SOURCES.find((c) => c.source_id === candidateId)
  if (!candidate) throw new AppError('Candidate source preset not found.', { status: 404, code: 'CANDIDATE_NOT_FOUND' })
  return createSource(candidate)
}

export async function updateSource(sourceId, patch) {
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  const db = await requireDb()
  const ref = db.collection(SOURCES_COLLECTION).doc(sourceId)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Source not found.', { status: 404, code: 'SOURCE_NOT_FOUND' })
  const updated = buildSourceRecord(patch, { existing: { source_id: snap.id, ...snap.data() } })
  await ref.set(updated)
  return updated
}

export async function verifySource(sourceId, input, actorUid) {
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  const db = await requireDb()
  const ref = db.collection(SOURCES_COLLECTION).doc(sourceId)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Source not found.', { status: 404, code: 'SOURCE_NOT_FOUND' })
  const updated = verifySourceRecord({ source_id: snap.id, ...snap.data() }, input, actorUid)
  await ref.set(updated)
  return updated
}

export async function archiveSource(sourceId) {
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  const db = await requireDb()
  const ref = db.collection(SOURCES_COLLECTION).doc(sourceId)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Source not found.', { status: 404, code: 'SOURCE_NOT_FOUND' })
  const now = new Date().toISOString()
  const updated = buildSourceRecord(
    {
      enabled: false,
      verification_status: 'archived',
      trust_tier: 'archived',
    },
    { existing: { source_id: snap.id, ...snap.data(), archived_at: now }, now },
  )
  updated.archived_at = now
  await ref.set(updated)
  return updated
}

export async function deleteSource(sourceId, { force = false } = {}) {
  if (!SAFE_ID.test(sourceId)) throw new AppError('Invalid source_id.', { status: 400, code: 'INVALID_SOURCE_ID' })
  const db = await requireDb()
  const ref = db.collection(SOURCES_COLLECTION).doc(sourceId)
  const snap = await ref.get()
  if (!snap.exists) throw new AppError('Source not found.', { status: 404, code: 'SOURCE_NOT_FOUND' })

  const linkedDocs = await db.collection(DOCUMENTS_COLLECTION).where('source_id', '==', sourceId).limit(1).get()
  if (linkedDocs.size > 0 && !force) {
    throw new AppError(
      'This source already has extracted documents. Archive it to keep provenance intact, or confirm permanent removal.',
      { status: 409, code: 'SOURCE_HAS_DOCUMENTS' },
    )
  }
  await ref.delete()
  return { deleted: true, source_id: sourceId }
}

export async function listIngestionJobs({ source_id = null, limit = 50 } = {}) {
  const db = await requireDb()
  let query = db.collection(JOBS_COLLECTION)
  if (source_id) query = query.where('source_id', '==', source_id)
  const snap = await query.limit(Math.min(100, Math.max(1, limit))).get()
  return snap.docs
    .map((d) => ({ job_id: d.id, ...d.data() }))
    .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')))
}

export async function listDocuments({ source_id = null, review_status = null, limit = 60 } = {}) {
  const db = await requireDb()
  let query = db.collection(DOCUMENTS_COLLECTION)
  if (source_id) query = query.where('source_id', '==', source_id)
  if (review_status) query = query.where('review_status', '==', review_status)
  const snap = await query.limit(Math.min(150, Math.max(1, limit))).get()
  return snap.docs
    .map((d) => ({ document_id: d.id, ...d.data() }))
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
}

export async function getSourceHistory(sourceId) {
  const source = await getSource(sourceId)
  const [jobs, documents] = await Promise.all([
    listIngestionJobs({ source_id: sourceId, limit: 30 }),
    listDocuments({ source_id: sourceId, limit: 50 }),
  ])
  return { source, jobs, documents }
}

export async function getDocumentWithChunks(documentId) {
  if (!SAFE_ID.test(documentId)) throw new AppError('Invalid document_id.', { status: 400, code: 'INVALID_DOCUMENT_ID' })
  const db = await requireDb()
  const docSnap = await db.collection(DOCUMENTS_COLLECTION).doc(documentId).get()
  if (!docSnap.exists) throw new AppError('Document not found.', { status: 404, code: 'DOCUMENT_NOT_FOUND' })
  const chunksSnap = await db.collection(CHUNKS_COLLECTION).where('document_id', '==', documentId).limit(100).get()
  const chunks = chunksSnap.docs
    .map((c) => {
      const { embedding, ...rest } = c.data()
      return { id: c.id, has_embedding: Array.isArray(embedding), ...rest }
    })
    .sort((a, b) => (a.chunk_index ?? 0) - (b.chunk_index ?? 0))
  return { document: { document_id: docSnap.id, ...docSnap.data() }, chunks }
}
