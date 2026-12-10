import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Brand } from '../components/Brand'
import { Icon } from '../components/Icon'
import { ThemeButton } from '../components/SiteHeader'
import { chatSuggestions, ui } from '../lib/content'
import { Link, navigate, setTitle, useLocation } from '../lib/router'
import { marjas } from '../lib/brand'
import { chatStore, newId, titleFrom, useChats, type Chat, type Message } from '../lib/chatStore'
import { Markdown } from '../lib/markdown'
import { readMotionPref, useLanguagePref, type Language } from '../lib/prefs'
import { ApiError, sendMessage, type Citation } from '../services/api'

const LANGS: Array<[Language, string]> = [['en', 'English'], ['kn', 'ಕನ್ನಡ'], ['ur', 'اردو'], ['roman-ur', 'Roman Urdu']]
const MAX_LEN = 2500

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return online
}

/** Progressive reveal of an answer that has already fully arrived (the API returns whole answers, not a token stream). */
function useReveal(text: string, enabled: boolean) {
  const [shown, setShown] = useState(enabled ? 0 : text.length)
  useEffect(() => {
    if (!enabled || shown >= text.length) return
    const step = Math.max(2, Math.ceil(text.length / 90))
    const id = window.setTimeout(() => setShown((n) => Math.min(text.length, n + step)), 16)
    return () => window.clearTimeout(id)
  }, [enabled, shown, text])
  return { visible: text.slice(0, shown), done: shown >= text.length, skip: () => setShown(text.length) }
}

function SourceCard({ source, active }: { source: Citation; active: boolean }) {
  return (
    <li className={`src${active ? ' is-active' : ''}`} id={`src-${source.id}`}>
      <span className="src-no">{source.id.slice(1)}</span>
      <div className="src-body">
        <b>{source.title}</b>
        <small>{[source.publisher, source.category.replace(/_/g, ' '), source.authority ? `Marja: ${source.authority}` : null].filter(Boolean).join(' · ')}</small>
        {source.excerpt && <blockquote dir="auto">{source.excerpt}</blockquote>}
        {source.url && <a className="text-link" href={source.url} target="_blank" rel="noopener noreferrer">Open source <Icon name="arrowUpRight" size={14} /></a>}
      </div>
    </li>
  )
}

function Bubble({ message, strings, animate, onPick, onRetry, canRetry }: {
  message: Message; strings: (typeof ui)['en']; animate: boolean; onPick: (text: string) => void; onRetry: () => void; canRetry: boolean
}) {
  const [active, setActive] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(false)
  const isUser = message.role === 'user'
  const reveal = useReveal(message.text, animate && !isUser && !message.error)
  const sources = message.sources || []

  if (isUser) return <div className="msg msg-user"><div className="bubble" dir="auto">{message.text}</div></div>

  const cite = (id: string) => { setActive(id); setOpen(true); requestAnimationFrame(() => document.getElementById(`src-${id}`)?.scrollIntoView({ block: 'nearest', behavior: readMotionPref() === 'reduced' ? 'auto' : 'smooth' })) }
  const copy = async () => { try { await navigator.clipboard.writeText(message.text); setCopied(true); setTimeout(() => setCopied(false), 1600) } catch { /* clipboard unavailable */ } }

  return (
    <div className={`msg msg-ai${message.error ? ' is-error' : ''}`}>
      <div className="msg-mark" aria-hidden="true"><Icon name="sparkles" size={16} /></div>
      <div className="msg-main">
        {message.error ? (
          <div className="notice notice-error" role="alert"><Icon name="alert" size={18} /><div className="notice-body">{message.text}</div></div>
        ) : (
          <div className="bubble" onClick={reveal.done ? undefined : reveal.skip}>
            <Markdown text={reveal.visible} sources={sources} onCite={cite} />
          </div>
        )}
        {!message.error && reveal.done && (
          <>
            {message.kind === 'clarification' && (
              <div className="quick" role="group" aria-label="Choose a Marja">
                {marjas.map((m) => <button key={m.id} type="button" className="chip" onClick={() => onPick(m.name)}>{m.name}</button>)}
              </div>
            )}
            {message.notice === 'not_a_fatwa' && <p className="msg-note"><Icon name="info" size={15} /><span>{strings.notFatwa}</span></p>}
            {message.kind === 'answer' && !message.notice && sources.length === 0 && <p className="msg-note"><Icon name="info" size={15} /><span>{strings.general}</span></p>}
            {sources.length > 0 && (
              <div className="srcs">
                <button type="button" className="srcs-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
                  <Icon name="book" size={16} /> {strings.sources} ({sources.length}) <Icon name="chevronDown" size={16} />
                </button>
                {open && <ol className="src-list">{sources.map((s) => <SourceCard key={s.id} source={s} active={active === s.id} />)}</ol>}
              </div>
            )}
            <div className="msg-tools">
              <button type="button" className="icon-btn icon-btn-sm" onClick={copy} aria-label={copied ? 'Copied' : 'Copy answer'}><Icon name={copied ? 'check' : 'copy'} size={16} /></button>
            </div>
          </>
        )}
        {message.error && canRetry && <button type="button" className="btn btn-sm" onClick={onRetry}><Icon name="refresh" size={16} /> {strings.retry}</button>}
      </div>
    </div>
  )
}

