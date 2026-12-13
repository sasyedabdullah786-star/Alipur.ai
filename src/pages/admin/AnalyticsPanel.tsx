import { useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import type { AnalyticsResponse, LowConfidenceQueueItem } from '../../services/adminApi'

export function AnalyticsPanel({
  data,
  loading,
  error,
  onReload,
  onResolveQueueItem,
  onSyncTelemetry,
  onCleanupTelemetry,
}: {
  data: AnalyticsResponse | null
  loading: boolean
  error: string
  onReload: () => void
  onResolveQueueItem: (queueId: string, status: 'open' | 'reviewed' | 'resolved', note?: string) => Promise<void>
  onSyncTelemetry?: () => Promise<{ synced: number }>
  onCleanupTelemetry?: () => Promise<{ memory_removed: number; firestore_deleted: number }>
}) {
  const [queueFilter, setQueueFilter] = useState<'all' | 'open' | 'reviewed' | 'resolved'>('open')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionErr, setActionErr] = useState('')

  const filteredQueue = useMemo(() => {
    const items = data?.low_confidence_queue || []
    return queueFilter === 'all' ? items : items.filter((q) => q.status === queueFilter)
  }, [data, queueFilter])

  if (loading) return <div className="skeleton" style={{ height: 120 }} aria-busy="true" />
  if (error || !data) {
    return error ? (
      <div className="notice notice-error" role="alert">
        <Icon name="alert" size={18} />
        <div className="notice-body">{error}</div>
      </div>
    ) : null
  }

  const t = data.totals
  const ts = data.telemetry_status

  const updateItem = async (item: LowConfidenceQueueItem, status: 'reviewed' | 'resolved') => {
    setBusyId(item.id)
    setActionErr('')
    setNotice('')
    try {
      await onResolveQueueItem(item.id, status, `Marked ${status} by admin`)
      setNotice(`Queue item marked "${status}".`)
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Could not update queue item.')
    } finally {
      setBusyId(null)
    }
  }

  const syncNow = async () => {
    if (!onSyncTelemetry) return
    setSyncBusy(true)
    setActionErr('')
    setNotice('')
    try {
      const r = await onSyncTelemetry()
      setNotice(
        r.synced > 0
          ? `Synced ${r.synced} sanitized telemetry event(s) to admin-only Firestore.`
          : 'No unsynced temporary memory events waiting to sync.',
      )
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Telemetry sync failed.')
    } finally {
      setSyncBusy(false)
    }
  }

  const cleanupNow = async () => {
    if (!onCleanupTelemetry) return
    setSyncBusy(true)
    setActionErr('')
    setNotice('')
    try {
      const r = await onCleanupTelemetry()
      setNotice(`Retention cleanup done: ${r.memory_removed} memory item(s) and ${r.firestore_deleted} Firestore telemetry doc(s) removed.`)
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Retention cleanup failed.')
    } finally {
      setSyncBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="notice notice-info" role="note">
        <Icon name="shieldCheck" size={18} />
        <div className="notice-body">
          {data.privacy_notice} (Retention cap: {data.retention_days} days; anonymous Firestore writes blocked.)
        </div>
      </div>

      {ts && (
        <div className="card admin-card stack">
          <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
            <div>
              <h3>Telemetry storage status</h3>
              <p className="hint">{ts.note}</p>
            </div>
            <div className="admin-actions">
              {onSyncTelemetry && (
                <button type="button" className="btn btn-primary btn-sm" disabled={syncBusy} onClick={() => void syncNow()}>
                  Sync memory → Firestore ({ts.unsynced_events})
                </button>
              )}
              {onCleanupTelemetry && (
                <button type="button" className="btn btn-sm" disabled={syncBusy} onClick={() => void cleanupNow()}>
                  Prune expired (&gt;{data.retention_days}d)
                </button>
              )}
            </div>
          </div>
          <div className="admin-meta-row">
            <span className={`badge ${ts.firestore_synced_events > 0 ? 'badge-ok' : 'badge-gold'}`}>
              Persisted in Firestore: {ts.firestore_synced_events}
            </span>
            <span className={`badge ${ts.memory_only_events > 0 ? 'badge-gold' : ''}`}>
              Temporary server memory: {ts.memory_only_events}
            </span>
            <span className="badge badge-blue">Anonymous writes: blocked</span>
          </div>
        </div>
      )}

      <div className="stats">
        <div className="stat"><b>{t.total_questions}</b><span>Total questions</span></div>
        <div className="stat"><b>{t.stored_answers}</b><span>Stored-knowledge answers</span></div>
        <div className="stat"><b>{t.live_search_answers}</b><span>Live search used</span></div>
        <div className="stat"><b>{t.low_confidence_questions}</b><span>Low confidence</span></div>
        <div className="stat"><b>{t.insufficient_evidence_answers}</b><span>Insufficient evidence</span></div>
        <div className="stat"><b>{t.failed_retrievals + t.citation_failures}</b><span>Retrieval / citation gaps</span></div>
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

      <div className="admin-grid-2">
        <div className="card admin-card">
          <h3>Questions by language</h3>
          {Object.keys(data.by_language).length === 0 ? (
            <p className="hint">No questions recorded in the current telemetry window yet.</p>
          ) : (
            <ul className="kv">
              {Object.entries(data.by_language).map(([lang, count]) => (
                <li key={lang}><span>{lang}</span><b>{count}</b></li>
              ))}
            </ul>
          )}
        </div>
        <div className="card admin-card">
          <h3>Questions by category</h3>
          {Object.keys(data.by_category).length === 0 ? (
            <p className="hint">No category traffic recorded yet.</p>
          ) : (
            <ul className="kv">
              {Object.entries(data.by_category).map(([cat, count]) => (
                <li key={cat}><span>{cat}</span><b>{count}</b></li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="admin-grid-2">
        <div className="card admin-card">
          <h3>Top referenced documents</h3>
          {data.top_documents.length === 0 ? (
            <p className="hint">No document citations logged yet.</p>
          ) : (
            <ul className="kv">
              {data.top_documents.map((d) => (
                <li key={d.document_id}><span>{d.title}</span><b>{d.count}</b></li>
              ))}
            </ul>
          )}
        </div>
        <div className="card admin-card">
          <h3>Top referenced sources</h3>
          {data.top_sources.length === 0 ? (
            <p className="hint">No source citations logged yet.</p>
          ) : (
            <ul className="kv">
              {data.top_sources.map((s) => (
                <li key={s.source_id}><span>{s.source_name}{s.domain ? ` (${s.domain})` : ''}</span><b>{s.count}</b></li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <h3>Low-confidence &amp; insufficient-evidence queue ({t.open_queue_items} open)</h3>
          <div className="admin-actions">
            {(['open', 'reviewed', 'resolved', 'all'] as const).map((st) => (
              <button key={st} className={`btn btn-sm ${queueFilter === st ? 'btn-primary' : ''}`} onClick={() => setQueueFilter(st)}>
                {st.charAt(0).toUpperCase() + st.slice(1)}
              </button>
            ))}
            <button className="btn btn-sm" onClick={onReload}><Icon name="refresh" size={16} /></button>
          </div>
        </div>

        {filteredQueue.length === 0 ? (
          <p className="hint">No {queueFilter === 'all' ? '' : `${queueFilter} `}questions waiting in the queue.</p>
        ) : (
          filteredQueue.map((item) => (
            <article className="card admin-card" key={item.id} style={{ background: 'var(--surface-2)' }}>
              <div className="review-head">
                <div className="grow">
                  <b dir="auto">{item.question}</b>
                  <small>
                    {[
                      `Lang: ${item.language}`,
                      `Category: ${item.category}`,
                      item.authority ? `Marja: ${item.authority}` : null,
                      `Reason: ${item.insufficient_reason}`,
                      item.live_search_used ? 'live fallback ran' : null,
                      new Date(item.created_at).toLocaleString(),
                    ].filter(Boolean).join(' · ')}
                  </small>
                  <div className="admin-meta-row">
                    <span className={`badge ${item.confidence === 'none' ? 'badge-danger' : 'badge-gold'}`}>
                      Confidence: {item.confidence}
                    </span>
                    <span className={`badge ${item.status === 'resolved' ? 'badge-ok' : item.status === 'reviewed' ? 'badge-blue' : ''}`}>
                      {item.status}
                    </span>
                    {!item.citation_valid && <span className="badge badge-danger">Citation gap</span>}
                  </div>
                </div>
                <div className="admin-actions">
                  {item.status === 'open' && (
                    <button className="btn btn-sm" disabled={busyId === item.id} onClick={() => void updateItem(item, 'reviewed')}>
                      Mark reviewed
                    </button>
                  )}
                  {item.status !== 'resolved' && (
                    <button className="btn btn-primary btn-sm" disabled={busyId === item.id} onClick={() => void updateItem(item, 'resolved')}>
                      Resolve
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  )
}
