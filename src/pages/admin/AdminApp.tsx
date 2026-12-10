import { useCallback, useEffect, useMemo, useState } from 'react'
import { Brand } from '../../components/Brand'
import { Icon, type IconName } from '../../components/Icon'
import { ThemeButton } from '../../components/SiteHeader'
import { useAuth } from '../../lib/AuthContext'
import { Link, setTitle } from '../../lib/router'
import { ApiError } from '../../services/api'
import { createAdminApi, type AdminUser, type Diagnosis, type Review, type Stats } from '../../services/adminApi'

type Api = ReturnType<typeof createAdminApi>
type Tab = 'overview' | 'review' | 'import' | 'library' | 'diagnostics' | 'indexing' | 'users' | 'activity'
const TABS: Array<[Tab, string, IconName]> = [
  ['overview', 'Overview', 'dashboard'], ['review', 'Review queue', 'checkCircle'], ['import', 'Import', 'upload'], ['library', 'Approved library', 'database'],
  ['diagnostics', 'Search test', 'search'], ['indexing', 'Indexing', 'layers'], ['users', 'Users', 'users'], ['activity', 'Activity', 'activity'],
]
const BASES = [['user_owned_content', 'Content we own'], ['public_domain', 'Public domain'], ['license_allows_rag', 'Licence allows AI use'], ['written_permission', 'Written permission']]
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const reload = useCallback(() => { setLoading(true); setError(''); fn().then(setData).catch((e) => setError(msg(e))).finally(() => setLoading(false)) }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(reload, [reload])
  return { data, error, loading, reload }
}
const Err = ({ text }: { text: string }) => text ? <div className="notice notice-error" role="alert"><Icon name="alert" size={18} /><div className="notice-body">{text}</div></div> : null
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
        <div className="stat"><b>{k?.sources_approved ?? '—'}</b><span>Approved sources</span></div>
      </div>
      <Err text={data.knowledge_error ? `Knowledge store: ${data.knowledge_error}` : ''} />
      <div className="card admin-card"><h3>System</h3>
        <ul className="kv">
          <li><span>Firebase Admin</span>{flag(data.config.firebase_admin, 'Connected', 'Not configured')}</li>
          <li><span>Administrators</span>{flag(data.config.admins_configured > 0, `${data.config.admins_configured} configured`, 'None')}</li>
          <li><span>Gemini answers</span>{flag(data.config.gemini, 'Key present', 'No key')}</li>
          <li><span>Semantic search</span>{flag(data.config.embeddings, 'Enabled', 'Lexical only')}</li>
          <li><span>Notte research</span>{flag(data.config.notte, 'Key present', 'No key')}</li>
          <li><span>Content-Security-Policy</span><span className="badge">{data.config.csp_mode}</span></li>
        </ul>
        <p className="hint">“Key present” means the server has a value; it does not prove the service is reachable.</p>
      </div>
      <button className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={reload}><Icon name="refresh" size={16} /> Refresh</button>
    </div>
  )
}

