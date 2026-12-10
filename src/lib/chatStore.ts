import { useSyncExternalStore } from 'react'
import { store } from './prefs'
import type { Citation } from '../services/api'

/** Conversations live only on this device (localStorage). Nothing here is sent anywhere except the questions you ask. */
export type Message = {
  id: string
  role: 'user' | 'assistant'
  text: string
  sources?: Citation[]
  notice?: 'not_a_fatwa' | null
  kind?: 'answer' | 'clarification'
  error?: boolean
  at: number
}
export type Chat = { id: string; title: string; updated: number; messages: Message[] }

const KEY = 'alipur-chats-v1'
const MAX_CHATS = 30
const MAX_MESSAGES = 80

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`)
export const newId = uid

function load(): Chat[] {
  try {
    const raw = JSON.parse(store.get(KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages)).slice(0, MAX_CHATS)
  } catch { return [] }
}

let chats: Chat[] = typeof window === 'undefined' ? [] : load()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
function persist() {
  chats = chats.sort((a, b) => b.updated - a.updated).slice(0, MAX_CHATS)
  store.set(KEY, JSON.stringify(chats.map((c) => ({ ...c, messages: c.messages.slice(-MAX_MESSAGES) }))))
  emit()
}

export const chatStore = {
  all: () => chats,
  get: (id: string) => chats.find((c) => c.id === id),
  upsert(chat: Chat) {
    chats = [chat, ...chats.filter((c) => c.id !== chat.id)]
    persist()
  },
  remove(id: string) { chats = chats.filter((c) => c.id !== id); persist() },
  clear() { chats = []; store.remove(KEY); emit() },
}

export function useChats() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => chats, () => chats)
}

export const titleFrom = (text: string) => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > 48 ? `${t.slice(0, 47)}…` : t }
