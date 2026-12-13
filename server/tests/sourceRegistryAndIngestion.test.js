import test from 'node:test'
import assert from 'node:assert/strict'
import { __setForTests } from '../services/firebaseAdmin.js'
import { createFakeDb, FakeFieldValue } from './helpers/fakeFirestore.js'
import {
  CANDIDATE_SOURCES,
  archiveSource,
  createSource,
  deleteSource,
  getDocumentWithChunks,
  getSourceHistory,
  listSources,
  registerCandidateSource,
  updateSource,
} from '../services/sourceRegistry.js'
import { ingestTarget, previewTarget, reprocessDocument } from '../services/ingestionService.js'
import {
  invalidateKnowledgeCache,
  listByStatus,
  retrieveApproved,
  updateReviewMetadata,
  updateReviewStatus,
} from '../services/knowledgeStore.js'
import { clearSafeFetchCaches } from '../lib/safeFetch.js'

const lookupPublic = async () => [{ address: '93.184.216.34', family: 4 }]

function createMockTransport(routes) {
  return async (url) => {
    const entry = routes[url]
    if (!entry) {
      return {
        status: 404,
        headers: { 'content-type': 'text/plain' },
        buffer: Buffer.from('Not found'),
      }
    }
    return {
      status: entry.status || 200,
      headers: entry.headers || { 'content-type': 'text/html; charset=utf-8' },
      buffer: Buffer.isBuffer(entry.body) ? entry.body : Buffer.from(entry.body || ''),
    }
  }
}

function setup() {
  delete process.env.GEMINI_API_KEY
  delete process.env.NOTTE_API_KEY
  const db = createFakeDb()
  __setForTests({ db, FieldValue: FakeFieldValue, auth: null })
  invalidateKnowledgeCache()
  clearSafeFetchCaches()
  return db
}

test('Candidate presets start strictly unverified, candidate tier, disabled, and Marja authority enforced', async () => {
  setup()
  assert.ok(CANDIDATE_SOURCES.length >= 7)
  for (const cand of CANDIDATE_SOURCES) {
    assert.equal(cand.verification_status, 'unverified')
    assert.equal(cand.trust_tier, 'candidate')
    assert.equal(cand.enabled, false)
    if (cand.category === 'marja') assert.ok(cand.authority)
    else assert.equal(cand.authority, null)
  }

  // Registering a marja source without authority fails
  await assert.rejects(
    () => createSource({ title: 'No Marja', base_url: 'https://example.org/m', category: 'marja', source_type: 'website' }),
    /authority/i,
  )

  // Registering a candidate preset stores it disabled and unverified
  const alipurCandidate = CANDIDATE_SOURCES.find((c) => c.domain === 'alipur.info')
  const saved = await registerCandidateSource(alipurCandidate.source_id)
  assert.equal(saved.enabled, false)
  assert.equal(saved.verification_status, 'unverified')
  assert.equal((await listSources()).length, 1)

  // Updating + archiving + deleting unused source works cleanly
  const custom = await createSource({
    title: 'Temp Site',
    base_url: 'https://temp-example.org/docs',
    category: 'academic_research',
    source_type: 'website',
  })
  const updated = await updateSource(custom.source_id, { enabled: true, verification_status: 'verified', trust_tier: 'reviewed' })
  assert.equal(updated.enabled, true)
  const archived = await archiveSource(custom.source_id)
  assert.equal(archived.verification_status, 'archived')
  assert.equal(archived.enabled, false)
  const deleted = await deleteSource(custom.source_id)
  assert.equal(deleted.deleted, true)
})

