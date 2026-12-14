import { useCallback, useEffect, useMemo, useState } from 'react'
import { Brand } from '../../components/Brand'
import { Icon, type IconName } from '../../components/Icon'
import { ThemeButton } from '../../components/SiteHeader'
import { useAuth } from '../../lib/AuthContext'
import { Link, setTitle } from '../../lib/router'
import { ApiError } from '../../services/api'
import {
  createAdminApi,
  type AdminUser,
  type AnalyticsResponse,
  type CandidateSource,
  type CommunityInsightsResponse,
  type CoverageResponse,
  type Diagnosis,
  type DocumentRecord,
  type IngestionJob,
  type PreviewResult,
  type QualityReportResponse,
  type RecommendedAction,
  type Review,
  type SourceRecord,
  type SourcesIntelligenceResponse,
  type Stats,
  type VerificationChecklist,
} from '../../services/adminApi'
import { CoveragePanel } from './CoveragePanel'
import { InsightsPanel } from './InsightsPanel'
import { QualityPanel } from './QualityPanel'
import { AnalyticsPanel } from './AnalyticsPanel'
import { ResourcesBackupPanel } from './ResourcesBackupPanel'
import { AccessControls } from './AccessPanel'

type Api = ReturnType<typeof createAdminApi>
type Tab = 'overview' | 'access' | 'coverage' | 'insights' | 'sources' | 'review' | 'quality' | 'import' | 'library' | 'diagnostics' | 'analytics' | 'indexing' | 'resources' | 'users' | 'activity'
const TABS: Array<[Tab, string, IconName]> = [
  ['overview', 'Overview', 'dashboard'],
  ['access', 'Site access', 'lock'],
  ['coverage', 'Coverage', 'book'],
  ['insights', 'Community Insights', 'flag'],
  ['sources', 'Source Manager', 'globe'],
  ['review', 'Review queue', 'checkCircle'],
  ['quality', 'Quality', 'shieldCheck'],
  ['import', 'Import', 'upload'],
  ['library', 'Library', 'database'],
  ['diagnostics', 'Search test', 'search'],
  ['analytics', 'Analytics', 'sliders'],
  ['indexing', 'Indexing', 'layers'],
  ['resources', 'Resources & Backup', 'shield'],
  ['users', 'Users', 'users'],
  ['activity', 'Activity', 'activity'],
]

const CATEGORIES: Array<[string, string]> = [
  ['alipur', 'Alipur'],
  ['islamic_reference', 'Islamic Reference'],
  ['marja', 'Marja (Isolated)'],
  ['iranian_institution', 'Iranian Institution'],
  ['academic_research', 'Academic Research'],
  ['general', 'General'],
]

const AUTHORITIES = ['sistani', 'shirazi', 'khamenei', 'makarem', 'wahid']
const LANGUAGES = [
  ['', 'Unspecified'],
  ['en', 'English (en)'],
  ['ur', 'Urdu (ur)'],
  ['roman-ur', 'Roman Urdu (roman-ur)'],
  ['kn', 'Kannada (kn)'],
  ['ar', 'Arabic (ar)'],
  ['fa', 'Persian (fa)'],
]

const SOURCE_TYPES: Array<[string, string]> = [
  ['website', 'Website page'],
  ['sitemap', 'XML Sitemap'],
  ['rss', 'RSS / Atom feed'],
  ['pdf', 'PDF document'],
  ['youtube_channel', 'YouTube channel'],
  ['youtube_video', 'YouTube video'],
]

const BASES = [
  ['user_owned_content', 'Content we own'],
  ['public_domain', 'Public domain'],
  ['license_allows_rag', 'Licence allows AI use'],
  ['written_permission', 'Written permission'],
]

const TRUST_TIERS = [
  ['candidate', 'Candidate'],
  ['reviewed', 'Reviewed'],
  ['official', 'Official'],
]

