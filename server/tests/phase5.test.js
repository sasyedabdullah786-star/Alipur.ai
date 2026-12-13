import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { createApp } from '../app.js'
import { buildSourceRecord, summarizeSourcesIntelligence, verifySourceRecord } from '../services/sourceRegistry.js'
import { analyzeLibraryQuality, evaluateChunkQuality, evaluateDocumentQuality } from '../services/qualityService.js'
import { applyTranslationReview, generateMachineTranslation } from '../services/translationService.js'
import { COVERAGE_NOTE, computeCoverageReport } from '../services/coverageService.js'
import {
  buildAnalyticsSummary,
  getAnalyticsSummary,
  recordChatTelemetry,
  resetAnalyticsMemory,
  resolveLowConfidenceQueueItem,
  sanitizeAnalyticsQuestion,
} from '../services/analyticsService.js'
import { createChatHandler } from '../services/chatHandler.js'

function startTestServer() {
  const app = createApp()
  const server = http.createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

/* ── A. Source Verification Intelligence ── */

test('Phase 5A: verifySourceRecord enforces 5-point checklist, stamps server identity, and blocks archived->verified jump', () => {
  const src = buildSourceRecord({
    title: 'Alipur Community Portal',
    base_url: 'https://alipur.info/',
    category: 'alipur',
    source_type: 'website',
  })

  // Incomplete checklist fails with 400
  assert.throws(
    () =>
      verifySourceRecord(
        src,
        {
          verification_status: 'verified',
          verification_checklist: {
            domain_ownership: true,
            content_authenticity: true,
            claimed_authority: true,
            legal_indexability: false,
            category_appropriateness: true,
          },
        },
        'admin_uid_123',
      ),
    { code: 'VERIFICATION_CHECKLIST_INCOMPLETE', status: 400 },
  )

  // Complete checklist verifies cleanly and records server metadata
  const now = '2026-12-01T10:00:00.000Z'
  const verified = verifySourceRecord(
    src,
    {
      verification_status: 'verified',
      trust_tier: 'official',
      rights_restriction: 'conditional',
      reverify_after_days: 90,
      verification_checklist: {
        domain_ownership: true,
        content_authenticity: true,
        claimed_authority: true,
        legal_indexability: true,
        category_appropriateness: true,
        notes: 'Verified with community committee.',
      },
    },
    'admin_uid_123',
    now,
  )

  assert.equal(verified.verification_status, 'verified')
  assert.equal(verified.trust_tier, 'official')
  assert.equal(verified.rights_restriction, 'conditional')
  assert.equal(verified.verified_by, 'admin_uid_123')
  assert.equal(verified.verified_at, now)
  assert.ok(verified.reverify_after)
  // Source verification does NOT auto-approve anything else
  assert.equal('review_status' in verified, false)

  // Archived source cannot jump directly to verified
  const archived = buildSourceRecord({ verification_status: 'archived', enabled: false }, { existing: verified })
  assert.throws(
    () =>
      verifySourceRecord(
        archived,
        {
          verification_status: 'verified',
          verification_checklist: {
            domain_ownership: true,
            content_authenticity: true,
            claimed_authority: true,
            legal_indexability: true,
            category_appropriateness: true,
          },
        },
        'admin_uid_123',
      ),
    { code: 'INVALID_STATUS_TRANSITION', status: 409 },
  )
})

test('Phase 5A: summarizeSourcesIntelligence computes view tags, document counts, errors, and reverification flags', () => {
  const nowMs = Date.parse('2026-12-01T00:00:00.000Z')
  const sources = [
    {
      source_id: 's_ok_old',
      title: 'Old Verified Source',
      base_url: 'https://alipur.info/',
      category: 'alipur',
      verification_status: 'verified',
      enabled: true,
      rights_restriction: 'restricted',
      verified_at: '2025-01-01T00:00:00.000Z',
      reverify_after: '2026-06-01T00:00:00.000Z',
    },
    {
      source_id: 's_err',
      title: 'Broken Feed',
      base_url: 'https://broken.example/',
      category: 'general',
      verification_status: 'unverified',
      enabled: false,
      last_error_at: '2026-11-30T12:00:00.000Z',
      last_error_code: 'FETCH_TIMEOUT',
      last_error_message: 'Upstream timed out',
    },
    {
      source_id: 's_arch',
      title: 'Archived Portal',
      base_url: 'https://old.example/',
      category: 'general',
      verification_status: 'archived',
      enabled: false,
    },
  ]
  const documents = [
    { document_id: 'd1', source_id: 's_ok_old', review_status: 'approved', extraction_status: 'extracted' },
    { document_id: 'd2', source_id: 's_ok_old', review_status: 'pending', extraction_status: 'extracted' },
    { document_id: 'd3', source_id: 's_err', review_status: 'pending', extraction_status: 'failed' },
  ]
  const jobs = [
    { job_id: 'j1', source_id: 's_err', status: 'failed', errors: [{ code: 'FETCH_TIMEOUT', error: 'Timed out' }], started_at: '2026-11-30T12:00:00.000Z' },
  ]

  const report = summarizeSourcesIntelligence({ sources, documents, jobs, nowMs })
  assert.equal(report.count, 3)
  assert.equal(report.view_counts.all, 3)
  assert.equal(report.view_counts.verified, 1)
  assert.equal(report.view_counts.unverified, 1)
  assert.equal(report.view_counts.disabled, 1)
  assert.equal(report.view_counts.archived, 1)
  assert.equal(report.view_counts.restricted_rights, 1)
  assert.equal(report.view_counts.extraction_errors, 1)
  assert.equal(report.view_counts.needs_reverification, 1)

  const oldIntel = report.items.find((x) => x.source_id === 's_ok_old').intelligence
  assert.equal(oldIntel.total_documents, 2)
  assert.equal(oldIntel.approved_documents, 1)
  assert.equal(oldIntel.pending_documents, 1)
  assert.equal(oldIntel.needs_reverification, true)
  assert.equal(oldIntel.has_restricted_rights, true)
})

/* ── B. Knowledge Quality Checks ── */

test('Phase 5B: Quality checks flag broken/empty/short/duplicate/missing-metadata/outdated/mismatched records accurately', () => {
  const nowMs = Date.parse('2026-12-01T00:00:00.000Z')
  const sources = [
    { source_id: 'src_sistani', category: 'marja', authority: 'sistani' },
    { source_id: 'src_alipur', category: 'alipur', authority: null },
  ]
  const documents = [
    {
      document_id: 'doc_good',
      source_id: 'src_alipur',
      title: 'Alipur Village School History',
      original_url: 'https://alipur.info/school-unique',
      category: 'alipur',
      language: 'en',
      author: 'Heritage Desk',
      publication_date: '2026-08-10',
      content_hash: 'hash_unique_1',
      extraction_status: 'extracted',
      review_status: 'approved',
    },
    {
      document_id: 'doc_broken',
      source_id: 'src_sistani',
      title: 'Untitled',
      original_url: 'http://insecure.local/page',
      category: 'general',
      authority: 'khamenei',
      publication_date: '2020-01-01',
      content_hash: 'hash_dup',
      extraction_status: 'failed',
      review_status: 'pending',
    },
    {
      document_id: 'doc_dup',
      source_id: 'src_alipur',
      title: 'Alipur Sistani Fatwa Summary',
      original_url: 'https://alipur.info/shared-notice',
      category: 'alipur',
      content_hash: 'hash_dup',
      extraction_status: 'extracted',
      review_status: 'pending',
    },
    {
      document_id: 'doc_dup_url',
      source_id: 'src_alipur',
      title: 'Alipur Duplicate Link Copy',
      original_url: 'https://alipur.info/shared-notice',
      category: 'alipur',
      language: 'en',
      author: 'Desk',
      publication_date: '2026-09-01',
      content_hash: 'hash_unique_url_dup',
      extraction_status: 'extracted',
      review_status: 'pending',
    },
  ]
  const chunks = [
    {
      id: 'c_good',
      document_id: 'doc_good',
      source_id: 'src_alipur',
      title: 'Alipur Village School History',
      content: 'Alipur High School has served generations of students across Chikkaballapur district with dedicated classrooms and library facilities.',
      source_url: 'https://alipur.info/school',
      source_name: 'Alipur Community Archive',
      published_at: '2026-08-10',
      category: 'alipur',
      language: 'en',
      review_status: 'approved',
    },
    {
      id: 'c_bad_dup1',
      document_id: 'doc_dup',
      source_id: 'src_alipur',
      title: 'Untitled',
      content: 'Short Sistani fatwa text.',
      source_url: '',
      category: 'marja',
      authority: '',
      review_status: 'pending',
    },
    {
      id: 'c_bad_dup2',
      document_id: 'doc_dup',
      source_id: 'src_alipur',
      title: 'Duplicate Chunk',
      content: 'Short Sistani fatwa text.',
      source_url: 'https://alipur.info/fatwa-note',
      category: 'general',
      review_status: 'pending',
    },
  ]

  const report = analyzeLibraryQuality({ sources, documents, chunks, nowMs })
  assert.equal(report.summary.documents_total, 4)
  assert.equal(report.summary.chunks_total, 3)

  const docGood = report.documents.find((d) => d.id === 'doc_good')
  assert.equal(docGood.quality_status, 'Good')

  const docBroken = report.documents.find((d) => d.id === 'doc_broken')
  assert.equal(docBroken.quality_status, 'Failed')
  const brokenCodes = new Set(docBroken.issues.map((i) => i.code))
  assert.ok(brokenCodes.has('EXTRACTION_FAILED'))
  assert.ok(brokenCodes.has('BROKEN_OR_INVALID_URL'))
  assert.ok(brokenCodes.has('MISSING_TITLE'))
  assert.ok(brokenCodes.has('MISSING_LANGUAGE'))
  assert.ok(brokenCodes.has('OUTDATED_DOCUMENT'))
  assert.ok(brokenCodes.has('INCONSISTENT_SOURCE_CATEGORY'))
  assert.ok(brokenCodes.has('INCONSISTENT_MARJA_AUTHORITY'))
  assert.ok(brokenCodes.has('DUPLICATE_DOCUMENT_CONTENT'))

  const docDup = report.documents.find((d) => d.id === 'doc_dup')
  assert.ok(docDup.issues.some((i) => i.code === 'DUPLICATE_DOCUMENT_CONTENT'))
  const docDupUrl = report.documents.find((d) => d.id === 'doc_dup_url')
  assert.ok(docDupUrl.issues.some((i) => i.code === 'DUPLICATE_DOCUMENT_URL'))
  assert.ok(docDup.issues.some((i) => i.code === 'POSSIBLE_MISCLASSIFICATION'))

  const chunkDup = evaluateChunkQuality(chunks[2], { duplicateContentCount: 2, nowMs })
  assert.ok(chunkDup.issues.some((i) => i.code === 'DUPLICATE_CHUNK'))
  assert.ok(chunkDup.issues.some((i) => i.code === 'NEARLY_EMPTY_CHUNK'))
  assert.ok(chunkDup.issues.some((i) => i.code === 'POSSIBLE_MISCLASSIFICATION'))
})

/* ── C. Translation Quality & Language Intelligence ── */

test('Phase 5C: Translation governance preserves original text/language, marks needs_review, and detects Marja flags', async () => {
  const originalText = 'According to Ayatollah Sistani, ghusl and wudu remain wajib before salah.'
  const entry = await generateMachineTranslation({
    text: originalText,
    targetLanguage: 'kn',
    originalLanguage: 'en',
    category: 'marja',
    authority: 'sistani',
    actorUid: 'admin_1',
    generateFn: async ({ targetLanguage }) => {
      assert.equal(targetLanguage, 'kn')
      return {
        translatedText: 'ಆಯತುಲ್ಲಾ ಸಿಸ್ತಾನಿ ಅವರ ಪ್ರಕಾರ ಸಲಾತ್‌ಗೆ ಮುನ್ನ ಗುಸ್ಲ್ ಮತ್ತು ವುಝು ವಾಜಿಬ್ ಆಗಿದೆ.',
        model: 'test-gemini',
      }
    },
  })

  assert.equal(entry.language, 'kn')
  assert.equal(entry.original_language, 'en')
  assert.equal(entry.is_machine_translated, true)
  assert.equal(entry.review_status, 'needs_review')
  assert.ok(entry.preserved_terms.includes('wajib'))
  assert.ok(entry.preserved_terms.includes('sistani'))
  assert.ok(entry.uncertain_flags.includes('marja_ruling_requires_human_verification'))

  // Reviewer approves with minor manual correction without changing original source text
  const mapAfterReview = applyTranslationReview(
    { kn: entry },
    {
      targetLanguage: 'kn',
      status: 'approved',
      reviewerUid: 'scholar_admin',
      note: 'Terminology checked by scholar.',
      editedText: 'ಆಯತುಲ್ಲಾ ಸಿಸ್ತಾನಿ ಅವರ ಪ್ರಕಾರ ನಮಾಜ್‌ಗೆ ಮುನ್ನ ಗುಸ್ಲ್ ಮತ್ತು ವುಝು ವಾಜಿಬ್ ಆಗಿದೆ.',
    },
  )

  assert.equal(mapAfterReview.kn.review_status, 'approved')
  assert.equal(mapAfterReview.kn.reviewed_by, 'scholar_admin')
  assert.equal(mapAfterReview.kn.edited_by_reviewer, true)
  assert.equal(originalText, 'According to Ayatollah Sistani, ghusl and wudu remain wajib before salah.')
})

/* ── D. Knowledge Coverage Dashboard ── */

test('Phase 5D: Coverage dashboard reports honest zero counts without fabrication and strictly isolates Marja buckets', () => {
  const emptyReport = computeCoverageReport({ sources: [], documents: [], chunks: [], jobs: [] })
  assert.equal(emptyReport.coverage_note, COVERAGE_NOTE)
  assert.equal(emptyReport.totals.approved_documents, 0)
  assert.equal(emptyReport.totals.approved_chunks, 0)
  assert.equal(emptyReport.sections.local_alipur.length, 8)
  assert.equal(emptyReport.sections.islamic_reference.length, 7)
  assert.equal(emptyReport.sections.marja_isolated.length, 5)
  assert.equal(emptyReport.sections.other_knowledge.length, 3)
  assert.equal(emptyReport.insufficient_categories.length, 23)

  const populated = computeCoverageReport({
    sources: [
      { source_id: 's1', title: 'Alipur School', category: 'alipur', subcategory: 'education', verification_status: 'verified', enabled: true },
      { source_id: 's2', title: 'Sistani Office', category: 'marja', authority: 'sistani', verification_status: 'verified', enabled: true },
      { source_id: 's3', title: 'Unassigned Marja', category: 'marja', authority: null, verification_status: 'unverified', enabled: false },
    ],
    documents: [
      { document_id: 'd1', title: 'Alipur High School History', category: 'alipur', review_status: 'approved' },
      { document_id: 'd2', title: 'Sistani Fasting Rules', category: 'marja', authority: 'sistani', review_status: 'approved' },
    ],
    chunks: [
      { id: 'c1', title: 'Alipur School', category: 'alipur', review_status: 'approved', embedding: [0.1, 0.2], ingested_at: '2026-12-01T00:00:00Z' },
      { id: 'c2', title: 'Sistani Wudu', category: 'marja', authority: 'sistani', review_status: 'approved', ingested_at: '2026-12-01T01:00:00Z' },
      { id: 'c3', title: 'Unassigned Marja Ruling', category: 'marja', authority: '', review_status: 'pending' },
    ],
    jobs: [{ job_id: 'j1', status: 'completed', finished_at: '2026-12-01T02:00:00Z' }],
  })

  assert.equal(populated.marja_isolation_enforced, true)
  assert.equal(populated.unassigned_marja_blocked, 2)
  assert.equal(populated.totals.indexed_chunks, 1)
  assert.equal(populated.totals.last_successful_indexing_at, '2026-12-01T02:00:00Z')

  const sistaniBucket = populated.sections.marja_isolated.find((b) => b.key === 'sistani')
  const khameneiBucket = populated.sections.marja_isolated.find((b) => b.key === 'khamenei')
  assert.equal(sistaniBucket.approved_documents, 1)
  assert.equal(sistaniBucket.approved_chunks, 1)
  assert.equal(khameneiBucket.approved_documents, 0)
  assert.equal(khameneiBucket.approved_chunks, 0)
})

/* ── E. Retrieval Analytics, Privacy Sanitization & 30-day Retention ── */

test('Phase 5E: Privacy sanitization strips PII/secrets and 30-day analytics summarizes and resolves low-confidence queue', async () => {
  resetAnalyticsMemory()
  const rawQuestion = 'Contact user@example.org or +91 9876543210 with Bearer secret_jwt_token_123 and AIzaSyDummyApiKey123456'
  const clean = sanitizeAnalyticsQuestion(rawQuestion)
  assert.equal(clean.includes('user@example.org'), false)
  assert.equal(clean.includes('9876543210'), false)
  assert.equal(clean.includes('secret_jwt_token_123'), false)
  assert.equal(clean.includes('AIzaSyDummyApiKey123456'), false)

  const nowMs = Date.parse('2026-12-01T12:00:00.000Z')
  await recordChatTelemetry({
    question: 'What are Alipur hospital timings? Email me@test.com',
    language: 'en',
    category: 'alipur',
    sources: [],
    retrievalMethod: 'lexical_rerank_v2',
    confidence: { level: 'none' },
    liveSearchUsed: false,
    liveSearchAttempted: true,
    citationValid: true,
    insufficientReason: 'no_approved_sources',
    nowMs,
  })

  await recordChatTelemetry({
    question: 'Sistani ruling on travel prayer',
    language: 'ur',
    category: 'marja',
    authority: 'sistani',
    sources: [{ document_id: 'doc_1', title: 'Sistani Travel Rules', source_id: 'src_1', source_name: 'Sistani.org', source_url: 'https://www.sistani.org/travel' }],
    retrievalMethod: 'hybrid_v2+live',
    confidence: { level: 'high' },
    liveSearchUsed: true,
    liveSearchAttempted: true,
    citationValid: true,
    nowMs,
  })

  const summary = await getAnalyticsSummary()
  assert.equal(summary.retention_days, 30)
  assert.equal(summary.totals.total_questions, 2)
  assert.equal(summary.totals.live_search_answers, 1)
  assert.equal(summary.totals.low_confidence_questions, 1)
  assert.equal(summary.totals.open_queue_items, 1)
  assert.equal(summary.by_language.en, 1)
  assert.equal(summary.by_language.ur, 1)
  assert.equal(summary.top_documents[0].document_id, 'doc_1')
  assert.equal(summary.low_confidence_queue[0].question.includes('me@test.com'), false)

  const qItem = summary.low_confidence_queue[0]
  const resolved = await resolveLowConfidenceQueueItem(qItem.id, { status: 'resolved', note: 'Added hospital source to queue', actorUid: 'admin_1' })
  assert.equal(resolved.status, 'resolved')

  // Retention expiry check (>30 days ago excluded)
  const expiredSummary = buildAnalyticsSummary({
    events: [{ id: 'old_e', created_at: '2026-10-01T00:00:00Z', expires_at: '2026-11-01T00:00:00Z', language: 'en', category: 'general' }],
    queueItems: [{ id: 'old_q', question: 'Old question', created_at: '2026-10-01T00:00:00Z', expires_at: '2026-11-01T00:00:00Z', status: 'open' }],
    nowMs,
  })
  assert.equal(expiredSummary.totals.total_questions, 0)
  assert.equal(expiredSummary.low_confidence_queue.length, 0)
  resetAnalyticsMemory()
})

/* ── F. HTTP Auth Guards & Chat Telemetry Regression ── */

test('Phase 5F: All Phase 5 admin/knowledge routes reject unauthenticated access with 401', async () => {
  const { baseUrl, close } = await startTestServer()
  try {
    const protectedEndpoints = [
      ['GET', '/api/knowledge/sources/intelligence'],
      ['POST', '/api/knowledge/sources/src123/verify'],
      ['GET', '/api/admin/quality'],
      ['POST', '/api/admin/quality/mark-reviewed'],
      ['POST', '/api/admin/translate'],
      ['PATCH', '/api/admin/translate/chunk123'],
      ['GET', '/api/admin/coverage'],
      ['GET', '/api/admin/analytics'],
      ['PATCH', '/api/admin/analytics/queue/lcq_123'],
    ]

    for (const [method, endpoint] of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify({}),
      })
      assert.equal(res.status, 401, `${method} ${endpoint} should require authentication`)
    }
  } finally {
    await close()
  }
})

test('Phase 5F: chatHandler records citation gaps cleanly while preserving Marja isolation', async () => {
  const telemetryCalls = []
  const handler = createChatHandler({
    retrieve: async (_q, opts) => {
      assert.equal(opts.authority, 'sistani')
      return Object.assign(
        [{ id: 's1', title: 'Sistani Book', excerpt: 'Wudu steps', category: 'marja', authority: 'sistani', source_url: 'https://www.sistani.org/wudu' }],
        { method: 'hybrid_v2', confidence: { level: 'high' } },
      )
    },
    baseline: () => [],
    liveSearch: null,
    generate: async () => ({ answer: 'Perform wudu in sequence (missing bracket citation).', model: 'test-model' }),
    recordTelemetry: (payload) => { telemetryCalls.push(payload) },
  })

  let output
  await handler({ body: { message: 'Sistani ruling on wudu', language: 'en' } }, { json: (v) => { output = v } })
  assert.equal(output.kind, 'answer')
  assert.equal(output.notice, 'not_a_fatwa')
  assert.equal(telemetryCalls.length, 1)
  assert.equal(telemetryCalls[0].authority, 'sistani')
  assert.equal(telemetryCalls[0].citationValid, false)
})
