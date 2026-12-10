import { Icon } from '../components/Icon'
import { PageLayout } from '../components/PageLayout'
import { Link } from '../lib/router'
export default function NotFoundPage() {
  return (
    <PageLayout title="Page not found — Alipur AI">
      <div className="state-screen" style={{ minHeight: '60dvh' }}>
        <div className="state-icon"><Icon name="search" size={26} /></div>
        <h1>This page isn’t here</h1>
        <p>The address may have changed, or it may be mistyped.</p>
        <div className="state-actions"><Link to="/" className="btn btn-primary">Back to home</Link><Link to="/chat" className="btn">Ask a question</Link></div>
      </div>
    </PageLayout>
  )
}
