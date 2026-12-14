import { collection, deleteDoc, doc, getDoc, getDocs, setDoc } from 'firebase/firestore'
import type { User } from 'firebase/auth'
import { useEffect, useState } from 'react'
import { useAuth } from './AuthContext'
import { firebaseDb, handleFirestoreError, OperationType } from './firebase'
import { store } from './prefs'

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,59}$/
export const RESERVED = ['chat', 'admin', 'auth', 'login', 'about', 'project', 'features', 'knowledge', 'abdi', 'abdi-x-code', 'sources', 'faq', 'contact', 'privacy', 'settings', 'profile', 'api', 'assets']
export type Invite = { slug: string; name: string; active: boolean; created_at: string }

const KEY = 'alipur-invite'
function db() {
  if (!firebaseDb) throw new Error('Firebase is not configured.')
  return firebaseDb
}
const timeout = <T,>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => window.setTimeout(() => no(new Error('timeout')), 6000))])

let settings: Promise<boolean> | null = null
const invites = new Map<string, Promise<boolean>>()

export function invalidateSiteAccessCache() {
  settings = null
  invites.clear()
}

export async function getInvite(slug: string): Promise<Invite | null> {
  const snap = await timeout(getDoc(doc(db(), 'alipur_invites', slug)))
  return snap.exists() ? (snap.data() as Invite) : null
}
export async function getComingSoon() {
  const snap = await timeout(getDoc(doc(db(), 'alipur_site', 'settings')))
  return snap.data()?.coming_soon === true
}
export async function setComingSoon(on: boolean) {
  const path = 'alipur_site/settings'
  try {
    await setDoc(doc(db(), 'alipur_site', 'settings'), { coming_soon: on, updated_at: new Date().toISOString() })
    invalidateSiteAccessCache()
  } catch (error) {
    invalidateSiteAccessCache()
    handleFirestoreError(error, OperationType.WRITE, path)
  }
}
export async function listInvites(): Promise<Invite[]> {
  try {
    const snap = await getDocs(collection(db(), 'alipur_invites'))
    return snap.docs.map((d) => d.data() as Invite).sort((a, b) => b.created_at.localeCompare(a.created_at))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'alipur_invites')
  }
}
export async function saveInvite(invite: Invite) {
  const cleanSlug = invite.slug.trim().toLowerCase()
  const payload: Invite = {
    slug: cleanSlug,
    name: invite.name.trim().slice(0, 80),
    active: Boolean(invite.active),
    created_at: invite.created_at,
  }
  const path = `alipur_invites/${cleanSlug}`
  try {
    await setDoc(doc(db(), 'alipur_invites', cleanSlug), payload)
    invalidateSiteAccessCache()
  } catch (error) {
    invalidateSiteAccessCache()
    handleFirestoreError(error, OperationType.WRITE, path)
  }
}
export async function removeInvite(slug: string) {
  const path = `alipur_invites/${slug}`
  try {
    await deleteDoc(doc(db(), 'alipur_invites', slug))
    invalidateSiteAccessCache()
  } catch (error) {
    invalidateSiteAccessCache()
    handleFirestoreError(error, OperationType.DELETE, path)
  }
}

/** The cookie lets the server check the same invite on /api/chat. */
export function rememberInvite(slug: string) {
  store.set(KEY, slug)
  document.cookie = `alipur_invite=${slug}; Path=/; Max-Age=7776000; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`
}

export async function isAdminUser(user: User) {
  if (user.email === 's.asyedabdullah786@gmail.com' && user.emailVerified) return true
  try { return (await getDoc(doc(db(), 'admins', user.uid))).exists() } catch { return false }
}

export function useSiteAccess(): 'loading' | 'open' | 'blocked' {
  const { user, loading } = useAuth()
  const slug = store.get(KEY)
  const key = `${slug}|${user?.uid}|${loading}`
  const [result, setResult] = useState<{ key: string; state: 'open' | 'blocked' } | null>(null)

  useEffect(() => {
    let live = true
    const done = (state: 'open' | 'blocked') => { if (live) setResult({ key, state }) }
    void (async () => {
      // If settings cannot be read, the site stays open exactly as before.
      settings ??= getComingSoon().catch(() => false)
      if (!(await settings)) return done('open')
      if (slug) {
        if (!invites.has(slug)) invites.set(slug, getInvite(slug).then((i) => i?.active === true).catch(() => false))
        if (await invites.get(slug)) return done('open')
      }
      if (loading) return
      done(user && (await isAdminUser(user)) ? 'open' : 'blocked')
    })()
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  return result?.key === key ? result.state : 'loading'
}
