import { Suspense, lazy, useEffect, type ComponentType, type LazyExoticComponent } from 'react'
import { AuthProvider } from './lib/AuthContext'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useLocation, restoreScroll } from './lib/router'
import { useLanguagePref, useMotionPref, useTheme } from './lib/prefs'
import { detectTier } from './lib/perf'
import { Ambient } from './components/Ambient'
import { Gate } from './components/Gate'

type Page = LazyExoticComponent<ComponentType>
const page = (load: () => Promise<{ default: ComponentType }>): Page => lazy(load)

const Home = page(() => import('./pages/HomePage'))
const Chat = page(() => import('./pages/ChatPage'))
const Auth = page(() => import('./pages/AuthPage'))
const Admin = page(() => import('./pages/admin/AdminApp'))
const AdminAccess = page(() => import('./pages/admin/AccessPanel'))
const AboutAlipur = page(() => import('./pages/AboutAlipurPage'))
const Project = page(() => import('./pages/ProjectPage'))
const Knowledge = page(() => import('./pages/KnowledgePage'))
const Abdi = page(() => import('./pages/AbdiPage'))
const AbdiXCode = page(() => import('./pages/AbdiXCodePage'))
const Sources = page(() => import('./pages/SourcesPage'))
const Faq = page(() => import('./pages/FaqPage'))
const Contact = page(() => import('./pages/ContactPage'))
const Privacy = page(() => import('./pages/PrivacyPage'))
const Settings = page(() => import('./pages/SettingsPage'))
const NotFound = page(() => import('./pages/NotFoundPage'))

const exact: Record<string, Page> = {
  '/': Home, '/auth': Auth, '/login': Auth, '/about': AboutAlipur, '/project': Project, '/features': Knowledge, '/knowledge': Knowledge, '/abdi': Abdi, '/abdi-x-code': AbdiXCode,
  '/sources': Sources, '/faq': Faq, '/contact': Contact, '/privacy': Privacy, '/settings': Settings, '/profile': Settings, '/admin/access': AdminAccess,
}

function resolve(path: string): Page {
  if (exact[path]) return exact[path]
  if (path === '/chat' || path.startsWith('/chat/')) return Chat
  if (path === '/admin' || path.startsWith('/admin/')) return Admin
  return NotFound
}

function Loading() {
  return <div className="route-loading" role="status" aria-live="polite"><div className="loader" /><span className="sr-only">Loading…</span></div>
}

function Router() {
  const { path, hash } = useLocation()
  const { language } = useLanguagePref()
  useTheme(); useMotionPref() // apply saved preferences on every route
  useEffect(() => { document.documentElement.lang = language === 'roman-ur' ? 'ur-Latn' : language }, [language])
  useEffect(() => {
    document.documentElement.dataset.tier = detectTier()
    const origin = /\.run\.app$/i.test(window.location.hostname) ? 'https://alipur.ai.studio' : window.location.origin
    const canonicalUrl = `${origin}${path === '/' ? '/' : path}`
    let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null
    if (!link) {
      link = document.createElement('link')
      link.rel = 'canonical'
      document.head.appendChild(link)
    }
    link.href = canonicalUrl
  }, [path])
  useEffect(() => { restoreScroll(hash) }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  const Page = resolve(path)
  return <Gate><Suspense fallback={<Loading />}><Page /></Suspense></Gate>
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <Ambient />
        <Router />
      </AuthProvider>
    </ErrorBoundary>
  )
}
