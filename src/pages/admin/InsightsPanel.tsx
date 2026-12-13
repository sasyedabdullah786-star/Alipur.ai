import { useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import type { CommunityInsightsResponse, FeedbackItem, RecommendedAction } from '../../services/adminApi'

const REASON_LABELS: Record<string, string> = {
  helpful: 'Helpful',
  not_helpful: 'Not helpful',
  incorrect_information: 'Incorrect information',
  missing_information: 'Missing information',
  wrong_language: 'Wrong language',
  citation_problem: 'Citation problem',
}

export function InsightsPanel({
  data,
  loading,
  error,
  onReload,
  onSyncFeedback,
  onCleanupFeedback,
  onUpdateFeedbackStatus,
  onNavigateAction,
}: {
  data: CommunityInsightsResponse | null
  loading: boolean
  error: string
  onReload: () => void
  onSyncFeedback?: () => Promise<{ synced: number }>
  onCleanupFeedback?: () => Promise<{ memory_removed: number; firestore_deleted: number }>
  onUpdateFeedbackStatus: (id: string, status: 'open' | 'reviewed' | 'resolved', note?: string) => Promise<void>
  onNavigateAction: (action: RecommendedAction) => void
}) {
  const [filter, setFilter] = useState<'open' | 'reviewed' | 'resolved' | 'all'>('open')
  const [syncBusy, setSyncBusy] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionErr, setActionErr] = useState('')

  const filteredItems = useMemo(() => {
    const list = data?.community_insights.items || []
    return filter === 'all' ? list : list.filter((i) => i.status === filter)
  }, [data, filter])

  if (loading) return <div className="skeleton" style={{ height: 120 }} aria-busy="true" />
  if (error || !data) {
    return error ? (
      <div className="notice notice-error" role="alert">
        <Icon name="alert" size={18} />
        <div className="notice-body">{error}</div>
      </div>
    ) : null
  }

  const ins = data.community_insights
  const gaps = data.knowledge_gaps
  const fs = data.feedback_status

  const handleSync = async () => {
    if (!onSyncFeedback) return
    setSyncBusy(true)
    setActionErr('')
    setNotice('')
    try {
      const r = await onSyncFeedback()
      setNotice(
        r.synced > 0
          ? `Synced ${r.synced} community feedback item(s) to admin-only Firestore.`
          : 'No unsynced feedback items waiting in temporary memory.',
      )
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Feedback sync failed.')
    } finally {
      setSyncBusy(false)
    }
  }

  const handleCleanup = async () => {
    if (!onCleanupFeedback) return
    setSyncBusy(true)
    setActionErr('')
    setNotice('')
    try {
      const r = await onCleanupFeedback()
      setNotice(`Retention cleanup done: ${r.memory_removed} memory item(s) and ${r.firestore_deleted} Firestore doc(s) deleted.`)
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Feedback cleanup failed.')
    } finally {
      setSyncBusy(false)
    }
  }

  const updateItem = async (item: FeedbackItem, status: 'reviewed' | 'resolved') => {
    setBusyId(item.id)
    setActionErr('')
    setNotice('')
    try {
      await onUpdateFeedbackStatus(item.id, status, `Marked ${status} in Community Insights`)
      setNotice(`Feedback marked "${status}". No knowledge records were automatically changed.`)
      onReload()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Could not update feedback status.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="stack">
      <div className="notice notice-info" role="note">
        <Icon name="shieldCheck" size={18} />
        <div className="notice-body">
          {data.governance_notice} (90-day retention; anonymous Firestore writes remain blocked.)
        </div>
      </div>

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <div>
            <h3>Community feedback storage &amp; sync</h3>
            <p className="hint">{fs.note}</p>
          </div>
          <div className="admin-actions">
            {onSyncFeedback && (
              <button type="button" className="btn btn-primary btn-sm" disabled={syncBusy} onClick={() => void handleSync()}>
                Sync memory → Firestore ({fs.unsynced_items})
              </button>
            )}
            {onCleanupFeedback && (
              <button type="button" className="btn btn-sm" disabled={syncBusy} onClick={() => void handleCleanup()}>
                Prune expired (&gt;{data.retention_days}d)
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={onReload}>
              <Icon name="refresh" size={16} />
            </button>
          </div>
        </div>
        <div className="admin-meta-row">
          <span className={`badge ${fs.firestore_synced_items > 0 ? 'badge-ok' : 'badge-gold'}`}>
            Persisted in Firestore: {fs.firestore_synced_items}
          </span>
          <span className={`badge ${fs.memory_only_items > 0 ? 'badge-gold' : ''}`}>
            Temporary memory: {fs.memory_only_items}
          </span>
          <span className="badge badge-blue">Anonymous writes: blocked</span>
          {fs.overflow_discarded_unsynced > 0 && (
            <span className="badge badge-danger">
              Overflow discarded unsynced: {fs.overflow_discarded_unsynced}
            </span>
          )}
        </div>
      </div>

      <div className="stats">
        <div className="stat"><b>{ins.total_feedback}</b><span>Total feedback</span></div>
        <div className="stat"><b>{ins.helpful_count}</b><span>Helpful{ins.helpful_rate_pct != null ? ` (${ins.helpful_rate_pct}%)` : ''}</span></div>
        <div className="stat"><b>{ins.not_helpful_count}</b><span>Not helpful / issues</span></div>
        <div className="stat"><b>{ins.unresolved_count}</b><span>Unresolved reports</span></div>
        <div className="stat"><b>{gaps.frequent_unanswered_questions.length}</b><span>Recurring gap questions</span></div>
        <div className="stat"><b>{gaps.citation_problems_total}</b><span>Citation issues</span></div>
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
        <h3>Recommended admin actions (advisory only)</h3>
        {gaps.recommended_actions.length === 0 ? (
          <p className="hint">No urgent coverage or citation recommendations right now.</p>
        ) : (
          <ul className="kv">
            {gaps.recommended_actions.map((act, idx) => (
              <li key={`${act.action_type}-${idx}`}>
                <div>
                  <b>{act.title}</b>
                  <div className="hint">{act.reason}</div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => onNavigateAction(act)}>
                  Open in {act.target_tab === 'sources' ? 'Source Manager' : act.target_tab === 'quality' ? 'Quality' : 'Review'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="admin-grid-2">
        <div className="card admin-card">
          <h3>Feedback by reason</h3>
          <ul className="kv">
            {Object.entries(ins.by_reason).map(([reason, count]) => (
              <li key={reason}>
                <span>{REASON_LABELS[reason] || reason}</span>
                <b>{count}</b>
              </li>
            ))}
          </ul>
        </div>
        <div className="card admin-card">
          <h3>Language satisfaction &amp; gaps</h3>
          {Object.keys(ins.by_language).length === 0 && gaps.weak_languages.length === 0 ? (
            <p className="hint">No language-level feedback or gap reports recorded yet.</p>
          ) : (
            <ul className="kv">
              {Object.entries(ins.by_language).map(([lang, s]) => (
                <li key={lang}>
                  <span>{lang} (wrong-language: {s.wrong_language})</span>
                  <b>{s.helpful} helpful / {s.not_helpful} issues</b>
                </li>
              ))}
              {gaps.weak_languages.filter((w) => !(w.language in ins.by_language)).map((w) => (
                <li key={`gap-${w.language}`}>
                  <span>{w.language} (low-confidence telemetry)</span>
                  <b>{w.low_confidence_count} low-conf</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="admin-grid-2">
        <div className="card admin-card">
          <h3>Frequently unanswered / weak questions</h3>
          {gaps.frequent_unanswered_questions.length === 0 ? (
            <p className="hint">No recurring unanswered questions detected yet.</p>
          ) : (
            <ul className="kv">
              {gaps.frequent_unanswered_questions.slice(0, 10).map((q, i) => (
                <li key={i}>
                  <span dir="auto">
                    {q.question}
                    <small className="hint"> · {q.category}{q.authority ? ` (${q.authority})` : ''} · {q.languages.join(', ')}</small>
                  </span>
                  <b>{q.occurrences}×</b>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card admin-card">
          <h3>Frequently reported sources</h3>
          {ins.reported_sources.length === 0 ? (
            <p className="hint">No sources have been flagged by community feedback yet.</p>
          ) : (
            <ul className="kv">
              {ins.reported_sources.map((s, i) => (
                <li key={s.source_id || i}>
                  <span>{s.source_name}</span>
                  <b>{s.report_count} report{s.report_count === 1 ? '' : 's'}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card admin-card stack">
        <div className="admin-actions" style={{ justifyContent: 'space-between' }}>
          <h3>Community feedback triage ({ins.unresolved_count} unresolved)</h3>
          <div className="admin-actions">
            {(['open', 'reviewed', 'resolved', 'all'] as const).map((st) => (
              <button key={st} type="button" className={`btn btn-sm ${filter === st ? 'btn-primary' : ''}`} onClick={() => setFilter(st)}>
                {st.charAt(0).toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <p className="hint">No {filter === 'all' ? '' : `${filter} `}feedback items waiting.</p>
        ) : (
          filteredItems.map((item) => (
            <article className="card admin-card" key={item.id} style={{ background: 'var(--surface-2)' }}>
              <div className="review-head">
                <div className="grow">
                  <b dir="auto">{item.question_summary || '(No question excerpt stored)'}</b>
                  {item.comment && <p dir="auto" style={{ margin: '4px 0' }}>{item.comment}</p>}
                  <small>
                    {[
                      `Reason: ${REASON_LABELS[item.reason] || item.reason}`,
                      `Lang: ${item.language}`,
                      item.detected_language ? `Detected: ${item.detected_language}` : null,
                      `Category: ${item.category}`,
                      item.authority ? `Marja: ${item.authority}` : null,
                      `Confidence: ${item.confidence}`,
                      item.synced_to_firestore ? 'Firestore synced' : 'Memory only',
                      new Date(item.created_at).toLocaleString(),
                    ].filter(Boolean).join(' · ')}
                  </small>
                  <div className="admin-meta-row">
                    <span className={`badge ${item.rating === 'helpful' ? 'badge-ok' : 'badge-danger'}`}>
                      {item.rating === 'helpful' ? 'Helpful' : REASON_LABELS[item.reason] || 'Issue'}
                    </span>
                    <span className={`badge ${item.status === 'resolved' ? 'badge-ok' : item.status === 'reviewed' ? 'badge-blue' : ''}`}>
                      {item.status}
                    </span>
                    {item.source_refs.map((sr, idx) => (
                      <span className="badge" key={idx}>{sr.source_name || sr.title}</span>
                    ))}
                  </div>
                </div>
                <div className="admin-actions">
                  {item.status === 'open' && (
                    <button type="button" className="btn btn-sm" disabled={busyId === item.id} onClick={() => void updateItem(item, 'reviewed')}>
                      Mark reviewed
                    </button>
                  )}
                  {item.status !== 'resolved' && (
                    <button type="button" className="btn btn-primary btn-sm" disabled={busyId === item.id} onClick={() => void updateItem(item, 'resolved')}>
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
