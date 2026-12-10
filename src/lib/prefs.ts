import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

/** Small, corruption-safe localStorage wrapper (storage can throw in private modes). */
export const store = {
  get(key: string): string | null {
    try { return window.localStorage.getItem(key) } catch { return null }
  },
  set(key: string, value: string) {
    try { window.localStorage.setItem(key, value) } catch { /* storage unavailable */ }
  },
  remove(key: string) {
    try { window.localStorage.removeItem(key) } catch { /* ignore */ }
  },
}

function createPref<T extends string>(key: string, fallback: T, allowed: readonly T[]) {
  const listeners = new Set<() => void>()
  const read = (): T => {
    const value = store.get(key) as T | null
    return value && allowed.includes(value) ? value : fallback
  }
  return {
    read,
    write(value: T) { store.set(key, value); listeners.forEach((l) => l()) },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

export type Theme = 'light' | 'dark' | 'system'
export type MotionPref = 'auto' | 'reduced'
export type Language = 'en' | 'kn' | 'ur' | 'roman-ur'

const themePref = createPref<Theme>('alipur-theme', 'system', ['light', 'dark', 'system'])
const motionPref = createPref<MotionPref>('alipur-motion', 'auto', ['auto', 'reduced'])
const languagePref = createPref<Language>('alipur-language', 'en', ['en', 'kn', 'ur', 'roman-ur'])

function resolveTheme(theme: Theme) {
  return theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme
}

export function useTheme() {
  const theme = useSyncExternalStore(themePref.subscribe, themePref.read, () => 'system' as Theme)
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => (typeof document === 'undefined' ? 'dark' : document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'))
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const next = resolveTheme(theme) as 'light' | 'dark'
      document.documentElement.dataset.theme = next
      setResolved(next)
      const meta = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
      meta.forEach((m) => m.setAttribute('content', next === 'dark' ? '#050B18' : '#F3F6FC'))
      // When the user picked a theme explicitly, a single colour wins over the media-scoped tags.
      meta.forEach((m) => m.removeAttribute('media'))
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  const animate = () => {
    if (readMotionPref() === 'reduced') return
    const root = document.documentElement
    root.classList.add('theme-anim')
    window.setTimeout(() => root.classList.remove('theme-anim'), 420)
  }
  const setTheme = useCallback((value: Theme) => { animate(); themePref.write(value) }, [])
  /** The header toggle: flips between light and dark, based on what is showing right now. */
  const toggle = useCallback(() => { animate(); themePref.write(resolveTheme(themePref.read()) === 'dark' ? 'light' : 'dark') }, [])
  return { theme, resolved, setTheme, toggle }
}

export function useMotionPref() {
  const pref = useSyncExternalStore(motionPref.subscribe, motionPref.read, () => 'auto' as MotionPref)
  useEffect(() => {
    if (pref === 'reduced') document.documentElement.dataset.motion = 'reduced'
    else delete document.documentElement.dataset.motion
  }, [pref])
  return { pref, setPref: (value: MotionPref) => motionPref.write(value) }
}

export function useLanguagePref() {
  const language = useSyncExternalStore(languagePref.subscribe, languagePref.read, () => 'en' as Language)
  return { language, setLanguage: (value: Language) => languagePref.write(value) }
}

export function readMotionPref(): MotionPref { return motionPref.read() }
