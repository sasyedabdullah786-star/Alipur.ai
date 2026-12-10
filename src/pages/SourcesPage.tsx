import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { fetchPublicSources, type PublicSources } from '../services/api'

const label = (c: string) => c.replace(/_/g, ' ').replace(/^./, (m) => m.toUpperCase())

export default function SourcesPage() {
  const [data, setData] = useState<PublicSources | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    fetchPublicSources(c.signal).then(setData).catch((e) => { if (e.name !== 'AbortError') setError(true) })
    return () => c.abort()
  }, [])
  const groups = data ? [...new Set(data.sources.map((s) => s.category))] : []
  return (
    <PageLayout title="Sources — Alipur AI">
      <PageHero eyebrow="Sources" title="What Alipur AI is allowed to use.">
        This list is live: it shows only material a reviewer has approved. Imported material that is still pending is never listed, and never searched.
      </PageHero>
      <section className="section"><div className="container">
        {!data && !error && <div className="skeleton" style={{ height: 120 }} aria-busy="true" />}
        {error && <div className="notice notice-error" role="alert"><Icon name="alert" size={18} /><div className="notice-body">The source list could not be loaded. Please try again later.</div></div>}
        {data && !data.available && <div className="notice notice-info"><Icon name="info" size={18} /><div className="notice-body"><b>The library is not connected yet</b>Until it is, Alipur AI gives general answers only and says so.</div></div>}
        {data && data.available && data.total === 0 && <div className="notice notice-info"><Icon name="info" size={18} /><div className="notice-body"><b>No sources approved yet</b>Answers about Alipur and religious topics will say they cannot be verified until sources are approved.</div></div>}
        {groups.map((g) => (
          <div key={g} className="source-group">
            <h2>{label(g)} <span className="badge">{data!.by_category[g]}</span></h2>
            <ul className="source-list">
              {data!.sources.filter((s) => s.category === g).map((s, i) => (
                <li key={`${s.url}-${i}`}>
                  <div><b dir="auto">{s.title}</b><small>{[s.publisher, s.authority ? `Marja: ${s.authority}` : null, s.language].filter(Boolean).join(' · ')}</small></div>
                  {s.url && <a className="text-link" href={s.url} target="_blank" rel="noopener noreferrer">Open <Icon name="arrowUpRight" size={14} /></a>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div></section>
    </PageLayout>
  )
}
