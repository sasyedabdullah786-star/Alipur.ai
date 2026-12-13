import { useState } from 'react'
import { Icon } from '../../components/Icon'
import type {
  BackupDryRunResult,
  BackupRestoreResult,
  ResourceReport,
} from '../../services/adminApi'

export function ResourcesBackupPanel({
  data,
  loading,
  error,
  onReload,
  onProbeModels,
  onExportBackup,
  onDryRunRestore,
  onApplyRestore,
}: {
  data: ResourceReport | null
  loading: boolean
  error: string
  onReload: () => void
  onProbeModels: () => Promise<ResourceReport>
  onExportBackup: (includeEmbeddings: boolean) => Promise<void>
  onDryRunRestore: (bundle: unknown) => Promise<BackupDryRunResult>
  onApplyRestore: (bundle: unknown) => Promise<BackupRestoreResult>
}) {
  const [probing, setProbing] = useState(false)
  const [probeData, setProbeData] = useState<ResourceReport['live_model_probe'] | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [includeEmbeddings, setIncludeEmbeddings] = useState(false)
  const [parsedBundle, setParsedBundle] = useState<unknown | null>(null)
  const [fileName, setFileName] = useState('')
  const [dryRun, setDryRun] = useState<BackupDryRunResult | null>(null)
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionErr, setActionErr] = useState('')

  if (loading) return <div className="skeleton" style={{ height: 140 }} aria-busy="true" />
  if (error || !data) {
    return error ? (
      <div className="notice notice-error" role="alert">
        <Icon name="alert" size={18} />
        <div className="notice-body">{error}</div>
      </div>
    ) : null
  }

  const g = data.actual_runtime_metrics.gemini
  const ret = data.actual_runtime_metrics.retrieval
  const cache = data.actual_runtime_metrics.approved_cache
  const api5m = data.actual_runtime_metrics.api_5m
  const est = data.estimated_metrics
  const cli = data.client_estimated_metrics
  const probe = probeData || data.live_model_probe

  const handleProbe = async () => {
    setProbing(true)
    setActionErr('')
    try {
      const r = await onProbeModels()
      setProbeData(r.live_model_probe || null)
      setNotice('Verified active Google AI Studio free-tier model list from the live endpoint.')
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Model probe failed.')
    } finally {
      setProbing(false)
    }
  }

  const handleExport = async () => {
    setExportBusy(true)
    setActionErr('')
    setNotice('')
    try {
      await onExportBackup(includeEmbeddings)
      setNotice('Backup bundle exported (secrets, tokens, admin credentials, PII, and executable rules excluded).')
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Backup export failed.')
    } finally {
      setExportBusy(false)
    }
  }

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setActionErr('')
    setNotice('')
    setDryRun(null)
    setRestoreResult(null)
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    try {
      const text = await file.text()
      const json = JSON.parse(text)
      setParsedBundle(json)
      setRestoreBusy(true)
      const preview = await onDryRunRestore(json)
      setDryRun(preview)
    } catch (err) {
      setParsedBundle(null)
      setActionErr(err instanceof Error ? err.message : 'Could not parse or dry-run backup JSON.')
    } finally {
      setRestoreBusy(false)
    }
  }

  const handleRestore = async () => {
    if (!parsedBundle || !dryRun) return
    setRestoreBusy(true)
    setActionErr('')
    setNotice('')
    try {
      const res = await onApplyRestore(parsedBundle)
      setRestoreResult(res)
      setDryRun(null)
      setNotice(
        `Restored ${res.restored.sources_inserted} source(s), ${res.restored.documents_inserted} document(s), ${res.restored.chunks_inserted} pending chunk(s). ${res.restored.skipped_protected_reviewed} protected reviewed record(s) preserved untouched.`,
      )
      onReload()
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Backup restore failed.')
    } finally {
      setRestoreBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="notice notice-info" role="note">
        <Icon name="shieldCheck" size={18} />
        <div className="notice-body">
          Plan profile: <b>{data.plan_profile.firebase_tier}</b> + <b>{data.plan_profile.gemini_tier}</b> · Paid upgrades disabled.
          Active models: {data.plan_profile.active_text_models.join(', ')} &amp; {data.plan_profile.active_embedding_model.model}.
        </div>
      </div>

      {actionErr && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert" size={18} />
          <div className="notice-body">{actionErr}</div>
        </div>
      )}
      {notice && (
        <div className="notice notice-ok" role="status">
          <Icon name="checkCircle" size={18} />
          <div className="notice-body">{notice}</div>
        </div>
      )}

      {/* 1. Actual Server & Cache Metrics */}
      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <h3>Actual runtime metrics (server-observed)</h3>
          <div className="admin-actions">
            <button type="button" className="btn btn-sm" disabled={probing} onClick={() => void handleProbe()}>
              {probing ? 'Checking models…' : 'Verify live Gemini models'}
            </button>
            <button type="button" className="btn btn-sm" onClick={onReload}>
              <Icon name="refresh" size={16} /> Refresh
            </button>
          </div>
        </div>

        <div className="stats">
          <div className="stat"><b>{g.requests_total}</b><span>Gemini calls</span></div>
          <div className="stat"><b>{g.quota_429_count}</b><span>429 quota hits</span></div>
          <div className="stat"><b>{g.response_cache.hit_rate}</b><span>AI cache hit rate</span></div>
          <div className="stat"><b>{cache.approved_hit_rate}</b><span>Library cache hit rate</span></div>
          <div className="stat"><b>{ret.avg_latency_ms} ms</b><span>Avg retrieval latency</span></div>
          <div className="stat"><b>{api5m.error_rate_5xx}</b><span>5m 5xx error rate</span></div>
        </div>

        <div className="admin-grid-2">
          <ul className="kv">
            <li><span>Keys configured</span><b>{data.plan_profile.keys_configured_count}</b></li>
            <li><span>Retried rate-limit requests</span><b>{g.retries_total}</b></li>
            <li><span>Blocked paid/deprecated attempts</span><b>{g.blocked_non_free_model_attempts}</b></li>
            <li><span>Embedding query cache hit rate</span><b>{data.actual_runtime_metrics.embeddings_cache.hit_rate}</b></li>
            <li><span>Live search hit rate</span><b>{data.actual_runtime_metrics.live_search.hit_rate} ({data.actual_runtime_metrics.live_search.queries_total} queries)</b></li>
          </ul>
          <ul className="kv">
            <li><span>Cached approved chunks</span><b>{cache.approved_chunks_cached} ({cache.approved_cache_source || 'none'})</b></li>
            <li><span>Singleflight coalesced fetches</span><b>{cache.approved_in_flight_coalesced + g.in_flight_coalesced + data.actual_runtime_metrics.embeddings_cache.coalesced_in_flight}</b></li>
            <li><span>API requests (last 5m)</span><b>{api5m.requests} ({api5m.avg_latency_ms} ms avg)</b></li>
            <li><span>Recent 5xx errors in memory</span><b>{data.actual_runtime_metrics.recent_server_errors_count}</b></li>
            <li><span>Last indexing activity</span><b>{ret.last_indexed_at ? new Date(ret.last_indexed_at).toLocaleString() : 'None observed yet'}</b></li>
          </ul>
        </div>

        {probe && (
          <div className="preview stack">
            <b>Live Gemini free-tier model check ({new Date(probe.checked_at).toLocaleTimeString()})</b>
            <small>
              {probe.ok
                ? `Active free text: ${probe.active_free_text_models.join(', ')} | Active embeddings: ${probe.active_embedding_models.join(', ')}`
                : `Check returned unavailable (${probe.reason || 'offline/no key'})`}
            </small>
          </div>
        )}
      </div>

      {/* 2. Estimated Usage (Explicitly Labeled Non-Billing) */}
      <div className="card admin-card stack">
        <h3>Estimated usage indicators (non-billing)</h3>
        <p className="hint">{est.disclaimer}</p>
        <div className="admin-grid-2">
          <ul className="kv">
            <li><span>Est. server REST queries</span><b>{est.firestore_rest_queries}</b></li>
            <li><span>Est. server REST docs read</span><b>{est.firestore_rest_docs_read}</b></li>
            <li><span>Est. server Admin reads / writes</span><b>{est.firestore_admin_reads} / {est.firestore_admin_writes}</b></li>
            <li><span>Approx. approved cache memory</span><b>{Math.round(est.approx_approved_cache_bytes / 1024)} KB</b></li>
          </ul>
          {cli && (
            <ul className="kv">
              <li><span>Est. browser Firestore reads</span><b>{cli.estimated_docs_read}</b></li>
              <li><span>Est. browser Firestore writes</span><b>{cli.estimated_docs_written}</b></li>
              <li><span>Browser snapshot cache hits/misses</span><b>{cli.snapshot_cache_hits} / {cli.snapshot_cache_misses}</b></li>
              <li><span>Browser approved cache hits</span><b>{cli.approved_cache_hits}</b></li>
            </ul>
          )}
        </div>
      </div>

      {/* 3. Free Backup Export & Non-Destructive Dry-Run Restore */}
      <div className="card admin-card stack">
        <h3>Free Knowledge Backup &amp; Non-Destructive Restore</h3>
        <p className="hint">
          Exports sanitized JSON (`sources`, `documents`, `chunks`) with secrets, tokens, admin credentials, PII, and executable security rules excluded.
          Restores always run a mandatory dry-run preview first and strictly skip any existing approved, verified, or reviewed records.
        </p>

        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <label className="admin-actions" style={{ fontSize: '0.9rem' }}>
            <input type="checkbox" checked={includeEmbeddings} onChange={(e) => setIncludeEmbeddings(e.target.checked)} />
            <span>Include 768-dim embedding vectors in export (larger JSON)</span>
          </label>
          <button type="button" className="btn btn-primary" disabled={exportBusy} onClick={() => void handleExport()}>
            {exportBusy ? 'Exporting…' : 'Download safe backup JSON'}
          </button>
        </div>

        <div className="field">
          <label htmlFor="backup-upload">Dry-run &amp; restore from a backup JSON file</label>
          <input id="backup-upload" className="input" type="file" accept="application/json,.json" onChange={(e) => void handleFile(e)} disabled={restoreBusy} />
          {fileName && <small className="hint">Loaded: {fileName}</small>}
        </div>

        {dryRun && (
          <div className="preview stack">
            <b>Dry-Run Restore Preview</b>
            <small>{dryRun.non_destructive_guarantee}</small>
            <small>{dryRun.restored_chunk_policy}</small>
            <ul className="kv">
              <li>
                <span>Sources</span>
                <b>+{dryRun.preview.sources.new_to_insert} new · {dryRun.preview.sources.skipped_existing} skipped ({dryRun.preview.sources.skipped_protected_reviewed} protected) · {dryRun.preview.sources.invalid_rejected} invalid</b>
              </li>
              <li>
                <span>Documents</span>
                <b>+{dryRun.preview.documents.new_to_insert} new · {dryRun.preview.documents.skipped_existing} skipped ({dryRun.preview.documents.skipped_protected_reviewed} protected) · {dryRun.preview.documents.invalid_rejected} invalid</b>
              </li>
              <li>
                <span>Knowledge chunks</span>
                <b>+{dryRun.preview.chunks.new_to_insert} new (pending) · {dryRun.preview.chunks.skipped_existing} skipped ({dryRun.preview.chunks.skipped_protected_reviewed} protected) · {dryRun.preview.chunks.invalid_rejected} invalid</b>
              </li>
            </ul>
            {dryRun.warnings.length > 0 && (
              <div className="stack">
                <b>Validation warnings ({dryRun.warnings.length})</b>
                {dryRun.warnings.slice(0, 6).map((w, i) => (
                  <small key={i}>{w.collection} {w.id ? `(${w.id})` : ''}: {w.reason}</small>
                ))}
              </div>
            )}
            <div className="admin-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={restoreBusy || dryRun.total_to_insert === 0}
                onClick={() => void handleRestore()}
              >
                {restoreBusy ? 'Restoring…' : `Apply non-destructive restore (+${dryRun.total_to_insert} new items)`}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { setDryRun(null); setParsedBundle(null); setFileName('') }}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {restoreResult && (
          <div className="notice notice-ok" role="status">
            <Icon name="checkCircle" size={18} />
            <div className="notice-body">
              Inserted {restoreResult.restored.sources_inserted} sources, {restoreResult.restored.documents_inserted} docs, {restoreResult.restored.chunks_inserted} pending chunks. Skipped {restoreResult.restored.skipped_existing} existing records ({restoreResult.restored.skipped_protected_reviewed} reviewed/approved).
            </div>
          </div>
        )}
      </div>

      {/* 4. Free-Tier Disclosures & Rules Integrity */}
      <div className="card admin-card stack">
        <h3>Spark &amp; Google AI Studio free-tier limits</h3>
        <ul className="kv">
          {Object.entries(data.free_tier_limits_and_disclosures.firestore_reference_caps).map(([k, v]) => (
            <li key={k}><span>{k.replace(/_/g, ' ')}</span><b>{v}</b></li>
          ))}
          <li><span>Rules integrity SHA-256</span><b>{(data.security_and_rules_integrity.current_rules_sha256 || '').slice(0, 16) || 'n/a'}…</b></li>
        </ul>
        {data.free_tier_limits_and_disclosures.limitations.map((lim, i) => (
          <p className="hint" key={i}>• {lim}</p>
        ))}
      </div>
    </div>
  )
}
