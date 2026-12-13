import { useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import type { QualityIssue, QualityReportItem, QualityReportResponse } from '../../services/adminApi'

function badgeClass(status: string) {
  if (status === 'Good') return 'badge-ok'
  if (status === 'Needs Review') return 'badge-blue'
  if (status === 'Warning') return 'badge-gold'
  return 'badge-danger'
}

export function QualityPanel({
  data,
  loading,
  error,
  onReload,
  onMarkReviewed,
  onReprocessDocument,
}: {
  data: QualityReportResponse | null
  loading: boolean
  error: string
  onReload: () => void
  onMarkReviewed: (targetType: 'document' | 'chunk', id: string, status: 'Good' | 'Needs Review' | 'Warning' | 'Failed', issues: QualityIssue[]) => Promise<void>
  onReprocessDocument: (docId: string) => Promise<void>
}) {
  const [target, setTarget] = useState<'documents' | 'chunks'>('documents')
  const [statusFilter, setStatusFilter] = useState<string>('ALL_ISSUES')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionErr, setActionErr] = useState('')

  const items: QualityReportItem[] = useMemo(() => {
    if (!data) return []
    const raw = target === 'documents' ? data.documents : data.chunks
    if (statusFilter === 'ALL') return raw
    if (statusFilter === 'ALL_ISSUES') return raw.filter((i) => i.quality_status !== 'Good')
    return raw.filter((i) => i.quality_status === statusFilter)
  }, [data, target, statusFilter])

  if (loading) return <div className="skeleton" style={{ height: 120 }} aria-busy="true" />
  if (error || !data) {
    return error ? (
      <div className="notice notice-error" role="alert">
        <Icon name="alert" size={18} />
        <div className="notice-body">{error}</div>
      </div>
    ) : null
  }

  const s = data.summary
  const statusMap = target === 'documents' ? s.documents_by_status : s.chunks_by_status

  const mark = async (item: QualityReportItem) => {
    setBusyId(item.id)
    setActionErr('')
    setNotice('')
    try {
      await onMarkReviewed(item.target_type, item.id, item.quality_status, item.issues)
      setNotice(`Marked "${item.title}" as quality-reviewed.`)
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Could not update quality status.')
    } finally {
      setBusyId(null)
    }
  }

  const reprocess = async (docId: string) => {
    setBusyId(docId)
    setActionErr('')
    setNotice('')
    try {
      await onReprocessDocument(docId)
      setNotice('Document reprocessed cleanly into pending review.')
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Reprocess failed.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="stack">
      <div className="stats">
        <div className="stat"><b>{statusMap.Good ?? 0}</b><span>Good ({target})</span></div>
        <div className="stat"><b>{statusMap['Needs Review'] ?? 0}</b><span>Needs Review</span></div>
        <div className="stat"><b>{statusMap.Warning ?? 0}</b><span>Warnings</span></div>
        <div className="stat"><b>{statusMap.Failed ?? 0}</b><span>Failed checks</span></div>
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

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <div className="admin-subtabs">
            <button className={`btn btn-sm ${target === 'documents' ? 'btn-primary' : ''}`} onClick={() => setTarget('documents')}>
              Documents ({s.documents_total})
            </button>
            <button className={`btn btn-sm ${target === 'chunks' ? 'btn-primary' : ''}`} onClick={() => setTarget('chunks')}>
              Chunks ({s.chunks_total})
            </button>
          </div>
          <div className="admin-actions">
            <select className="select select-sm" aria-label="Filter quality status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL_ISSUES">All flagged items</option>
              <option value="Failed">Failed</option>
              <option value="Warning">Warning</option>
              <option value="Needs Review">Needs Review</option>
              <option value="Good">Good</option>
              <option value="ALL">Everything</option>
            </select>
            <button className="btn btn-sm" onClick={onReload}><Icon name="refresh" size={16} /> Re-scan</button>
          </div>
        </div>

        {Object.keys(s.issue_counts).length > 0 && (
          <div className="admin-meta-row">
            {Object.entries(s.issue_counts).map(([code, count]) => (
              <span className="badge" key={code}>{code}: {count}</span>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <p className="hint">No {target} match the selected quality filter.</p>
        ) : (
          items.slice(0, 60).map((item) => (
            <article className="card admin-card" key={`${item.target_type}-${item.id}`} style={{ background: 'var(--surface-2)' }}>
              <div className="review-head">
                <div className="grow">
                  <b dir="auto">{item.title}</b>
                  <small>
                    {[
                      item.target_type,
                      item.category,
                      item.authority ? `Marja: ${item.authority}` : null,
                      item.language ? `Lang: ${item.language}` : 'No language',
                      `review: ${item.review_status}`,
                      item.chunk_count != null ? `${item.chunk_count} chunk(s)` : null,
                      item.reviewed && item.quality_reviewed_at ? `checked ${new Date(item.quality_reviewed_at).toLocaleDateString()}` : null,
                    ].filter(Boolean).join(' · ')}
                  </small>
                  <div className="admin-meta-row">
                    <span className={`badge ${badgeClass(item.quality_status)}`}>{item.quality_status}</span>
                    {item.reviewed && <span className="badge badge-ok">Reviewed</span>}
                  </div>
                </div>
                <div className="admin-actions">
                  <button className="btn btn-sm" disabled={busyId === item.id} onClick={() => void mark(item)}>
                    Mark quality reviewed
                  </button>
                  {item.target_type === 'document' && (
                    <button className="btn btn-sm" disabled={busyId === item.id} onClick={() => void reprocess(item.id)}>
                      Reprocess
                    </button>
                  )}
                </div>
              </div>
              {item.issues.length > 0 && (
                <ul className="kv">
                  {item.issues.map((iss, idx) => (
                    <li key={`${item.id}-${iss.code}-${idx}`}>
                      <span>{iss.reason}</span>
                      <span className={`badge ${badgeClass(iss.severity)}`}>{iss.code}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))
        )}
      </div>
    </div>
  )
}
