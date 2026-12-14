import { readFileSync } from 'node:fs'
import { getAdminAuth } from '../services/firebaseAdmin.js'
import { adminEmails, adminUids } from '../middleware/requireAuth.js'

let applet = {}
try { applet = JSON.parse(readFileSync(new URL('../../firebase-applet-config.json', import.meta.url), 'utf8')) } catch { /* env only */ }

const SLUG = /^[a-z0-9][a-z0-9-]{2,59}$/
const RESERVED = new Set(['chat', 'admin', 'auth', 'login', 'about', 'project', 'features', 'knowledge', 'abdi', 'abdi-x-code', 'sources', 'faq', 'contact', 'privacy', 'settings', 'profile', 'api', 'assets'])
const cache = new Map()

export function clearSiteAccessCache() {
  cache.clear()
}

/** Reads a publicly readable document over Firestore REST, so no Admin IAM is needed. Cached for 30s. */
async function readDoc(docPath) {
  const hit = cache.get(docPath)
  if (hit && Date.now() - hit.at < 30_000) return hit.fields
  const project = process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || applet.projectId
  const key = process.env.VITE_FIREBASE_API_KEY || applet.apiKey
  const dbId = process.env.FIRESTORE_DATABASE_ID || applet.firestoreDatabaseId || '(default)'
  if (!project || !key) return null
  let fields = null
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/${encodeURIComponent(dbId)}/documents/${docPath}?key=${encodeURIComponent(key)}`
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) })
    if (res.ok) fields = (await res.json()).fields || null
  } catch { /* unreachable: behave as before */ }
  if (cache.size > 500) cache.clear()
  cache.set(docPath, { at: Date.now(), fields })
  return fields
}

async function isSignedInAdmin(req) {
  const header = req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return false
  try {
    const auth = await getAdminAuth()
    if (!auth) return false
    const decoded = await auth.verifyIdToken(token)
    const uids = adminUids()
    const emails = adminEmails()
    const uidOk = Boolean(decoded?.uid && uids.includes(decoded.uid))
    const emailOk = Boolean(decoded?.email && decoded?.email_verified === true && emails.includes(String(decoded.email).toLowerCase()))
    return uidOk || emailOk
  } catch {
    return false
  }
}

export async function requireSiteAccess(req, res, next) {
  const settings = await readDoc('alipur_site/settings')
  if (!settings?.coming_soon?.booleanValue) return next()
  const slug = /(?:^|;\s*)alipur_invite=([a-z0-9-]{3,60})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
  if (slug && (await readDoc(`alipur_invites/${slug}`))?.active?.booleanValue) return next()
  if (await isSignedInAdmin(req)) return next()
  return res.status(403).json({ error: 'Alipur AI is in private testing. Open your invite link to continue.', code: 'INVITE_REQUIRED' })
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const setMeta = (html, attr, name, value) => html.replace(new RegExp(`(<meta ${attr}="${name}" content=")[^"]*(")`), (_m, a, b) => `${a}${value}${b}`)

/** Link previews (WhatsApp and others) do not run JavaScript, so the tags are written on the server. */
export async function renderPage(indexHtml, pathname, origin) {
  let html = indexHtml.replaceAll('content="/og-image.png"', () => `content="${origin}/og-image.png"`)
  const slug = pathname.replace(/^\/|\/$/g, '').toLowerCase()
  if (!SLUG.test(slug) || RESERVED.has(slug)) return html
  const invite = await readDoc(`alipur_invites/${slug}`)
  if (!invite?.active?.booleanValue) return html
  const name = escapeHtml(invite.name?.stringValue || '')
  const title = name ? `${name}, you're invited to test Alipur AI` : "You're invited to test Alipur AI"
  const description = 'Private preview. Ask in English, Kannada, Urdu or Roman Urdu.'
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
  for (const [attr, key, value] of [['property', 'og:title', title], ['property', 'og:description', description], ['name', 'twitter:title', title], ['name', 'twitter:description', description]]) {
    html = setMeta(html, attr, key, value)
  }
  return html.replace('</head>', () => `<meta property="og:url" content="${origin}/${slug}" />\n<meta name="robots" content="noindex" />\n</head>`)
}