const VERIFICATION_STATUSES = [
  ['unverified', 'Unverified'],
  ['verified', 'Verified'],
  ['rejected', 'Rejected'],
]

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const reload = useCallback(() => {
    setLoading(true)
    setError('')
    fn().then(setData).catch((e) => setError(msg(e))).finally(() => setLoading(false))
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(reload, [reload])
  return { data, error, loading, reload }
}

const Err = ({ text }: { text: string }) =>
  text ? (
    <div className="notice notice-error" role="alert">
      <Icon name="alert" size={18} />
      <div className="notice-body">{text}</div>
    </div>
  ) : null

const Loading = () => <div className="skeleton" style={{ height: 96 }} aria-busy="true" />

function Overview({ api }: { api: Api }) {
  const { data, error, loading, reload } = useLoad<Stats>(() => api.stats(), [api])
  if (loading) return <Loading />
  if (error || !data) return <Err text={error} />
  const k = data.knowledge
  const flag = (ok: boolean, on: string, off: string) => <span className={`badge ${ok ? 'badge-ok' : 'badge-gold'}`}>{ok ? on : off}</span>
  return (
    <div className="stack">
      <div className="stats">
        <div className="stat"><b>{k?.counts.pending ?? '—'}</b><span>Pending review</span></div>
        <div className="stat"><b>{k?.counts.approved ?? '—'}</b><span>Approved chunks</span></div>
        <div className="stat"><b>{k?.counts.rejected ?? '—'}</b><span>Rejected</span></div>
        <div className="stat"><b>{k?.counts.archived ?? 0}</b><span>Archived</span></div>
        <div className="stat"><b>{k?.sources_approved ?? '—'}</b><span>Approved sources</span></div>
      </div>
      <Err text={data.knowledge_error ? `Knowledge store: ${data.knowledge_error}` : ''} />
      <div className="card admin-card">
        <h3>System</h3>
        <ul className="kv">
          <li><span>Firebase Admin</span>{flag(data.config.firebase_admin, 'Connected', 'Not configured')}</li>
          <li><span>Administrators</span>{flag(data.config.admins_configured > 0, `${data.config.admins_configured} configured`, 'None')}</li>
          <li><span>Gemini answers</span>{flag(data.config.gemini, 'Key present', 'No key')}</li>
          <li><span>Semantic search</span>{flag(data.config.embeddings, 'Enabled', 'Lexical only')}</li>
          <li><span>Source ingestion</span>{flag(data.config.independent_ingestion, 'Independent engine ready', 'Unavailable')}</li>
          <li><span>Content-Security-Policy</span><span className="badge">{data.config.csp_mode}</span></li>
        </ul>
        <p className="hint">“Key present” means the server has a value; it does not prove the service is reachable.</p>
      </div>
      <button className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={reload}>
        <Icon name="refresh" size={16} /> Refresh
      </button>
    </div>
  )
}

const TRANSLATION_TARGETS: Array<['en' | 'kn' | 'ur' | 'roman-ur', string]> = [
  ['en', 'English (en)'],
  ['kn', 'Kannada (kn)'],
  ['ur', 'Urdu (ur)'],
  ['roman-ur', 'Roman Urdu (roman-ur)'],
]

const SOURCE_VIEWS: Array<[string, string]> = [
  ['all', 'All'],
  ['unverified', 'Unverified'],
  ['verified', 'Verified'],
  ['disabled', 'Disabled'],
  ['archived', 'Archived'],
  ['restricted_rights', 'Restricted rights'],
  ['extraction_errors', 'Extraction errors'],
  ['needs_reverification', 'Needs re-verification'],
]

function qualityBadgeClass(status?: string) {
  if (status === 'Good') return 'badge-ok'
  if (status === 'Needs Review') return 'badge-blue'
  if (status === 'Warning') return 'badge-gold'
  if (status === 'Failed') return 'badge-danger'
  return ''
}

function emptyChecklist(): VerificationChecklist {
  return {
    domain_ownership: false,
    content_authenticity: false,
    claimed_authority: false,
    legal_indexability: false,
    category_appropriateness: false,
    notes: '',
  }
}

function SourceManager({
  api,
  prefill,
  onChanged,
}: {
  api: Api
  prefill?: { category?: string | null; authority?: string | null } | null
  onChanged?: () => void
}) {
  const [sourceView, setSourceView] = useState<string>('all')
  const [filterCategory, setFilterCategory] = useState('')
  const { data, error, loading, reload } = useLoad<{ intel: SourcesIntelligenceResponse; candidates: CandidateSource[] }>(
    async () => {
      const [intel, srcRes] = await Promise.all([api.sourcesIntelligence(), api.sources(true)])
      return { intel, candidates: srcRes.candidates || [] }
    },
    [api],
  )
  const jobsLoad = useLoad(() => api.jobs(), [api])

  const [title, setTitle] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [sourceType, setSourceType] = useState('website')
  const [category, setCategory] = useState(prefill?.category || 'alipur')
  const [subcategory, setSubcategory] = useState('')
  const [authority, setAuthority] = useState(prefill?.authority || 'sistani')
  const [rightsBasis, setRightsBasis] = useState('')
  const [maxPages, setMaxPages] = useState(10)
  const [maxDepth, setMaxDepth] = useState(2)
  const [verificationStatus, setVerificationStatus] = useState('unverified')
  const [trustTier, setTrustTier] = useState('candidate')
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    if (prefill?.category) setCategory(prefill.category)
    if (prefill?.authority) setAuthority(prefill.authority)
  }, [prefill])

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editPatch, setEditPatch] = useState<Record<string, unknown>>({})
  const [verifyingId, setVerifyingId] = useState<string | null>(null)
  const [verifyChecklist, setVerifyChecklist] = useState<VerificationChecklist>(emptyChecklist)
  const [verifyRestriction, setVerifyRestriction] = useState<'none' | 'conditional' | 'restricted'>('none')
  const [verifyReverifyDays, setVerifyReverifyDays] = useState(180)
  const [verifyTrustTier, setVerifyTrustTier] = useState('reviewed')
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [historyData, setHistoryData] = useState<{ source: SourceRecord; jobs: IngestionJob[]; documents: DocumentRecord[] } | null>(null)

  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  const allItems = data?.intel.items || []
  const viewCounts = data?.intel.view_counts || {}

  const sources = useMemo(() => {
    return allItems.filter((s) => {
      if (filterCategory && s.category !== filterCategory) return false
      if (sourceView === 'all') return s.verification_status !== 'archived'
      return Boolean(s.intelligence?.view_tags?.includes(sourceView))
    })
  }, [allItems, filterCategory, sourceView])

  const unregisteredCandidates = useMemo(() => {
    const existingIds = new Set(allItems.map((s) => s.source_id))
    return (data?.candidates || []).filter((c) => !existingIds.has(c.source_id))
  }, [allItems, data])

  const addSource = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      const payload: Record<string, unknown> = {
        title,
        base_url: baseUrl,
        source_type: sourceType,
        category,
        subcategory: subcategory || null,
        authority: category === 'marja' ? authority : null,
        rights_basis: rightsBasis || null,
        verification_status: verificationStatus,
        trust_tier: trustTier,
        enabled,
        crawl_policy: { max_pages: maxPages, max_depth: maxDepth, respect_robots: true, rate_limit_ms: 1200 },
      }
      const r = await api.createSource(payload)
      setNotice(`Registered "${r.source.title}" (${r.source.domain}).`)
      setTitle('')
      setBaseUrl('')
      setSubcategory('')
      reload()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const registerCandidate = async (candidate: CandidateSource) => {
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      await api.createSource({ candidate_id: candidate.source_id })
      setNotice(`Added unverified candidate "${candidate.title}". Review and enable it before crawling.`)
      reload()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const toggleEnabled = async (source: SourceRecord) => {
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      const r = await api.updateSource(source.source_id, { enabled: !source.enabled }, source)
      setNotice(`${r.source.title} is now ${r.source.enabled ? 'enabled' : 'disabled'}.`)
      reload()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const saveEdit = async (source: SourceRecord) => {
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      const r = await api.updateSource(source.source_id, editPatch, source)
      setNotice(`Updated "${r.source.title}".`)
      setEditingId(null)
      setEditPatch({})
      reload()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const triggerIngest = async (source: SourceRecord, testIngest: boolean) => {
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      const targetMaxPages = testIngest ? 2 : source.crawl_policy?.max_pages ?? 10
      const r = await api.ingestSource(source, { test_ingest: testIngest, max_pages: targetMaxPages })
      const j = r.job
      const discovered = j?.urls_discovered ?? r.ingestion.urls_discovered ?? 0
      const queued = j?.urls_queued ?? r.ingestion.urls_queued ?? j?.urls_fetched ?? 0
      const fetched = j?.urls_fetched ?? r.ingestion.urls_fetched ?? r.ingestion.received ?? 0
      const extracted = j?.pages_extracted ?? r.ingestion.pages_extracted ?? fetched
      const docsCreated = j?.documents_created ?? r.ingestion.documents_created ?? 0
      const docsSkipped = j?.documents_skipped ?? r.ingestion.documents_skipped ?? 0
      const dupes = j?.duplicate_documents ?? r.ingestion.duplicate_documents ?? 0
      const failed = j?.failed_urls ?? r.ingestion.failed_urls ?? (j?.errors?.length || 0)
      setNotice(
        `${testIngest ? 'Test ingest (max 2 pages)' : `Full ingest (limit ${targetMaxPages} pages)`} for "${source.title}": ` +
        `discovered ${discovered}, queued ${queued}, fetched ${fetched}, extracted ${extracted} · ` +
        `docs created ${docsCreated} (skipped ${docsSkipped}, duplicates ${dupes}), failed ${failed} · ` +
        `chunks +${r.ingestion.chunks_written} pending review (${r.ingestion.chunks_skipped_existing} existing skipped).`,
      )
      reload()
      jobsLoad.reload()
      onChanged?.()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const openHistory = async (sourceId: string) => {
    if (historyId === sourceId) {
      setHistoryId(null)
      return
    }
    setBusy(true)
    setErr('')
    try {
      const h = await api.sourceHistory(sourceId)
      setHistoryData(h)
      setHistoryId(sourceId)
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const archiveSrc = async (source: SourceRecord) => {
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      await api.archiveSource(source.source_id)
      setNotice(`Archived "${source.title}". Extracted documents remain preserved.`)
      reload()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const deleteSrc = async (source: SourceRecord) => {
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      await api.deleteSource(source.source_id, false)
      setNotice(`Deleted "${source.title}".`)
      reload()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  const openVerify = (src: SourceRecord) => {
    if (verifyingId === src.source_id) {
      setVerifyingId(null)
      return
    }
    setVerifyingId(src.source_id)
    setVerifyChecklist(
      src.verification_checklist
        ? { ...src.verification_checklist, notes: src.verification_checklist.notes || '' }
        : emptyChecklist(),
    )
    setVerifyRestriction((src.rights_restriction as 'none' | 'conditional' | 'restricted') || 'none')
    setVerifyReverifyDays(180)
    setVerifyTrustTier(src.trust_tier === 'candidate' ? 'reviewed' : src.trust_tier || 'reviewed')
  }

  const submitVerify = async (src: SourceRecord, targetStatus: 'verified' | 'rejected' | 'unverified') => {
    setBusy(true)
    setErr('')
    setNotice('')
    try {
      const r = await api.verifySource(
        src.source_id,
        {
          verification_status: targetStatus,
          trust_tier: verifyTrustTier,
          rights_restriction: verifyRestriction,
          reverify_after_days: verifyReverifyDays,
          verification_checklist: verifyChecklist,
        },
        src,
      )
      setNotice(
        `Source "${r.source.title}" marked ${r.source.verification_status}. Extracted documents still require individual review before indexing.`,
      )
      setVerifyingId(null)
      reload()
      onChanged?.()
    } catch (ex) {
      setErr(msg(ex))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="stats">
        <div className="stat"><b>{allItems.length}</b><span>Registered sources</span></div>
        <div className="stat"><b>{viewCounts.verified ?? 0}</b><span>Verified sources</span></div>
        <div className="stat"><b>{viewCounts.extraction_errors ?? 0}</b><span>Extraction errors</span></div>
        <div className="stat"><b>{viewCounts.needs_reverification ?? 0}</b><span>Needs re-verification</span></div>
        <div className="stat"><b>{unregisteredCandidates.length}</b><span>Unregistered presets</span></div>
      </div>

      <Err text={error || err} />
      {notice && (
        <div className="notice notice-ok" role="status">
          <Icon name="checkCircle" size={18} />
          <div className="notice-body">{notice}</div>
        </div>
      )}

      <form className="card admin-card stack" onSubmit={addSource}>
        <h3>Register a new source</h3>
        <div className="admin-grid-2">
          <div className="field">
            <label htmlFor="s-title">Title</label>
            <input id="s-title" className="input" placeholder="e.g. Alipur Community Archive" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="s-url">Base URL (HTTPS)</label>
            <input id="s-url" className="input" placeholder="https://example.org/..." value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="s-type">Source type</label>
            <select id="s-type" className="select" value={sourceType} onChange={(e) => setSourceType(e.target.value)}>
              {SOURCE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="s-cat">Category</label>
            <select id="s-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          {category === 'marja' && (
            <div className="field">
              <label htmlFor="s-auth">Marja authority (strictly isolated)</label>
              <select id="s-auth" className="select" value={authority} onChange={(e) => setAuthority(e.target.value)}>
                {AUTHORITIES.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="s-sub">Subcategory (optional)</label>
            <input id="s-sub" className="input" placeholder="e.g. village_history, rulings" value={subcategory} onChange={(e) => setSubcategory(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="s-rights">Rights basis (optional)</label>
            <select id="s-rights" className="select" value={rightsBasis} onChange={(e) => setRightsBasis(e.target.value)}>
              <option value="">Undecided / set during review</option>
              {BASES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="s-max">Max pages per run (1–20)</label>
            <input id="s-max" className="input" type="number" min={1} max={20} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value) || 10)} />
          </div>
          <div className="field">
            <label htmlFor="s-depth">Crawl depth (1–3)</label>
            <input id="s-depth" className="input" type="number" min={1} max={3} value={maxDepth} onChange={(e) => setMaxDepth(Number(e.target.value) || 2)} />
          </div>
          <div className="field">
            <label htmlFor="s-ver">Verification status</label>
            <select id="s-ver" className="select" value={verificationStatus} onChange={(e) => setVerificationStatus(e.target.value)}>
              {VERIFICATION_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="s-tier">Trust tier</label>
            <select id="s-tier" className="select" value={trustTier} onChange={(e) => setTrustTier(e.target.value)}>
              {TRUST_TIERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </div>
        <label className="admin-actions" style={{ fontSize: '0.9rem' }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>Enable scheduled/manual full ingestion immediately (leave unchecked for unverified candidates)</span>
        </label>
        <div className="admin-actions">
          <button className="btn btn-primary" disabled={busy}>Register source</button>
        </div>
      </form>

      {unregisteredCandidates.length > 0 && (
        <div className="card admin-card stack">
          <h3>Candidate source presets (unverified — review before enabling)</h3>
          <ul className="kv">
            {unregisteredCandidates.map((c) => (
              <li key={c.source_id}>
                <div>
                  <b>{c.title}</b>
                  <div className="hint">{c.base_url} · {c.category}{c.authority ? ` (${c.authority})` : ''}</div>
                </div>
                <button className="btn btn-sm" disabled={busy} onClick={() => void registerCandidate(c)}>
                  Register candidate
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <h3>Registered sources ({sources.length})</h3>
          <div className="admin-actions">
            <select className="select select-sm" aria-label="Filter by category" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
              <option value="">All categories</option>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <button className="btn btn-sm" onClick={reload}><Icon name="refresh" size={16} /></button>
          </div>
        </div>

        <div className="admin-subtabs" role="tablist" aria-label="Source intelligence views">
          {SOURCE_VIEWS.map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={`btn btn-sm ${sourceView === v ? 'btn-primary' : ''}`}
              onClick={() => setSourceView(v)}
            >
              {label} ({viewCounts[v] ?? 0})
            </button>
          ))}
        </div>

        {loading && <Loading />}
        {!loading && sources.length === 0 && <p className="hint">No registered sources match the current view or category filter.</p>}

        {sources.map((src) => {
          const isEditing = editingId === src.source_id
          const isVerifying = verifyingId === src.source_id
          const isHist = historyId === src.source_id
          const intel = src.intelligence
          return (
            <article className="card admin-card" key={src.source_id} style={{ background: 'var(--surface-2)' }}>
              <div className="review-head">
                <div className="grow">
                  <b>{src.title}</b>
                  <small>
                    {[
                      src.source_type,
                      src.category,
                      src.authority ? `Marja: ${src.authority}` : null,
                      src.rights_basis ? `Rights: ${src.rights_basis}` : null,
                      `Policy: max ${src.crawl_policy?.max_pages ?? 10} pages, depth ${src.crawl_policy?.max_depth ?? 2}`,
                      src.last_crawled_at ? `last run ${new Date(src.last_crawled_at).toLocaleString()}` : 'never crawled',
                    ].filter(Boolean).join(' · ')}
                  </small>
                  <a className="text-link" href={src.base_url} target="_blank" rel="noopener noreferrer">{src.base_url}</a>
                  {intel && (
                    <small className="hint" style={{ display: 'block', marginTop: 4 }}>
                      {[
                        `Docs: ${intel.total_documents} total`,
                        `Approved docs: ${intel.approved_documents}`,
                        `Pending review: ${intel.pending_documents} doc(s)${typeof intel.pending_chunks === 'number' ? ` / ${intel.pending_chunks} chunk(s)` : ''}`,
                        `Published chunks: ${intel.published_chunks ?? 0}`,
                      ].join(' · ')}
                    </small>
                  )}
                  {intel?.latest_job && (
                    <small className="hint" style={{ display: 'block', marginTop: 2 }}>
                      Latest run ({intel.latest_job.run_mode === 'test_ingest' ? 'Test Ingest — bounded smoke test' : 'Full Ingest'}):{' '}
                      URLs discovered {intel.latest_job.urls_discovered} · queued {intel.latest_job.urls_queued} · fetched {intel.latest_job.urls_fetched} · extracted {intel.latest_job.pages_extracted} ·{' '}
                      docs created {intel.latest_job.documents_created} · skipped {intel.latest_job.documents_skipped} · duplicates {intel.latest_job.duplicate_documents} · failed {intel.latest_job.failed_urls}
                    </small>
                  )}
                  {src.verified_at && (
                    <small>
                      Verified {new Date(src.verified_at).toLocaleDateString()}
                      {src.reverify_after ? ` · re-verify due ${new Date(src.reverify_after).toLocaleDateString()}` : ''}
                    </small>
                  )}
                  {(src.last_error_message || intel?.latest_errors?.length) && (
                    <small style={{ color: 'var(--danger, #c62828)' }}>
                      Error: {src.last_error_code ? `[${src.last_error_code}] ` : ''}{src.last_error_message || intel?.latest_errors?.[0]?.error}
                    </small>
                  )}
                  <div className="admin-meta-row">
                    <span className={`badge ${src.verification_status === 'verified' ? 'badge-ok' : src.verification_status === 'rejected' ? 'badge-danger' : 'badge-gold'}`}>
                      {src.verification_status}
                    </span>
                    <span className="badge">{src.trust_tier}</span>
                    <span className={`badge ${src.enabled ? 'badge-blue' : ''}`}>{src.enabled ? 'Enabled' : 'Disabled'}</span>
                    {intel?.has_restricted_rights && <span className="badge badge-gold">Rights: {src.rights_restriction}</span>}
                    {intel?.has_extraction_errors && <span className="badge badge-danger">Extraction errors</span>}
                    {intel?.needs_reverification && <span className="badge badge-gold">Re-verify due</span>}
                  </div>
                </div>
              </div>

              <div className="admin-actions">
                <button className="btn btn-sm" disabled={busy || src.verification_status === 'archived'} onClick={() => openVerify(src)}>
                  {isVerifying ? 'Close checklist' : 'Verify checklist'}
                </button>
                <button className="btn btn-sm" disabled={busy || src.verification_status === 'archived'} onClick={() => void toggleEnabled(src)}>
                  {src.enabled ? 'Disable' : 'Enable'}
                </button>
                <button
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => {
                    if (isEditing) {
                      setEditingId(null)
                      setEditPatch({})
                    } else {
                      setEditingId(src.source_id)
                      setEditPatch({
                        title: src.title,
                        category: src.category,
                        authority: src.authority || 'sistani',
                        source_type: src.source_type,
                        verification_status: src.verification_status,
                        trust_tier: src.trust_tier,
                        rights_basis: src.rights_basis || '',
                        crawl_policy: src.crawl_policy,
                      })
                    }
                  }}
                >
                  {isEditing ? 'Cancel edit' : 'Edit'}
                </button>
                <button className="btn btn-sm" disabled={busy || src.verification_status === 'archived'} onClick={() => void triggerIngest(src, true)}>
                  Test ingest (max 2)
                </button>
                <button className="btn btn-primary btn-sm" disabled={busy || !src.enabled || src.verification_status === 'archived'} onClick={() => void triggerIngest(src, false)}>
                  Ingest source
                </button>
                <button className="btn btn-sm" disabled={busy} onClick={() => void openHistory(src.source_id)}>
                  {isHist ? 'Hide history' : 'History'}
                </button>
                {src.verification_status !== 'archived' && (
                  <button className="btn btn-sm" disabled={busy} onClick={() => void archiveSrc(src)}>Archive</button>
                )}
                <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => void deleteSrc(src)}>Delete</button>
              </div>

              {isVerifying && (
                <div className="preview stack">
                  <b>Source verification checklist (separate from document &amp; chunk approval)</b>
                  <label className="admin-actions">
                    <input
                      type="checkbox"
                      checked={verifyChecklist.domain_ownership}
                      onChange={(e) => setVerifyChecklist({ ...verifyChecklist, domain_ownership: e.target.checked })}
                    />
                    <span>1. Domain ownership verified (official organization/domain matches publisher)</span>
                  </label>
                  <label className="admin-actions">
                    <input
                      type="checkbox"
                      checked={verifyChecklist.content_authenticity}
                      onChange={(e) => setVerifyChecklist({ ...verifyChecklist, content_authenticity: e.target.checked })}
                    />
                    <span>2. Content authenticity checked (reliable, non-mirrored primary material)</span>
                  </label>
                  <label className="admin-actions">
                    <input
                      type="checkbox"
                      checked={verifyChecklist.claimed_authority}
                      onChange={(e) => setVerifyChecklist({ ...verifyChecklist, claimed_authority: e.target.checked })}
                    />
                    <span>3. Claimed Marja or institutional authority matches domain &amp; works</span>
                  </label>
                  <label className="admin-actions">
                    <input
                      type="checkbox"
                      checked={verifyChecklist.legal_indexability}
                      onChange={(e) => setVerifyChecklist({ ...verifyChecklist, legal_indexability: e.target.checked })}
                    />
                    <span>4. Legal &amp; rights basis allows extraction and citation</span>
                  </label>
                  <label className="admin-actions">
                    <input
                      type="checkbox"
                      checked={verifyChecklist.category_appropriateness}
                      onChange={(e) => setVerifyChecklist({ ...verifyChecklist, category_appropriateness: e.target.checked })}
                    />
                    <span>5. Assigned category and strict Marja isolation are accurate</span>
                  </label>
                  <div className="admin-grid-2">
                    <div className="field">
                      <label>Trust tier</label>
                      <select className="select select-sm" value={verifyTrustTier} onChange={(e) => setVerifyTrustTier(e.target.value)}>
                        {TRUST_TIERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                    <div className="field">
                      <label>Rights restriction</label>
                      <select className="select select-sm" value={verifyRestriction} onChange={(e) => setVerifyRestriction(e.target.value as 'none' | 'conditional' | 'restricted')}>
                        <option value="none">Unrestricted</option>
                        <option value="conditional">Conditional / attribution strict</option>
                        <option value="restricted">Restricted rights</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Re-verification cycle (days)</label>
                      <input className="input" type="number" min={7} max={730} value={verifyReverifyDays} onChange={(e) => setVerifyReverifyDays(Number(e.target.value) || 180)} />
                    </div>
                    <div className="field">
                      <label>Verification note</label>
                      <input className="input" value={verifyChecklist.notes || ''} onChange={(e) => setVerifyChecklist({ ...verifyChecklist, notes: e.target.value })} placeholder="Reviewer notes..." />
                    </div>
                  </div>
                  <div className="admin-actions">
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void submitVerify(src, 'verified')}>
                      Mark verified
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void submitVerify(src, 'rejected')}>
                      Reject source
                    </button>
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void submitVerify(src, 'unverified')}>
                      Reset unverified
                    </button>
                  </div>
                </div>
              )}

              {isEditing && (
                <div className="stack" style={{ paddingTop: 8 }}>
                  <div className="admin-grid-2">
                    <div className="field">
                      <label>Title</label>
                      <input className="input" value={String(editPatch.title || '')} onChange={(e) => setEditPatch({ ...editPatch, title: e.target.value })} />
                    </div>
                    <div className="field">
                      <label>Source type</label>
                      <select className="select" value={String(editPatch.source_type || 'website')} onChange={(e) => setEditPatch({ ...editPatch, source_type: e.target.value })}>
                        {SOURCE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                    <div className="field">
                      <label>Category</label>
                      <select className="select" value={String(editPatch.category || 'general')} onChange={(e) => setEditPatch({ ...editPatch, category: e.target.value })}>
                        {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                    {editPatch.category === 'marja' && (
                      <div className="field">
                        <label>Marja authority</label>
                        <select className="select" value={String(editPatch.authority || 'sistani')} onChange={(e) => setEditPatch({ ...editPatch, authority: e.target.value })}>
                          {AUTHORITIES.map((a) => <option key={a} value={a}>{a}</option>)}
                        </select>
                      </div>
                    )}
                    <div className="field">
                      <label>Verification</label>
                      <select className="select" value={String(editPatch.verification_status || 'unverified')} onChange={(e) => setEditPatch({ ...editPatch, verification_status: e.target.value })}>
                        {VERIFICATION_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                    <div className="field">
                      <label>Trust tier</label>
                      <select className="select" value={String(editPatch.trust_tier || 'candidate')} onChange={(e) => setEditPatch({ ...editPatch, trust_tier: e.target.value })}>
                        {TRUST_TIERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                    <div className="field">
                      <label>Rights basis</label>
                      <select className="select" value={String(editPatch.rights_basis || '')} onChange={(e) => setEditPatch({ ...editPatch, rights_basis: e.target.value || null })}>
                        <option value="">None</option>
                        {BASES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                    <div className="field">
                      <label>Max pages per full ingest (1–20)</label>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={20}
                        value={Number((editPatch.crawl_policy as Record<string, unknown> | undefined)?.max_pages ?? 10)}
                        onChange={(e) =>
                          setEditPatch({
                            ...editPatch,
                            crawl_policy: {
                              ...((editPatch.crawl_policy as Record<string, unknown> | undefined) || {}),
                              max_pages: Math.max(1, Math.min(20, Number(e.target.value) || 10)),
                            },
                          })
                        }
                      />
                    </div>
                    <div className="field">
                      <label>Crawl depth (1–3)</label>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={3}
                        value={Number((editPatch.crawl_policy as Record<string, unknown> | undefined)?.max_depth ?? 2)}
                        onChange={(e) =>
                          setEditPatch({
                            ...editPatch,
                            crawl_policy: {
                              ...((editPatch.crawl_policy as Record<string, unknown> | undefined) || {}),
                              max_depth: Math.max(1, Math.min(3, Number(e.target.value) || 2)),
                            },
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className="admin-actions">
                    <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void saveEdit(src)}>Save source</button>
                  </div>
                </div>
              )}

              {isHist && historyData && historyData.source.source_id === src.source_id && (
                <div className="preview">
                  <b>Recent ingestion jobs ({historyData.jobs.length})</b>
                  {historyData.jobs.length === 0 && <span className="hint">No ingestion jobs recorded yet.</span>}
                  {historyData.jobs.map((j) => {
                    const modeLabel = (j.run_mode || (j.trigger === 'test_ingest' ? 'test_ingest' : 'full_ingest')) === 'test_ingest' ? 'Test Ingest' : 'Full Ingest'
                    return (
                      <div key={j.job_id}>
                        {new Date(j.started_at).toLocaleString()} · {modeLabel} ({j.trigger}) · <b>{j.status}</b> — discovered {j.urls_discovered}, queued {j.urls_queued ?? j.urls_fetched}, fetched {j.urls_fetched}, extracted {j.pages_extracted ?? j.urls_fetched}, docs created {j.documents_created}, skipped {j.documents_skipped ?? 0}, duplicates {j.duplicate_documents ?? 0}, failed {j.failed_urls ?? (j.errors?.length || 0)}, chunks +{j.chunks_created} (skipped {j.chunks_skipped})
                        {j.errors?.length > 0 && <div className="hint">Failed URLs: {j.errors.map((er) => `${er.url || ''} (${er.error || er.code})`).join('; ')}</div>}
                      </div>
                    )
                  })}
                  <b>Extracted documents ({historyData.documents.length})</b>
                  {historyData.documents.length === 0 && <span className="hint">No extracted documents yet.</span>}
                  {historyData.documents.map((d) => (
                    <div key={d.document_id}>
                      <b>{d.title}</b> — {d.review_status} · <a className="text-link" href={d.original_url} target="_blank" rel="noopener noreferrer">{d.original_url}</a>
                    </div>
                  ))}
                </div>
              )}
            </article>
          )
        })}
      </div>

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <h3>Recent ingestion jobs</h3>
          <button className="btn btn-sm" onClick={jobsLoad.reload}><Icon name="refresh" size={16} /></button>
        </div>
        {jobsLoad.loading && <Loading />}
        {jobsLoad.data && jobsLoad.data.jobs.length === 0 && <p className="hint">No ingestion jobs recorded yet.</p>}
        {jobsLoad.data && jobsLoad.data.jobs.length > 0 && (
          <ul className="kv">
            {jobsLoad.data.jobs.slice(0, 15).map((j) => {
              const modeLabel = (j.run_mode || (j.trigger === 'test_ingest' ? 'test_ingest' : 'full_ingest')) === 'test_ingest'
                ? `Test Ingest (limit ${j.max_pages_limit ?? 2})`
                : `Full Ingest (limit ${j.max_pages_limit ?? 10})`
              return (
                <li key={j.job_id}>
                  <span>
                    {new Date(j.started_at).toLocaleString()} · {modeLabel} · source {j.source_id.slice(0, 10)}…
                    <br />
                    <small className="hint">
                      Discovered {j.urls_discovered} · queued {j.urls_queued ?? j.urls_fetched} · fetched {j.urls_fetched} · extracted {j.pages_extracted ?? j.urls_fetched} · docs created {j.documents_created} · skipped {j.documents_skipped ?? 0} · duplicates {j.duplicate_documents ?? 0} · failed {j.failed_urls ?? (j.errors?.length || 0)} · chunks +{j.chunks_created}
                    </small>
                  </span>
                  <span className={`badge ${j.status === 'completed' ? 'badge-ok' : j.status === 'partial' ? 'badge-gold' : 'badge-danger'}`}>{j.status}</span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

function ReviewList({ api, mode, onChanged }: { api: Api; mode: 'queue' | 'library'; onChanged?: () => void }) {
  const [libraryStatus, setLibraryStatus] = useState<'approved' | 'archived' | 'rejected'>('approved')
  const [filterCat, setFilterCat] = useState('')
  const [filterAuth, setFilterAuth] = useState('')
  const [filterLang, setFilterLang] = useState('')
  const [filterQual, setFilterQual] = useState('')
  const [filterExt, setFilterExt] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const status = mode === 'queue' ? 'pending' : libraryStatus

  const { data, error, loading, reload } = useLoad(
    () =>
      api.review(status, {
        category: filterCat || undefined,
        authority: filterAuth || undefined,
        language: filterLang || undefined,
        quality_status: filterQual || undefined,
        extraction_status: filterExt || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      }),
    [api, status, filterCat, filterAuth, filterLang, filterQual, filterExt, dateFrom, dateTo],
  )
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [basis, setBasis] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [editingGroup, setEditingGroup] = useState<string | null>(null)
  const [metaForm, setMetaForm] = useState({ title: '', category: 'general', authority: '', language: '', source_name: '', rights_basis: '' })
  const [transTarget, setTransTarget] = useState<'en' | 'kn' | 'ur' | 'roman-ur'>('kn')
  const [transDrafts, setTransDrafts] = useState<Record<string, string>>({})

  useEffect(() => {
    setPicked(new Set())
    setResult('')
    setEditingGroup(null)
  }, [status])

  const groups = useMemo(() => {
    const m = new Map<string, Review[]>()
    for (const r of data?.items || []) m.set(r.source_hash, [...(m.get(r.source_hash) || []), r])
    return [...m.values()].map((g) => g.sort((a, b) => a.chunk_index - b.chunk_index))
  }, [data])

  const toggle = (ids: string[], on: boolean) =>
    setPicked((p) => {
      const n = new Set(p)
      ids.forEach((i) => (on ? n.add(i) : n.delete(i)))
      return n
    })

  const act = async (to: 'approved' | 'rejected' | 'pending' | 'archived') => {
    if (!picked.size) return
    if (to === 'approved' && !basis) {
      setResult('Choose the rights basis before approving.')
      return
    }
    setBusy(true)
    setResult('')
    try {
      const r = await api.bulk([...picked], to, basis || undefined, note || undefined)
      setResult(`${r.updated} updated${r.failed.length ? `, ${r.failed.length} failed: ${r.failed[0].error}` : ''}.`)
      setPicked(new Set())
      reload()
      onChanged?.()
    } catch (e) {
      setResult(msg(e))
    } finally {
      setBusy(false)
    }
  }

  const saveGroupMeta = async (group: Review[]) => {
    setBusy(true)
    setResult('')
    try {
      for (const chunk of group) {
        await api.editReviewMetadata(chunk.id, {
          title: metaForm.title,
          category: metaForm.category,
          authority: metaForm.category === 'marja' ? metaForm.authority || 'sistani' : null,
          language: metaForm.language || null,
          source_name: metaForm.source_name || null,
          ...(metaForm.rights_basis ? { rights_basis: metaForm.rights_basis } : {}),
        })
      }
      setEditingGroup(null)
      setResult(`Updated metadata on ${group.length} chunk(s).`)
      reload()
      onChanged?.()
    } catch (e) {
      setResult(msg(e))
    } finally {
      setBusy(false)
    }
  }

  const reprocessGroup = async (first: Review) => {
    if (!first.document_id && !first.source_url) return
    setBusy(true)
    setResult('')
    try {
      if (first.document_id) {
        const r = await api.reprocessDocument(first.document_id, {
          document_id: first.document_id,
          source_id: first.source_id || '',
          original_url: first.source_url || '',
          category: first.category,
          authority: first.authority,
          document_metadata: { source_type: first.source_type || 'website' },
        })
        setResult(`Reprocessed: ${r.ingestion.chunks_written} new chunk(s), ${r.ingestion.chunks_skipped_existing} unchanged.`)
      } else if (first.source_url) {
        const r = await api.ingest({
          url: first.source_url,
          source_type: first.source_type || 'website',
          category: first.category,
          authority: first.authority,
        })
        setResult(`Reprocessed: ${r.ingestion.chunks_written} new chunk(s), ${r.ingestion.chunks_skipped_existing} unchanged.`)
      }
      reload()
      onChanged?.()
    } catch (e) {
      setResult(msg(e))
    } finally {
      setBusy(false)
    }
  }

  const generateTranslation = async (chunk: Review) => {
    setBusy(true)
    setResult('')
    try {
      const r = await api.translateChunk({
        id: chunk.id,
        text: chunk.content,
        target_language: transTarget,
        original_language: chunk.original_language || chunk.language || null,
        category: chunk.category,
        authority: chunk.authority,
      })
      setResult(`Draft ${transTarget} translation generated and marked "needs_review" (original untouched).`)
      if (r.translation?.text) {
        setTransDrafts((d) => ({ ...d, [`${chunk.id}:${transTarget}`]: r.translation.text }))
      }
      reload()
    } catch (e) {
      setResult(msg(e))
    } finally {
      setBusy(false)
    }
  }

  const updateTranslation = async (chunk: Review, lang: 'en' | 'kn' | 'ur' | 'roman-ur', nextStatus: 'approved' | 'rejected') => {
    setBusy(true)
    setResult('')
    try {
      const editedText = transDrafts[`${chunk.id}:${lang}`]
      await api.reviewTranslation(
        chunk.id,
        {
          target_language: lang,
          status: nextStatus,
          ...(editedText ? { edited_text: editedText } : {}),
        },
        chunk.translations || {},
      )
      setResult(`Translation (${lang}) marked ${nextStatus}.`)
      reload()
    } catch (e) {
      setResult(msg(e))
    } finally {
      setBusy(false)
    }
  }

  const markChunkQuality = async (chunk: Review) => {
    setBusy(true)
    setResult('')
    try {
      const issues = Array.isArray(chunk.quality_issues)
        ? chunk.quality_issues.map((x) => (typeof x === 'string' ? { code: x, severity: chunk.quality_status || 'Needs Review', reason: x } : x))
        : []
      await api.markQualityReviewed('chunk', chunk.id, chunk.quality_status || 'Good', issues)
      setResult(`Quality status confirmed for "${chunk.title}".`)
      reload()
    } catch (e) {
      setResult(msg(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <Loading />
  return (
    <div className="stack">
      {mode === 'library' && (
        <div className="admin-subtabs" role="tablist" aria-label="Library status filter">
          {(['approved', 'archived', 'rejected'] as const).map((s) => (
            <button key={s} className={`btn btn-sm ${libraryStatus === s ? 'btn-primary' : ''}`} onClick={() => setLibraryStatus(s)}>
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      )}

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <b>Filter records</b>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setFilterCat(''); setFilterAuth(''); setFilterLang(''); setFilterQual(''); setFilterExt(''); setDateFrom(''); setDateTo('')
            }}
          >
            Reset filters
          </button>
        </div>
        <div className="admin-grid-2">
          <select className="select select-sm" aria-label="Category filter" value={filterCat} onChange={(e) => setFilterCat(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="select select-sm" aria-label="Authority filter" value={filterAuth} onChange={(e) => setFilterAuth(e.target.value)}>
            <option value="">All Marja authorities</option>
            {AUTHORITIES.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select className="select select-sm" aria-label="Language filter" value={filterLang} onChange={(e) => setFilterLang(e.target.value)}>
            <option value="">All languages</option>
            {LANGUAGES.filter(([v]) => v).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="select select-sm" aria-label="Quality filter" value={filterQual} onChange={(e) => setFilterQual(e.target.value)}>
            <option value="">All quality statuses</option>
            <option value="Good">Good</option>
            <option value="Needs Review">Needs Review</option>
            <option value="Warning">Warning</option>
            <option value="Failed">Failed</option>
          </select>
          <select className="select select-sm" aria-label="Extraction status filter" value={filterExt} onChange={(e) => setFilterExt(e.target.value)}>
            <option value="">All extraction statuses</option>
            <option value="extracted">Extracted</option>
            <option value="failed">Failed</option>
            <option value="skipped">Skipped</option>
          </select>
          <div className="admin-actions">
            <input className="input" type="date" aria-label="Date from" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            <input className="input" type="date" aria-label="Date to" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
        </div>
      </div>

      <Err text={error} />
      {!groups.length && !error && (
        <div className="empty">
          <Icon name="checkCircle" size={24} />
          <p>{status === 'pending' ? 'Nothing waiting for review.' : `No ${status} chunks found.`}</p>
        </div>
      )}

      {groups.map((g) => {
        const ids = g.map((c) => c.id)
        const all = ids.every((i) => picked.has(i))
        const first = g[0]
        const isEditing = editingGroup === first.source_hash
        const translations = first.translations ? Object.values(first.translations) : []
        return (
          <article className="card admin-card review" key={first.source_hash}>
            <div className="review-head">
              <label className="check-row">
                <input type="checkbox" checked={all} onChange={(e) => toggle(ids, e.target.checked)} />
                <span className="sr-only">Select all chunks of {first.title}</span>
              </label>
              <div className="grow">
                <b dir="auto">{first.title}</b>
                <small>
                  {[
                    first.category,
                    first.authority ? `Marja: ${first.authority}` : null,
                    first.language ? `Lang: ${first.language}` : null,
                    first.source_name ? `Org: ${first.source_name}` : null,
                    first.published_at ? `Published: ${first.published_at}` : null,
                    first.rights_basis ? `Rights: ${first.rights_basis}` : null,
                    first.source_type || null,
                    `${g.length} chunk${g.length > 1 ? 's' : ''}`,
                  ].filter(Boolean).join(' · ')}
                </small>
                {first.source_url ? (
                  <a className="text-link" href={first.source_url} target="_blank" rel="noopener noreferrer">{first.source_url}</a>
                ) : (
                  <span className="badge badge-danger">No source URL — cannot be approved</span>
                )}
                <div className="admin-meta-row">
                  {first.quality_status && (
                    <span className={`badge ${qualityBadgeClass(first.quality_status)}`}>Quality: {first.quality_status}</span>
                  )}
                  {first.extraction_status && <span className="badge">Extraction: {first.extraction_status}</span>}
                  {translations.length > 0 && <span className="badge badge-blue">{translations.length} translation(s)</span>}
                </div>
              </div>
              <div className="admin-actions">
                <button
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => {
                    if (isEditing) {
                      setEditingGroup(null)
                    } else {
                      setEditingGroup(first.source_hash)
                      setMetaForm({
                        title: first.title,
                        category: first.category || 'general',
                        authority: first.authority || '',
                        language: first.language || '',
                        source_name: first.source_name || '',
                        rights_basis: first.rights_basis || '',
                      })
                    }
                  }}
                >
                  {isEditing ? 'Cancel' : 'Edit meta'}
                </button>
                {first.source_url && (
                  <button className="btn btn-sm" disabled={busy} onClick={() => void reprocessGroup(first)}>
                    Reprocess
                  </button>
                )}
                <button
                  className="icon-btn icon-btn-sm"
                  aria-expanded={open === first.source_hash}
                  aria-label="Inspect content and translations"
                  onClick={() => setOpen(open === first.source_hash ? null : first.source_hash)}
                >
                  <Icon name="chevronDown" size={18} />
                </button>
              </div>
            </div>

            {isEditing && (
              <div className="stack" style={{ paddingTop: 8 }}>
                <div className="admin-grid-2">
                  <div className="field">
                    <label>Title</label>
                    <input className="input" value={metaForm.title} onChange={(e) => setMetaForm({ ...metaForm, title: e.target.value })} />
                  </div>
                  <div className="field">
                    <label>Category</label>
                    <select className="select" value={metaForm.category} onChange={(e) => setMetaForm({ ...metaForm, category: e.target.value })}>
                      {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  {metaForm.category === 'marja' && (
                    <div className="field">
                      <label>Marja authority</label>
                      <select className="select" value={metaForm.authority || 'sistani'} onChange={(e) => setMetaForm({ ...metaForm, authority: e.target.value })}>
                        {AUTHORITIES.map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="field">
                    <label>Language</label>
                    <select className="select" value={metaForm.language} onChange={(e) => setMetaForm({ ...metaForm, language: e.target.value })}>
                      {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>Organization / Publisher</label>
                    <input className="input" value={metaForm.source_name} onChange={(e) => setMetaForm({ ...metaForm, source_name: e.target.value })} />
                  </div>
                  <div className="field">
                    <label>Rights basis</label>
                    <select className="select" value={metaForm.rights_basis} onChange={(e) => setMetaForm({ ...metaForm, rights_basis: e.target.value })}>
                      <option value="">Keep unchanged</option>
                      {BASES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                </div>
                <div className="admin-actions">
                  <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void saveGroupMeta(g)}>Save metadata</button>
                </div>
              </div>
            )}

            {open === first.source_hash && (
              <div className="stack" style={{ paddingTop: 8 }}>
                {Array.isArray(first.quality_issues) && first.quality_issues.length > 0 && (
                  <div className="preview stack">
                    <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
                      <b>Quality diagnostics ({first.quality_status})</b>
                      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void markChunkQuality(first)}>
                        Mark quality reviewed
                      </button>
                    </div>
                    {first.quality_issues.map((qi, idx) => {
                      const label = typeof qi === 'string' ? qi : `${qi.code}: ${qi.reason}`
                      return <small key={idx} className="hint">{label}</small>
                    })}
                  </div>
                )}

                <div className="preview" dir="auto">
                  <b>Original text ({first.original_language || first.language || 'unspecified'}) — strictly preserved</b>
                  {g.map((c) => (
                    <div key={c.id}>
                      {(c.section_heading || c.page_number != null) && (
                        <small className="hint">
                          {[c.page_number != null ? `Page ${c.page_number}` : null, c.section_heading].filter(Boolean).join(' · ')}
                        </small>
                      )}
                      <p>{c.content}</p>
                    </div>
                  ))}
                </div>

                <div className="preview stack">
                  <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
                    <b>Translation governance (separate from original text)</b>
                    <div className="admin-actions">
                      <select
                        className="select select-sm"
                        aria-label="Target translation language"
                        value={transTarget}
                        onChange={(e) => setTransTarget(e.target.value as 'en' | 'kn' | 'ur' | 'roman-ur')}
                      >
                        {TRANSLATION_TARGETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void generateTranslation(first)}>
                        Generate draft translation
                      </button>
                    </div>
                  </div>
                  {translations.length === 0 ? (
                    <small className="hint">No translations generated for this chunk yet.</small>
                  ) : (
                    translations.map((tr) => {
                      const langKey = tr.language as 'en' | 'kn' | 'ur' | 'roman-ur'
                      const draftVal = transDrafts[`${first.id}:${langKey}`] ?? tr.text
                      return (
                        <div className="stack" key={tr.language} style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                          <div className="admin-meta-row">
                            <span className="badge badge-blue">{tr.language}</span>
                            {tr.is_machine_translated && <span className="badge badge-gold">Machine-translated</span>}
                            <span className={`badge ${tr.review_status === 'approved' ? 'badge-ok' : tr.review_status === 'rejected' ? 'badge-danger' : 'badge-gold'}`}>
                              {tr.review_status}
                            </span>
                            {tr.preserved_terms?.length > 0 && <span className="badge">Terms: {tr.preserved_terms.join(', ')}</span>}
                            {tr.uncertain_flags?.map((uf) => (
                              <span className="badge badge-danger" key={uf}>{uf}</span>
                            ))}
                          </div>
                          <textarea
                            className="input"
                            rows={3}
                            dir="auto"
                            value={draftVal}
                            onChange={(e) => setTransDrafts({ ...transDrafts, [`${first.id}:${langKey}`]: e.target.value })}
                          />
                          <div className="admin-actions">
                            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void updateTranslation(first, langKey, 'approved')}>
                              Approve translation
                            </button>
                            <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void updateTranslation(first, langKey, 'rejected')}>
                              Reject translation
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            )}
          </article>
        )
      })}

      {groups.length > 0 && (
        <div className="bulkbar" role="region" aria-label="Bulk actions">
          <span>{picked.size} selected</span>
          {(status === 'pending' || status === 'archived' || status === 'rejected') && (
            <select className="select select-sm" aria-label="Rights basis" value={basis} onChange={(e) => setBasis(e.target.value)}>
              <option value="">Rights basis…</option>
              {BASES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          )}
          <input className="input" style={{ minHeight: 40, maxWidth: 220 }} placeholder="Note (optional)" aria-label="Review note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          {(status === 'pending' || status === 'archived' || status === 'rejected') && (
            <button className="btn btn-primary btn-sm" disabled={busy || !picked.size} onClick={() => void act('approved')}>Approve</button>
          )}
          {status !== 'archived' && (
            <button className="btn btn-sm" disabled={busy || !picked.size} onClick={() => void act('archived')}>Archive</button>
          )}
          {status !== 'rejected' && (
            <button className="btn btn-danger btn-sm" disabled={busy || !picked.size} onClick={() => void act('rejected')}>
              {status === 'approved' ? 'Remove from search' : 'Reject'}
            </button>
          )}
          {result && <span role="status" className="hint">{result}</span>}
        </div>
      )}
    </div>
  )
}

function Import({ api, onChanged }: { api: Api; onChanged?: () => void }) {
  const [type, setType] = useState('website')
  const [category, setCategory] = useState('alipur')
  const [authority, setAuthority] = useState('sistani')
  const [url, setUrl] = useState('')
  const [maxPages, setMaxPages] = useState(3)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [out, setOut] = useState('')
  const [err, setErr] = useState('')

  const multiPage = ['sitemap', 'rss', 'youtube_channel'].includes(type)

  const runPreview = async () => {
    setBusy(true)
    setErr('')
    setOut('')
    setPreview(null)
    try {
      const p = await api.preview({
        source_type: type,
        category,
        ...(category === 'marja' ? { authority } : {}),
        url,
        max_pages: multiPage ? Math.min(3, maxPages) : 1,
      })
      setPreview(p)
    } catch (e2) {
      setErr(msg(e2))
    } finally {
      setBusy(false)
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setOut('')
    setErr('')
    try {
      const body: Record<string, unknown> = {
        source_type: type,
        category,
        url,
        ...(category === 'marja' ? { authority } : {}),
        ...(multiPage ? { max_pages: maxPages } : {}),
      }
      const r = await api.ingest(body)
      setOut(
        `${r.ingestion.chunks_written} new chunk(s) added as pending (${r.ingestion.documents_created ?? 1} doc), ${r.ingestion.chunks_skipped_existing} already existed. They are not searchable until approved.`,
      )
      onChanged?.()
    } catch (e2) {
      setErr(msg(e2))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <form className="card admin-card stack" onSubmit={submit}>
        <h3>Import & extract a source for review</h3>
        <div className="admin-grid-2">
          <div className="field">
            <label htmlFor="i-type">Source type</label>
            <select id="i-type" className="select" value={type} onChange={(e) => { setType(e.target.value); setPreview(null) }}>
              {SOURCE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="i-cat">Category</label>
            <select id="i-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          {category === 'marja' && (
            <div className="field">
              <label htmlFor="i-a">Marja (strictly isolated)</label>
              <select id="i-a" className="select" value={authority} onChange={(e) => setAuthority(e.target.value)}>
                {AUTHORITIES.map((a) => <option key={a}>{a}</option>)}
              </select>
            </div>
          )}
          {multiPage && (
            <div className="field">
              <label htmlFor="i-max">Page / entry limit (1–20)</label>
              <input id="i-max" type="number" min={1} max={20} className="input" value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value) || 3)} />
            </div>
          )}
        </div>
        <div className="field">
          <label htmlFor="i-u">
            {type === 'youtube_video' ? 'Public YouTube video URL or 11-char ID' : type === 'youtube_channel' ? 'Public YouTube channel URL (/channel/UC... or /@handle or Atom feed)' : 'Public HTTPS URL'}
          </label>
          <input id="i-u" className="input" placeholder="https://..." value={url} onChange={(e) => setUrl(e.target.value)} required />
        </div>
        <Err text={err} />
        {out && (
          <div className="notice notice-ok" role="status">
            <Icon name="checkCircle" size={18} />
            <div className="notice-body">{out}</div>
          </div>
        )}
        <div className="admin-actions">
          <button type="button" className="btn" disabled={busy || !url.trim()} onClick={() => void runPreview()}>
            {busy ? 'Extracting…' : 'Preview extraction'}
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Importing…' : 'Import as pending'}
          </button>
        </div>
        <p className="hint">All extraction uses Alipur AI’s independent SSRF-safe engine. Imports are deduplicated and land in Pending Review.</p>
      </form>

      {preview && (
        <div className="card admin-card stack">
          <h3>Extraction preview ({preview.extracted_count} item{preview.extracted_count === 1 ? '' : 's'}, {preview.discovered_count} URLs discovered)</h3>
          {preview.errors.length > 0 && <Err text={preview.errors.map((er) => `${er.url || ''}: ${er.error}`).join(' | ')} />}
          {preview.items.map((item, idx) => (
            <div className="diag" key={idx}>
              <b dir="auto">{item.title}</b>
              <small>
                {[
                  item.original_url,
                  item.organization && `Org: ${item.organization}`,
                  item.author && `Author: ${item.author}`,
                  item.language && `Lang: ${item.language}`,
                  item.page_count != null ? `${item.page_count} PDF pages` : null,
                  `${item.chunk_count} chunk(s)`,
                ].filter(Boolean).join(' · ')}
              </small>
              <p dir="auto">{item.content_preview}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Diagnostics({ api }: { api: Api }) {
  const [q, setQ] = useState(''), [authority, setAuthority] = useState('')
  const [res, setRes] = useState<Diagnosis | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const run = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { setRes(await api.diagnose(q, authority || undefined)) } catch (x) { setErr(msg(x)) } finally { setBusy(false) } }
  return (
    <div className="stack">
      <form className="card admin-card stack" onSubmit={run}>
        <h3>Test what a question would retrieve</h3>
        <div className="field"><label htmlFor="d-q">Question</label><input id="d-q" className="input" dir="auto" value={q} onChange={(e) => setQ(e.target.value)} required /></div>
        <div className="field"><label htmlFor="d-a">Marja</label><select id="d-a" className="select" value={authority} onChange={(e) => setAuthority(e.target.value)}><option value="">None (non-Marja content only)</option>{AUTHORITIES.map((a) => <option key={a}>{a}</option>)}</select></div>
        <button className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy}>{busy ? 'Searching…' : 'Run test'}</button>
      </form>
      <Err text={err} />
      {res && <div className="card admin-card stack">
        <ul className="kv"><li><span>Method</span><b>{res.method}</b></li><li><span>Approved loaded</span><b>{res.approved_loaded}</b></li><li><span>Considered</span><b>{res.considered}</b></li><li><span>Matched</span><b>{res.matched}</b></li>
          <li><span>Semantic</span><b>{res.embedding.query_embedded ? 'used' : res.embedding.configured ? `not used${res.embedding.error ? ` (${res.embedding.error})` : ''}` : 'not configured'}</b></li>
          <li><span>Excluded</span><b>{Object.entries(res.excluded).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'}</b></li></ul>
        {res.results.length === 0 ? <p className="hint">No approved chunk matched. Alipur AI would answer without sources.</p> : res.results.map((r) => (
          <div className="diag" key={r.id}><b dir="auto">{r.title}</b><small>{r.category}{r.authority ? ` · ${r.authority}` : ''} · fused {r.scores.fused} · lexical {r.scores.lexical ?? '—'} · semantic {r.scores.semantic ?? '—'}</small><p dir="auto">{r.excerpt}</p></div>
        ))}
      </div>}
    </div>
  )
}

function Indexing({ api }: { api: Api }) {
  const { data, error, loading, reload } = useLoad(() => api.stats(), [api])
  const [busy, setBusy] = useState(false), [out, setOut] = useState(''), [err, setErr] = useState('')
  const run = async (force: boolean) => {
    setBusy(true); setOut(''); setErr('')
    try { const r = await api.reindex(force); setOut(`${r.embedded} embedded, ${r.skipped_current} already current, ${r.failed_count} failed (${r.model}).`); reload() } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  const e = data?.knowledge?.embeddings
  return (
    <div className="card admin-card stack"><h3>Semantic index</h3>
      {loading ? <Loading /> : <Err text={error} />}
      {e && <ul className="kv"><li><span>Model</span><b>{e.model} · {e.dimensions}d</b></li><li><span>Approved with current vector</span><b>{e.approved_with_current_embedding}</b></li><li><span>Approved missing vector</span><b>{e.approved_missing_embedding}</b></li><li><span>Enabled</span><b>{e.configured ? 'yes' : 'no — add GEMINI_API_KEY'}</b></li></ul>}
      <p className="hint">Only approved chunks are embedded. Rejecting, archiving, or un-approving a chunk deletes its vector.</p>
      <Err text={err} />{out && <div className="notice notice-ok" role="status"><div className="notice-body">{out}</div></div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button className="btn btn-primary" disabled={busy || !e?.configured} onClick={() => void run(false)}>{busy ? 'Working…' : 'Embed missing'}</button><button className="btn" disabled={busy || !e?.configured} onClick={() => void run(true)}>Rebuild all</button></div>
    </div>
  )
}

function Users({ api, self }: { api: Api; self?: string }) {
  const [list, setList] = useState<AdminUser[]>([]), [next, setNext] = useState<string | null>(null), [note, setNote] = useState(''), [err, setErr] = useState(''), [loading, setLoading] = useState(true)
  const load = useCallback(async (token?: string) => { setLoading(true); try { const r = await api.users(token); setList((l) => (token ? [...l, ...r.users] : r.users)); setNext(r.next_page_token); setNote(r.supported === false && r.note ? r.note : ''); setErr('') } catch (e) { setErr(msg(e)) } finally { setLoading(false) } }, [api])
  useEffect(() => { void load() }, [load])
  const toggle = async (u: AdminUser) => { try { await api.setDisabled(u.uid, !u.disabled); setList((l) => l.map((x) => (x.uid === u.uid ? { ...x, disabled: !u.disabled } : x))) } catch (e) { setErr(msg(e)) } }
  return (
    <div className="stack"><Err text={err} />{note && <div className="notice notice-info"><Icon name="info" size={18} /><div className="notice-body">{note}</div></div>}{loading && !list.length && <Loading />}
      <ul className="user-list">{list.map((u) => (
        <li key={u.uid}><div className="grow"><b>{u.email || u.uid}</b><small>{u.provider} · last sign-in {u.last_sign_in ? new Date(u.last_sign_in).toLocaleDateString() : 'never'}</small></div>
          {u.is_admin && <span className="badge badge-blue">Admin</span>}{u.disabled && <span className="badge badge-danger">Disabled</span>}
          {!u.is_admin && u.uid !== self && <button className="btn btn-sm" onClick={() => void toggle(u)}>{u.disabled ? 'Enable' : 'Disable'}</button>}</li>))}</ul>
      {next && <button className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => void load(next)}>Load more</button>}
    </div>
  )
}

function Activity({ api }: { api: Api }) {
  const errors = useLoad(() => api.errors(), [api]), audit = useLoad(() => api.audit(), [api])
  return (
    <div className="stack">
      <div className="card admin-card"><h3>Recent server errors</h3><Err text={errors.error} />
        {errors.data && (errors.data.errors.length ? <ul className="kv">{errors.data.errors.slice().reverse().map((e, i) => <li key={i}><span>{e.at?.slice(11, 19)} {e.method} {e.path}</span><b>{e.status} {e.code}</b></li>)}</ul> : <p className="hint">No errors recorded since the server started.</p>)}
        {errors.data && <p className="hint">{errors.data.note}</p>}</div>
      <div className="card admin-card"><h3>Admin actions</h3><Err text={audit.error} />
        {audit.data && (audit.data.events.length ? <ul className="kv">{audit.data.events.map((e) => <li key={e.id}><span>{new Date(e.at).toLocaleString()} · {e.action}{e.target ? ` · ${e.target.slice(0, 12)}` : ''}</span><b>{e.actor.slice(0, 8)}…</b></li>)}</ul> : <p className="hint">No actions logged yet.</p>)}</div>
    </div>
  )
}

function CoverageTab({ api, onOpenInsights }: { api: Api; onOpenInsights: () => void }) {
  const { data, loading, error, reload } = useLoad<CoverageResponse>(() => api.coverage(), [api])
  return <CoveragePanel data={data} loading={loading} error={error} onReload={reload} onOpenInsights={onOpenInsights} />
}

function InsightsTab({
  api,
  onNavigateAction,
}: {
  api: Api
  onNavigateAction: (action: RecommendedAction) => void
}) {
  const { data, loading, error, reload } = useLoad<CommunityInsightsResponse>(() => api.insights(), [api])
  return (
    <InsightsPanel
      data={data}
      loading={loading}
      error={error}
      onReload={reload}
      onSyncFeedback={() => api.syncFeedback()}
      onCleanupFeedback={() => api.cleanupFeedback()}
      onUpdateFeedbackStatus={async (id, status, note) => {
        await api.updateFeedbackStatus(id, status, note)
      }}
      onNavigateAction={onNavigateAction}
    />
  )
}

function QualityTab({ api, onChanged }: { api: Api; onChanged?: () => void }) {
  const { data, loading, error, reload } = useLoad<QualityReportResponse>(() => api.qualityReport(), [api])
  return (
    <QualityPanel
      data={data}
      loading={loading}
      error={error}
      onReload={reload}
      onMarkReviewed={async (targetType, id, status, issues) => {
        await api.markQualityReviewed(targetType, id, status, issues)
        onChanged?.()
      }}
      onReprocessDocument={async (docId) => {
        await api.reprocessDocument(docId)
        onChanged?.()
      }}
    />
  )
}

function AnalyticsTab({ api }: { api: Api }) {
  const { data, loading, error, reload } = useLoad<AnalyticsResponse>(() => api.analytics(), [api])
  return (
    <AnalyticsPanel
      data={data}
      loading={loading}
      error={error}
      onReload={reload}
      onResolveQueueItem={async (queueId, status, note) => {
        await api.resolveAnalyticsQueue(queueId, status, note)
      }}
      onSyncTelemetry={() => api.syncTelemetry()}
      onCleanupTelemetry={() => api.cleanupTelemetry()}
    />
  )
}

function ResourcesTab({ api, onChanged }: { api: Api; onChanged?: () => void }) {
  const { data, loading, error, reload } = useLoad(() => api.resources(false), [api])
  const downloadJson = async (includeEmbeddings: boolean) => {
    const res = await api.exportBackup(includeEmbeddings)
    const blob = new Blob([JSON.stringify(res.bundle, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `alipur-ai-backup-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }
  return (
    <ResourcesBackupPanel
      data={data}
      loading={loading}
      error={error}
      onReload={() => { reload(); onChanged?.() }}
      onProbeModels={() => api.resources(true)}
      onExportBackup={downloadJson}
      onDryRunRestore={(bundle) => api.dryRunBackupRestore(bundle)}
      onApplyRestore={async (bundle) => {
        const out = await api.restoreBackup(bundle)
        onChanged?.()
        return out
      }}
    />
  )
}

export default function AdminApp() {
  const { user, loading, configured, getIdToken, logout } = useAuth()
  const api = useMemo(() => createAdminApi(getIdToken), [getIdToken])
  const [tab, setTab] = useState<Tab>('overview')
  const [sourcePrefill, setSourcePrefill] = useState<{ category?: string | null; authority?: string | null } | null>(null)
  const [access, setAccess] = useState<'checking' | 'ok' | 'denied' | 'error'>('checking')
  const [version, setVersion] = useState(0)
  useEffect(() => { setTitle('Admin — Alipur AI') }, [])
  useEffect(() => {
    if (!user) return
    setAccess('checking')
    api.me().then(() => setAccess('ok')).catch((e) => setAccess(e instanceof ApiError && (e.status === 403 || e.status === 401) ? 'denied' : 'error'))
  }, [user, api])

  const gate = (title: string, text: string, action?: React.ReactNode) => (
    <div className="state-screen"><div className="state-icon"><Icon name="lock" size={26} /></div><h1>{title}</h1><p>{text}</p><div className="state-actions">{action}<Link to="/" className="btn">Home</Link></div></div>)
  if (loading || (user && access === 'checking')) return <div className="route-loading" role="status"><div className="loader" /><span className="sr-only">Checking access…</span></div>
  if (!configured) return gate('Sign-in is not set up', 'Administration needs Firebase to be configured on this deployment.')
  if (!user) return gate('Administrators only', 'Sign in with an administrator account to continue.', <Link to="/auth" className="btn btn-primary">Sign in</Link>)
  if (access === 'denied') return gate('No access', 'This account is not an administrator for Alipur AI.', <button className="btn" onClick={() => void logout()}>Sign out</button>)
  if (access === 'error') return gate('Admin API unavailable', 'The server could not confirm your access. Check that it is running and has ALIPUR_ADMIN_UIDS and Firebase Admin configured.', <button className="btn btn-primary" onClick={() => setAccess('checking')}>Retry</button>)

  return (
    <div className="admin">
      <header className="admin-top"><Brand compact /><b className="admin-title">Administration</b><div style={{ marginInlineStart: 'auto', display: 'flex', gap: 4 }}><ThemeButton /><button className="icon-btn" aria-label="Sign out" onClick={() => void logout()}><Icon name="logout" size={20} /></button></div></header>
      <div className="admin-body">
        <nav className="admin-nav" aria-label="Admin sections">{TABS.map(([id, label, icon]) => <button key={id} className={tab === id ? 'is-on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}><Icon name={icon} size={18} /><span>{label}</span></button>)}</nav>
        <main id="main" className="admin-main" tabIndex={-1}>
          <h1>{TABS.find((t) => t[0] === tab)![1]}</h1>
          {tab === 'overview' && <Overview key={version} api={api} />}
          {tab === 'access' && <AccessControls key={version} />}
          {tab === 'coverage' && <CoverageTab key={version} api={api} onOpenInsights={() => setTab('insights')} />}
          {tab === 'insights' && (
            <InsightsTab
              key={version}
              api={api}
              onNavigateAction={(action) => {
                if (action.target_tab === 'sources') {
                  setSourcePrefill({ category: action.suggested_category, authority: action.suggested_authority })
                  setTab('sources')
                } else {
                  setTab(action.target_tab)
                }
              }}
            />
          )}
          {tab === 'sources' && <SourceManager api={api} prefill={sourcePrefill} onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'review' && <ReviewList api={api} mode="queue" onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'quality' && <QualityTab key={version} api={api} onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'import' && <Import api={api} onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'library' && <ReviewList api={api} mode="library" onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'diagnostics' && <Diagnostics api={api} />}
          {tab === 'analytics' && <AnalyticsTab api={api} />}
          {tab === 'indexing' && <Indexing api={api} />}
          {tab === 'resources' && <ResourcesTab key={version} api={api} onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'users' && <Users api={api} self={user.uid} />}
          {tab === 'activity' && <Activity api={api} />}
        </main>
      </div>
    </div>
  )
}