test('Full Phase 3 pipeline: sitemap discovery, safeFetch extraction, preview, pending chunks, approval, search, Marja isolation, archival, and zero Notte dependency', async () => {
  setup()

  const routes = {
    'https://alipur-test.org/robots.txt': {
      body: 'User-agent: *\nAllow: /articles/\nDisallow: /private/\n',
      headers: { 'content-type': 'text/plain' },
    },
    'https://alipur-test.org/sitemap.xml': {
      headers: { 'content-type': 'application/xml' },
      body: `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://alipur-test.org/articles/heritage</loc></url>
          <url><loc>https://alipur-test.org/articles/heritage?utm_source=test</loc></url>
          <url><loc>https://alipur-test.org/private/secret</loc></url>
        </urlset>`,
    },
    'https://alipur-test.org/articles/heritage': {
      body: `<!doctype html><html lang="en"><head>
        <title>Alipur Heritage Center</title>
        <meta name="author" content="Zainab Raza" />
        <meta property="og:site_name" content="Alipur Archive" />
        <meta property="article:published_time" content="2025-02-14" />
      </head><body><main><article>
        <h1>Alipur Heritage Center</h1>
        <p>${'Alipur Heritage Center preserves historical manuscripts and community records from Karnataka. '.repeat(4)}</p>
      </article></main></body></html>`,
    },
    'https://sistani-test.org/robots.txt': { body: 'User-agent: *\nAllow: /\n', headers: { 'content-type': 'text/plain' } },
    'https://sistani-test.org/rulings/prayer': {
      body: `<!doctype html><html lang="en"><head><title>Travel Prayer Ruling</title></head><body><article>
        <h1>Travel Prayer Ruling</h1>
        <p>${'According to Sayyid Sistani, a traveler prays shortened two-rakat prayers beyond eight farsakh. '.repeat(4)}</p>
      </article></body></html>`,
    },
  }

  const fetchOptions = {
    lookup: lookupPublic,
    transport: createMockTransport(routes),
    sleep: async () => {},
    minDelayMs: 0,
  }

  // 1. Register Alipur sitemap source
  const alipurSource = await createSource({
    title: 'Alipur Test Sitemap',
    base_url: 'https://alipur-test.org/sitemap.xml',
    category: 'alipur',
    source_type: 'sitemap',
    enabled: true,
    verification_status: 'verified',
    trust_tier: 'reviewed',
    crawl_policy: { max_pages: 5, respect_robots: true, rate_limit_ms: 0 },
  })

  // 2. Preview extracted content without persisting anything
  const preview = await previewTarget({
    url: alipurSource.base_url,
    source_type: 'sitemap',
    category: 'alipur',
    max_pages: 2,
    fetchOptions,
  })
  assert.equal(preview.discovered_count, 2) // deduplicated UTM URL
  assert.equal(preview.extracted_count, 1) // /private/secret blocked by robots.txt
  assert.equal(preview.items[0].title, 'Alipur Heritage Center')
  assert.equal(preview.items[0].author, 'Zainab Raza')
  assert.equal(preview.items[0].organization, 'Alipur Archive')
  assert.equal(preview.items[0].language, 'en')
  assert.equal((await listByStatus('pending')).length, 0)

  // 3. Run full ingestion workflow
  const ingestResult = await ingestTarget({
    source: alipurSource,
    trigger: 'test_run',
    actor_uid: 'admin1',
    fetchOptions,
  })
  assert.equal(ingestResult.job.status, 'partial') // 1 permitted succeeded, 1 robots-disallowed recorded cleanly
  assert.equal(ingestResult.ingestion.documents_created, 1)
  assert.ok(ingestResult.ingestion.chunks_written >= 1)
  assert.equal(ingestResult.job.errors[0].code, 'ROBOTS_DISALLOWED')

  // Verify source history & linked document + chunks
  const history = await getSourceHistory(alipurSource.source_id)
  assert.equal(history.jobs.length, 1)
  assert.equal(history.documents.length, 1)
  assert.equal(history.documents[0].review_status, 'pending')

  const docView = await getDocumentWithChunks(history.documents[0].document_id)
  assert.equal(docView.chunks.length, ingestResult.ingestion.chunks_written)
  assert.equal(docView.chunks[0].source_id, alipurSource.source_id)
  assert.equal(docView.chunks[0].document_id, history.documents[0].document_id)

  // Deleting source with linked documents is prevented safely
  await assert.rejects(() => deleteSource(alipurSource.source_id), /extracted documents/i)

  // 4. Confirm pending content is NOT searchable
  assert.equal((await retrieveApproved('Alipur Heritage Center Karnataka')).length, 0)

  // 5. Approve chunk as admin (requiring rights_basis)
  const pending = await listByStatus('pending')
  const chunkId = pending[0].id
  await assert.rejects(() => updateReviewStatus(chunkId, 'approved', 'admin1'), /rights basis/i)
  await updateReviewStatus(chunkId, 'approved', 'admin1', 'Verified source', 'license_allows_rag')
  invalidateKnowledgeCache()

  // 6. Confirm approved content IS searchable
  const hits = await retrieveApproved('Alipur Heritage Center Karnataka')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].title, 'Alipur Heritage Center')

  // 7. Reprocessing unchanged page skips duplicates and leaves approved status intact
  const reprocessed = await reprocessDocument({
    documentId: history.documents[0].document_id,
    actor_uid: 'admin1',
    fetchOptions,
  })
  assert.equal(reprocessed.ingestion.chunks_written, 0)
  assert.ok(reprocessed.ingestion.chunks_skipped_existing >= 1)
  assert.equal((await listByStatus('approved')).length, 1)

  // 8. Metadata editing updates chunk & linked document cleanly
  await updateReviewMetadata(chunkId, { title: 'Alipur Heritage Archive Updated', language: 'en' }, 'admin1')
  invalidateKnowledgeCache()
  const renamedHits = await retrieveApproved('Alipur Heritage Archive Updated')
  assert.equal(renamedHits.length, 1)

  // 9. Archive excludes content from search
  await updateReviewStatus(chunkId, 'archived', 'admin1', 'Superseded edition')
  invalidateKnowledgeCache()
  assert.equal((await retrieveApproved('Alipur Heritage')).length, 0)
  assert.equal((await listByStatus('archived')).length, 1)

  // 10. Marja authority isolation check
  const marjaSource = await createSource({
    title: 'Sistani Rulings',
    base_url: 'https://sistani-test.org/rulings/prayer',
    category: 'marja',
    authority: 'sistani',
    source_type: 'website',
    enabled: true,
    verification_status: 'verified',
    trust_tier: 'official',
    crawl_policy: { max_pages: 2, respect_robots: true, rate_limit_ms: 0 },
  })
  const marjaIngest = await ingestTarget({ source: marjaSource, actor_uid: 'admin1', fetchOptions })
  assert.equal(marjaIngest.ingestion.chunks_written, 1)
  const [marjaPending] = await listByStatus('pending')
  await updateReviewStatus(marjaPending.id, 'approved', 'admin1', 'Official site', 'license_allows_rag')
  invalidateKnowledgeCache()

  assert.equal((await retrieveApproved('traveler shortened prayer farsakh')).length, 0)
  assert.equal((await retrieveApproved('traveler shortened prayer farsakh', { authority: 'khamenei' })).length, 0)
  assert.equal((await retrieveApproved('traveler shortened prayer farsakh', { authority: 'sistani' })).length, 1)
})