function ReviewList({ api, status, onChanged }: { api: Api; status: 'pending' | 'approved'; onChanged?: () => void }) {
  const { data, error, loading, reload } = useLoad(() => api.review(status), [api, status])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [basis, setBasis] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const groups = useMemo(() => {
    const m = new Map<string, Review[]>()
    for (const r of data?.items || []) m.set(r.source_hash, [...(m.get(r.source_hash) || []), r])
    return [...m.values()].map((g) => g.sort((a, b) => a.chunk_index - b.chunk_index))
  }, [data])
  const toggle = (ids: string[], on: boolean) => setPicked((p) => { const n = new Set(p); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n })
  const act = async (to: 'approved' | 'rejected' | 'pending') => {
    if (!picked.size) return
    if (to === 'approved' && !basis) { setResult('Choose the rights basis before approving.'); return }
    setBusy(true); setResult('')
    try {
      const r = await api.bulk([...picked], to, basis || undefined, note || undefined)
      setResult(`${r.updated} updated${r.failed.length ? `, ${r.failed.length} failed: ${r.failed[0].error}` : ''}.`)
      setPicked(new Set()); reload(); onChanged?.()
    } catch (e) { setResult(msg(e)) } finally { setBusy(false) }
  }
  if (loading) return <Loading />
  return (
    <div className="stack">
      <Err text={error} />
      {!groups.length && !error && <div className="empty"><Icon name="checkCircle" size={24} /><p>{status === 'pending' ? 'Nothing waiting for review.' : 'Nothing approved yet.'}</p></div>}
      {groups.map((g) => {
        const ids = g.map((c) => c.id), all = ids.every((i) => picked.has(i)), first = g[0]
        return (
          <article className="card admin-card review" key={first.source_hash}>
            <div className="review-head">
              <label className="check-row"><input type="checkbox" checked={all} onChange={(e) => toggle(ids, e.target.checked)} /><span className="sr-only">Select all chunks of {first.title}</span></label>
              <div className="grow"><b dir="auto">{first.title}</b>
                <small>{[first.category, first.authority && `Marja: ${first.authority}`, `${g.length} chunk${g.length > 1 ? 's' : ''}`, first.upstream_verification].filter(Boolean).join(' · ')}</small>
                {first.source_url ? <a className="text-link" href={first.source_url} target="_blank" rel="noopener noreferrer">{first.source_url}</a> : <span className="badge badge-danger">No source URL — cannot be approved</span>}</div>
              <button className="icon-btn icon-btn-sm" aria-expanded={open === first.source_hash} aria-label="Preview text" onClick={() => setOpen(open === first.source_hash ? null : first.source_hash)}><Icon name="chevronDown" size={18} /></button>
            </div>
            {open === first.source_hash && <div className="preview" dir="auto">{g.map((c) => <p key={c.id}>{c.content}</p>)}</div>}
          </article>
        )
      })}
      {groups.length > 0 && (
        <div className="bulkbar" role="region" aria-label="Bulk actions">
          <span>{picked.size} selected</span>
          {status === 'pending' && <select className="select select-sm" aria-label="Rights basis" value={basis} onChange={(e) => setBasis(e.target.value)}><option value="">Rights basis…</option>{BASES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
          <input className="input" style={{ minHeight: 40, maxWidth: 220 }} placeholder="Note (optional)" aria-label="Review note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          {status === 'pending' && <button className="btn btn-primary btn-sm" disabled={busy || !picked.size} onClick={() => void act('approved')}>Approve</button>}
          <button className="btn btn-danger btn-sm" disabled={busy || !picked.size} onClick={() => void act('rejected')}>{status === 'approved' ? 'Remove from search' : 'Reject'}</button>
          {result && <span role="status" className="hint">{result}</span>}
        </div>
      )}
    </div>
  )
}

const SOURCE_TYPES: Array<[string, string]> = [['alipur-search', 'Alipur site search'], ['alipur-page', 'Alipur page'], ['islamic-search', 'Islamic resources'], ['marja-resources', 'Marja resources'], ['youtube-channels', 'YouTube channels'], ['youtube-video', 'YouTube video'], ['pdf', 'PDF']]
function Import({ api }: { api: Api }) {
  const [type, setType] = useState('alipur-search')
  const [query, setQuery] = useState(''), [url, setUrl] = useState(''), [authority, setAuthority] = useState('sistani')
  const [busy, setBusy] = useState(false), [out, setOut] = useState(''), [err, setErr] = useState('')
  const needsQuery = ['alipur-search', 'islamic-search', 'youtube-channels'].includes(type)
  const needsUrl = ['alipur-page', 'pdf'].includes(type)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setOut(''); setErr('')
    try {
      const body: Record<string, unknown> = { source_type: type }
      if (needsQuery) body.query = query
      if (needsUrl) body.url = url
      if (type === 'youtube-video') body.video = url
      if (type === 'marja-resources') body.authority = authority
      const r = await api.ingest(body)
      setOut(`${r.ingestion.chunks_written} new chunk(s) added as pending, ${r.ingestion.chunks_skipped_existing} already existed. They are not searchable until approved.`)
    } catch (e2) { setErr(msg(e2)) } finally { setBusy(false) }
  }
  return (
    <form className="card admin-card stack" onSubmit={submit}>
      <h3>Import a source for review</h3>
      <div className="field"><label htmlFor="i-type">Source type</label><select id="i-type" className="select" value={type} onChange={(e) => setType(e.target.value)}>{SOURCE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      {needsQuery && <div className="field"><label htmlFor="i-q">Search query</label><input id="i-q" className="input" value={query} onChange={(e) => setQuery(e.target.value)} required /></div>}
      {(needsUrl || type === 'youtube-video') && <div className="field"><label htmlFor="i-u">{type === 'youtube-video' ? 'Video URL or ID' : 'Public HTTPS URL'}</label><input id="i-u" className="input" value={url} onChange={(e) => setUrl(e.target.value)} required /></div>}
      {type === 'marja-resources' && <div className="field"><label htmlFor="i-a">Marja (one only)</label><select id="i-a" className="select" value={authority} onChange={(e) => setAuthority(e.target.value)}>{['sistani', 'shirazi', 'khamenei', 'makarem', 'wahid'].map((a) => <option key={a}>{a}</option>)}</select></div>}
      <Err text={err} />{out && <div className="notice notice-ok" role="status"><Icon name="checkCircle" size={18} /><div className="notice-body">{out}</div></div>}
      <button className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy}>{busy ? 'Importing…' : 'Import as pending'}</button>
      <p className="hint">Imports are content-addressed: re-importing never changes an item you already approved or rejected.</p>
    </form>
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
        <div className="field"><label htmlFor="d-a">Marja</label><select id="d-a" className="select" value={authority} onChange={(e) => setAuthority(e.target.value)}><option value="">None (non-Marja content only)</option>{['sistani', 'shirazi', 'khamenei', 'makarem', 'wahid'].map((a) => <option key={a}>{a}</option>)}</select></div>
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
      <p className="hint">Only approved chunks are embedded. Rejecting or un-approving a chunk deletes its vector.</p>
      <Err text={err} />{out && <div className="notice notice-ok" role="status"><div className="notice-body">{out}</div></div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button className="btn btn-primary" disabled={busy || !e?.configured} onClick={() => void run(false)}>{busy ? 'Working…' : 'Embed missing'}</button><button className="btn" disabled={busy || !e?.configured} onClick={() => void run(true)}>Rebuild all</button></div>
    </div>
  )
}

function Users({ api, self }: { api: Api; self?: string }) {
  const [list, setList] = useState<AdminUser[]>([]), [next, setNext] = useState<string | null>(null), [err, setErr] = useState(''), [loading, setLoading] = useState(true)
  const load = useCallback(async (token?: string) => { setLoading(true); try { const r = await api.users(token); setList((l) => (token ? [...l, ...r.users] : r.users)); setNext(r.next_page_token); setErr('') } catch (e) { setErr(msg(e)) } finally { setLoading(false) } }, [api])
  useEffect(() => { void load() }, [load])
  const toggle = async (u: AdminUser) => { try { await api.setDisabled(u.uid, !u.disabled); setList((l) => l.map((x) => (x.uid === u.uid ? { ...x, disabled: !u.disabled } : x))) } catch (e) { setErr(msg(e)) } }
  return (
    <div className="stack"><Err text={err} />{loading && !list.length && <Loading />}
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

export default function AdminApp() {
  const { user, loading, configured, getIdToken, logout } = useAuth()
  const api = useMemo(() => createAdminApi(getIdToken), [getIdToken])
  const [tab, setTab] = useState<Tab>('overview')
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
          {tab === 'review' && <ReviewList api={api} status="pending" onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'import' && <Import api={api} />}
          {tab === 'library' && <ReviewList api={api} status="approved" onChanged={() => setVersion((v) => v + 1)} />}
          {tab === 'diagnostics' && <Diagnostics api={api} />}
          {tab === 'indexing' && <Indexing api={api} />}
          {tab === 'users' && <Users api={api} self={user.uid} />}
          {tab === 'activity' && <Activity api={api} />}
        </main>
      </div>
    </div>
  )
}