export default function ChatPage() {
  const { params, path } = useLocation()
  const { language, setLanguage } = useLanguagePref()
  const strings = ui[language] || ui.en
  const chats = useChats()
  const online = useOnline()
  const [chat, setChat] = useState<Chat>(() => ({ id: newId(), title: '', updated: Date.now(), messages: [] }))
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [freshId, setFreshId] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)
  const chatRef = useRef(chat)
  chatRef.current = chat

  useEffect(() => { setTitle('Chat — Alipur AI') }, [])

  const commit = useCallback((next: Chat) => { chatRef.current = next; setChat(next); if (next.messages.length) chatStore.upsert(next) }, [])

  const scrollDown = useCallback((force = false) => {
    const el = scroller.current
    if (!el) return
    if (force || stick.current) el.scrollTo({ top: el.scrollHeight, behavior: 'auto' })
  }, [])
  useEffect(() => { scrollDown() }, [chat.messages.length, busy, scrollDown])

  const onScroll = () => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }

  const resize = () => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }
  useEffect(resize, [text])

  const ask = useCallback(async (raw: string, base?: Chat) => {
    const message = raw.trim()
    if (!message || busy) return
    if (message.length > MAX_LEN) return
    const current = base || chatRef.current
    const userMsg: Message = { id: newId(), role: 'user', text: message, at: Date.now() }
    const history = current.messages.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text }))
    const withUser: Chat = { ...current, title: current.title || titleFrom(message), updated: Date.now(), messages: [...current.messages, userMsg] }
    commit(withUser)
    setText('')
    setBusy(true)
    stick.current = true
    const controller = new AbortController()
    abort.current = controller
    try {
      const reply = await sendMessage({ message, language, history }, controller.signal)
      const aiMsg: Message = { id: newId(), role: 'assistant', text: reply.answer, sources: reply.sources, notice: reply.notice, kind: reply.kind, at: Date.now() }
      setFreshId(aiMsg.id)
      commit({ ...withUser, updated: Date.now(), messages: [...withUser.messages, aiMsg] })
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        commit({ ...withUser, messages: [...withUser.messages, { id: newId(), role: 'assistant', text: 'Stopped.', error: true, at: Date.now() }] })
      } else {
        const msg = error instanceof ApiError ? error.message : 'Something went wrong. Please try again.'
        commit({ ...withUser, messages: [...withUser.messages, { id: newId(), role: 'assistant', text: msg, error: true, at: Date.now() }] })
      }
    } finally {
      setBusy(false)
      abort.current = null
    }
  }, [busy, commit, language])

  // `?message=` from the home page: send once, then clean the URL so a refresh does not resend.
  const consumed = useRef(false)
  useEffect(() => {
    const prefill = params.get('message')
    if (!prefill || consumed.current) return
    consumed.current = true
    navigate(path, { replace: true, scroll: false })
    void ask(prefill.slice(0, MAX_LEN))
  }, [params, path, ask])

  useEffect(() => () => abort.current?.abort(), [])

  const onSubmit = (event: FormEvent) => { event.preventDefault(); void ask(text) }
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends only with a physical keyboard; on touch screens Enter inserts a new line.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      event.preventDefault(); void ask(text)
    }
  }
  const newChat = () => { abort.current?.abort(); setBusy(false); commit({ id: newId(), title: '', updated: Date.now(), messages: [] }); setDrawer(false); input.current?.focus() }
  const openChat = (id: string) => { const c = chatStore.get(id); if (c) { abort.current?.abort(); setBusy(false); setFreshId(null); setChat(c); chatRef.current = c; setDrawer(false); stick.current = true; setTimeout(() => scrollDown(true), 0) } }
  const retry = () => {
    const msgs = chatRef.current.messages
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user')
    if (!lastUser) return
    const base = { ...chatRef.current, messages: msgs.slice(0, msgs.lastIndexOf(lastUser)) }
    void ask(lastUser.text, base)
  }
  const removeChat = (id: string) => { chatStore.remove(id); if (id === chat.id) newChat() }

  const suggestions = chatSuggestions[language] || chatSuggestions.en
  const lastIndex = chat.messages.length - 1
  const history = useMemo(() => chats.filter((c) => c.messages.length), [chats])
  const tooLong = text.length > MAX_LEN

  return (
    <div className="chat-app">
      <a className="skip-link" href="#composer">Skip to message box</a>
      <header className="chat-top">
        <button type="button" className="icon-btn chat-menu" aria-label={strings.history} aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="list" size={22} /></button>
        <Brand compact />
        <div className="chat-top-actions">
          <label className="sr-only" htmlFor="chat-lang">Language</label>
          <select id="chat-lang" className="select select-sm" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
            {LANGS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <ThemeButton />
          <button type="button" className="icon-btn" aria-label={strings.newChat} onClick={newChat}><Icon name="plus" size={22} /></button>
        </div>
      </header>

      <div className={`chat-shell${drawer ? ' drawer-open' : ''}`}>
        {drawer && <button type="button" className="chat-scrim" aria-label="Close conversations" onClick={() => setDrawer(false)} />}
        <aside className="chat-side" aria-label={strings.history}>
          <div className="chat-side-head">
            <b>{strings.history}</b>
            <button type="button" className="icon-btn icon-btn-sm chat-side-close" aria-label="Close" onClick={() => setDrawer(false)}><Icon name="close" size={18} /></button>
          </div>
          <button type="button" className="btn btn-block" onClick={newChat}><Icon name="plus" size={18} /> {strings.newChat}</button>
          {history.length === 0 ? <p className="hint side-empty">Your conversations are saved on this device only, and will appear here.</p> : (
            <ul className="side-list">
              {history.map((c) => (
                <li key={c.id} className={c.id === chat.id ? 'is-current' : ''}>
                  <button type="button" className="side-open" onClick={() => openChat(c.id)} dir="auto">{c.title || 'Conversation'}</button>
                  <button type="button" className="icon-btn icon-btn-sm" aria-label={`Delete ${c.title}`} onClick={() => removeChat(c.id)}><Icon name="trash" size={16} /></button>
                </li>
              ))}
            </ul>
          )}
          <Link to="/settings" className="text-link side-link">Settings and privacy</Link>
        </aside>

        <section className="chat-main" aria-label="Conversation">
          {!online && <div className="offline-bar" role="status"><Icon name="wifiOff" size={16} /> You are offline. Questions will work again when you reconnect.</div>}
          <div className="chat-scroll" ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions">
            {chat.messages.length === 0 ? (
              <div className="chat-empty">
                <h1>{strings.emptyTitle}</h1>
                <p>{strings.emptyText}</p>
                <div className="suggest">
                  {suggestions.map((s) => <button key={s} type="button" className="chip" dir="auto" onClick={() => void ask(s)}>{s}</button>)}
                </div>
                <p className="hint chat-privacy">Alipur AI can make mistakes. Check important details with the sources shown.</p>
              </div>
            ) : (
              <div className="thread">
                {chat.messages.map((m, i) => (
                  <Bubble key={m.id} message={m} strings={strings} animate={m.id === freshId && i === lastIndex && readMotionPref() !== 'reduced'}
                    onPick={(t) => void ask(t)} onRetry={retry} canRetry={i === lastIndex && !busy} />
                ))}
                {busy && (
                  <div className="msg msg-ai" aria-live="polite">
                    <div className="msg-mark" aria-hidden="true"><Icon name="sparkles" size={16} /></div>
                    <div className="msg-main"><div className="bubble thinking"><span className="dots" aria-hidden="true"><i /><i /><i /></span><span>{strings.thinking}</span></div></div>
                  </div>
                )}
              </div>
            )}
          </div>

          <form className="composer" id="composer" onSubmit={onSubmit}>
            <label className="sr-only" htmlFor="chat-input">{strings.placeholder}</label>
            <textarea id="chat-input" ref={input} className="composer-input" rows={1} value={text} placeholder={strings.placeholder} dir="auto"
              enterKeyHint="send" autoComplete="off" onChange={(e) => setText(e.target.value)} onKeyDown={onKey} aria-invalid={tooLong} />
            {busy ? (
              <button type="button" className="send send-stop" aria-label={strings.stop} onClick={() => abort.current?.abort()}><Icon name="stop" size={18} /></button>
            ) : (
              <button type="submit" className="send" aria-label={strings.send} disabled={!text.trim() || tooLong || !online}><Icon name="arrowUp" size={20} /></button>
            )}
            {text.length > MAX_LEN - 300 && <small className={`count${tooLong ? ' over' : ''}`}>{text.length}/{MAX_LEN}</small>}
          </form>
        </section>
      </div>
    </div>
  )
}
