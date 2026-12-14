import { useEffect, useState, type FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { PageHero } from '../../components/PageHero'
import { PageLayout } from '../../components/PageLayout'
import { useAuth } from '../../lib/AuthContext'
import { Link } from '../../lib/router'
import { getComingSoon, isAdminUser, listInvites, removeInvite, RESERVED, saveInvite, setComingSoon, SLUG_RE, type Invite } from '../../lib/siteAccess'

const origin = () => (/\.run\.app$/i.test(window.location.hostname) ? 'https://alipur.ai.studio' : window.location.origin)

export function AccessControls() {
  const { user, loading } = useAuth()
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [soon, setSoon] = useState(false)
  const [invites, setInvites] = useState<Invite[]>([])
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = async () => { setSoon(await getComingSoon()); setInvites(await listInvites()) }
  const run = async (work: () => Promise<unknown>, ok: string) => {
    setBusy(true); setNote('')
    try { await work(); await refresh(); setNote(ok) }
    catch { setNote('Could not save or load. Check that you are signed in as an admin.') }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (loading) return
    if (!user) return setAdmin(false)
    void isAdminUser(user).then((ok) => { setAdmin(ok); if (ok) void run(async () => {}, '') })
  }, [user, loading]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = (e: FormEvent) => {
    e.preventDefault()
    const clean = slug.trim().toLowerCase()
    if (!SLUG_RE.test(clean) || RESERVED.includes(clean)) return setNote('Use 3–60 letters, numbers or hyphens, not an existing page name.')
    if (invites.some((i) => i.slug === clean)) return setNote('That link already exists.')
    void run(async () => { await saveInvite({ slug: clean, name: name.trim().slice(0, 80), active: true, created_at: new Date().toISOString() }); setName(''); setSlug('') }, 'Invite link created.')
  }
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => setNote('Link copied.'), () => setNote(url))

  if (admin === false) return <p>Administrators only. <Link to="/auth" className="text-link">Sign in</Link></p>
  if (admin === null) return <div className="skeleton" style={{ height: 96 }} aria-busy="true" />

  return (
    <div className="stack">
      <div className="card admin-card stack">
        <div className="field">
          <span className="field-label">Coming soon page</span>
          <small>{soon ? 'On. Only invited testers and admins can enter.' : 'Off. The site is public.'}</small>
          <button type="button" role="switch" aria-checked={soon} disabled={busy} className={`btn ${soon ? 'btn-gold' : ''}`} style={{ justifySelf: 'start' }} onClick={() => void run(() => setComingSoon(!soon), 'Saved. Visitors see the update within a minute.')}>
            {soon ? 'Turn off Coming Soon' : 'Turn on Coming Soon'}
          </button>
        </div>
      </div>

      <form className="card admin-card stack" onSubmit={create}>
        <h3>Create tester invite link</h3>
        <div className="field">
          <label htmlFor="inv-name">Tester name (optional, shown in WhatsApp preview)</label>
          <input id="inv-name" className="input" value={name} maxLength={80} placeholder="e.g. Ali" onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="inv-slug">Link ending</label>
          <input id="inv-slug" className="input" value={slug} maxLength={60} required placeholder="example-alipur" autoCapitalize="none" onChange={(e) => setSlug(e.target.value.replace(/\s+/g, '-').toLowerCase())} />
          <small>{origin()}/{slug.toLowerCase() || 'example-alipur'}</small>
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy} style={{ justifySelf: 'start' }}>Create invite link</button>
      </form>

      {note && <p role="status">{note}</p>}

      {invites.length > 0 && (
        <div className="card admin-card stack">
          <h3>Invite links ({invites.length})</h3>
          {invites.map((i) => {
            const url = `${origin()}/${i.slug}`
            return (
              <div className="field" key={i.slug}>
                <span className="field-label">{i.name || i.slug}{i.active ? '' : ' (disabled)'}</span>
                <small style={{ overflowWrap: 'anywhere' }}>{url}</small>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm" onClick={() => void copy(url)}><Icon name="copy" size={15} /> Copy</button>
                  <a className="btn btn-sm" href={`https://wa.me/?text=${encodeURIComponent(url)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void run(() => saveInvite({ ...i, active: !i.active }), 'Saved.')}>{i.active ? 'Disable' : 'Enable'}</button>
                  <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => void run(() => removeInvite(i.slug), 'Deleted.')}><Icon name="trash" size={15} /> Delete</button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function AccessPanel() {
  return (
    <PageLayout title="Site access — Alipur AI">
      <PageHero eyebrow="Admin" title="Site access" />
      <section className="section"><div className="container container-narrow settings">
        <AccessControls />
      </div></section>
    </PageLayout>
  )
}
