import { Icon } from '../../components/Icon'
import type { CoverageBucket, CoverageResponse } from '../../services/adminApi'

function BucketList({ title, items }: { title: string; items: CoverageBucket[] }) {
  return (
    <div className="card admin-card stack">
      <h3>{title}</h3>
      <ul className="kv">
        {items.map((b) => (
          <li key={b.key}>
            <div>
              <b>{b.label}</b>
              <div className="hint">
                {b.sources_total} source{b.sources_total === 1 ? '' : 's'} ({b.verified_sources} verified) · {b.documents_total} doc{b.documents_total === 1 ? '' : 's'} · {b.pending_chunks} pending chunk{b.pending_chunks === 1 ? '' : 's'}
              </div>
            </div>
            <div className="admin-actions">
              <span className={`badge ${b.approved_documents > 0 ? 'badge-ok' : 'badge-gold'}`}>
                {b.approved_documents} approved doc{b.approved_documents === 1 ? '' : 's'}
              </span>
              <span className={`badge ${b.approved_chunks > 0 ? 'badge-blue' : ''}`}>
                {b.approved_chunks} chunk{b.approved_chunks === 1 ? '' : 's'}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function CoveragePanel({
  data,
  loading,
  error,
  onReload,
  onOpenInsights,
}: {
  data: CoverageResponse | null
  loading: boolean
  error: string
  onReload: () => void
  onOpenInsights?: () => void
}) {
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

  return (
    <div className="stack">
      <div className="notice notice-info" role="note">
        <Icon name="info" size={18} />
        <div className="notice-body">{data.coverage_note}</div>
      </div>

      <div className="stats">
        <div className="stat"><b>{t.sources_total}</b><span>Active sources ({t.verified_sources} verified)</span></div>
        <div className="stat"><b>{t.approved_documents}</b><span>Approved documents</span></div>
        <div className="stat"><b>{t.pending_documents}</b><span>Pending review docs</span></div>
        <div className="stat"><b>{t.indexed_chunks}</b><span>Indexed vector chunks</span></div>
        <div className="stat"><b>{t.approved_chunks}</b><span>Total approved chunks</span></div>
      </div>

      <div className="card admin-card">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <div>
            <b>Indexing freshness</b>
            <div className="hint">
              Last successful indexing: {t.last_successful_indexing_at ? new Date(t.last_successful_indexing_at).toLocaleString() : 'No indexing runs recorded yet'}
            </div>
          </div>
          <div className="admin-actions">
            <span className="badge badge-ok">Marja isolation active</span>
            {data.unassigned_marja_blocked > 0 && (
              <span className="badge badge-danger">{data.unassigned_marja_blocked} unassigned Marja item(s) blocked</span>
            )}
            <button className="btn btn-sm" onClick={onReload}><Icon name="refresh" size={16} /> Refresh</button>
          </div>
        </div>
      </div>

      <div className="admin-grid-2">
        <BucketList title="Local Alipur Coverage (8 subtopics)" items={data.sections.local_alipur} />
        <BucketList title="Islamic Educational References (7 subtopics)" items={data.sections.islamic_reference} />
      </div>

      <div className="admin-grid-2">
        <BucketList title="Marja-Specific Collections (Strictly Separated)" items={data.sections.marja_isolated} />
        <BucketList title="Other Knowledge & Research" items={data.sections.other_knowledge} />
      </div>

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <h3>Categories with zero approved coverage ({data.insufficient_categories.length})</h3>
          {onOpenInsights && (
            <button type="button" className="btn btn-sm" onClick={onOpenInsights}>
              View community feedback &amp; gaps
            </button>
          )}
        </div>
        {data.insufficient_categories.length === 0 ? (
          <p className="hint">Every category bucket currently has at least one approved document or chunk.</p>
        ) : (
          <div className="admin-meta-row">
            {data.insufficient_categories.map((c) => (
              <span className="badge badge-gold" key={`${c.group}-${c.key}`}>
                {c.group}: {c.label} (0)
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