test('Ingestion works with prepare_only: true for Starter Tier client persistence without Notte', async () => {
  setup()
  const routes = {
    'https://feed-test.org/robots.txt': { body: 'User-agent: *\nAllow: /\n', headers: { 'content-type': 'text/plain' } },
    'https://feed-test.org/feed.xml': {
      headers: { 'content-type': 'application/rss+xml' },
      body: `<?xml version="1.0"?><rss version="2.0"><channel><title>Alipur News</title>
        <item><title>Community Library Launch</title><link>https://feed-test.org/post-1</link><description>New books arrived.</description></item>
      </channel></rss>`,
    },
    'https://feed-test.org/post-1': {
      body: '<html><head><title>Community Library Launch</title></head><body><article><p>The Alipur community library opened its reading hall with curated historical and Islamic texts for students.</p></article></body></html>',
    },
  }
  const bundle = await ingestTarget({
    url: 'https://feed-test.org/feed.xml',
    source_type: 'rss',
    category: 'alipur',
    actor_uid: 'admin_starter',
    max_pages: 2,
    prepare_only: true,
    fetchOptions: { lookup: lookupPublic, transport: createMockTransport(routes), sleep: async () => {}, minDelayMs: 0 },
  })
  assert.equal(bundle.prepared, true)
  assert.equal(bundle.documents.length, 1)
  assert.equal(bundle.chunks.length, 1)
  assert.equal(bundle.chunks[0].review_status, 'pending')
  assert.equal(bundle.chunks[0].document_id, bundle.documents[0].document_id)
})
