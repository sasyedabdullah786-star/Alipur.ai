import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Brand } from '../components/Brand'
import { Icon } from '../components/Icon'
import { ThemeButton } from '../components/SiteHeader'
import { ui, chatSuggestions, type FeedbackReasonKey } from '../lib/content'
import { Link, navigate, setTitle, useLocation } from '../lib/router'
import { marjas } from '../lib/brand'
import { chatStore, newId, titleFrom, useChats, type Chat, type Message } from '../lib/chatStore'
import { Markdown } from '../lib/markdown'
import { readMotionPref, useLanguagePref, type Language } from '../lib/prefs'
import { ApiError, sendMessage, submitFeedback, type Citation } from '../services/api'

const LANGS: Array<[Language, string]> = [['en', 'English'], ['kn', 'ಕನ್ನಡ'], ['ur', 'اردو'], ['roman-ur', 'Roman Urdu']]
const MAX_LEN = 2500
const REASON_KEYS: FeedbackReasonKey[] = ['incorrect_information', 'missing_information', 'wrong_language', 'citation_problem']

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
function useReveal(text: string | undefined, enabled: boolean) {
  const safe = typeof text === 'string' ? text : ''
  const [shown, setShown] = useState(enabled ? 0 : safe.length)
  useEffect(() => {
    if (!enabled || shown >= safe.length) return
    const step = Math.max(2, Math.ceil(safe.length / 90))
    const id = window.setTimeout(() => setShown((n) => Math.min(safe.length, n + step)), 16)
    return () => window.clearTimeout(id)
  }, [enabled, shown, safe])
  return { visible: safe.slice(0, shown), done: shown >= safe.length, skip: () => setShown(safe.length) }
}

function formatSourceDate(raw?: string | null) {
  if (!raw) return null
  const ms = Date.parse(raw)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function SourceCard({ source, active, strings }: { source: Citation; active: boolean; strings: (typeof ui)['en'] }) {
  const no = String(source?.id ?? '').replace(/^S/i, '')
  const trustLabel = source.google_search || source.trust_tier === 'google_search'
    ? strings.googleSearchSource
    : source.trust_tier === 'official'
      ? strings.officialSource
      : source.live
        ? strings.liveSource
        : strings.reviewedSource
  const dateStr = formatSourceDate(source.published_at)
  const meta = [
    source.publisher,
    trustLabel,
    source.category.replace(/_/g, ' '),
    source.authority ? `Marja: ${source.authority}` : null,
    source.section_heading ? `Section: ${source.section_heading}` : null,
    source.page_number != null ? `Page ${source.page_number}` : null,
    dateStr ? `${strings.updatedLabel}: ${dateStr}` : null,
    source.machine_translated && source.original_language ? `${strings.translatedSource} ${source.original_language}` : null,
  ].filter(Boolean).join(' · ')
  return (
    <li className={`src${active ? ' is-active' : ''}`} id={`src-${source.id}`}>
      <span className="src-no">{no}</span>
      <div className="src-body">
        <b>{source.title}</b>
        <small>{meta}</small>
        {source.excerpt && <blockquote dir="auto">{source.excerpt}</blockquote>}
        {source.url && <a className="text-link" href={source.url} target="_blank" rel="noopener noreferrer">Open source <Icon name="arrowUpRight" size={14} /></a>}
      </div>
    </li>
  )
}

function prefersReducedMotion() {
  return readMotionPref() === 'reduced' || (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

function Bubble({ message, prevQuestion, language, strings, animate, onPick, onRetry, canRetry, onFeedbackSaved }: {
  message: Message
  prevQuestion?: string
  language: Language
  strings: (typeof ui)['en']
  animate: boolean
  onPick: (text: string) => void
  onRetry: () => void
  canRetry: boolean
  onFeedbackSaved: (msgId: string, rating: 'helpful' | 'not_helpful') => void
}) {
  const [active, setActive] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(false)
  const [fbOpen, setFbOpen] = useState(false)
  const [fbReason, setFbReason] = useState<FeedbackReasonKey>('incorrect_information')
  const [fbComment, setFbComment] = useState('')
  const [fbHp, setFbHp] = useState('')
  const [fbBusy, setFbBusy] = useState(false)
  const [fbError, setFbError] = useState('')
  const isUser = message.role === 'user'
  const sources = message.sources || []
  const tr = message.transparency
  const poweredBy = message.powered_by || tr?.powered_by || (sources.some((s) => !s.google_search && s.trust_tier !== 'google_search') ? 'ABD"I' : null)
  const displayMarkdown = !isUser && !message.error && poweredBy
    ? String(message.text || '').replace(/\n{1,2}(?:_|\*\*)?Powered by (?:Google|ABD["“”']?I)(?:_|\*\*)?\s*$/i, '').trim()
    : message.text
  const reveal = useReveal(displayMarkdown, animate && !isUser && !message.error)
  const marjaName = tr?.marja_isolated || message.authority

  if (isUser) return <div className="msg msg-user"><div className="bubble" dir="auto">{message.text}</div></div>

  const cite = (id: string) => { setActive(id); setOpen(true); requestAnimationFrame(() => document.getElementById(`src-${id}`)?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })) }
  const copy = async () => { try { await navigator.clipboard.writeText(message.text); setCopied(true); setTimeout(() => setCopied(false), 1600) } catch { /* clipboard unavailable */ } }

  const sendFeedback = async (rating: 'helpful' | 'not_helpful', reason?: FeedbackReasonKey) => {
    if (fbBusy || message.feedbackGiven) return
    setFbBusy(true)
    setFbError('')
    try {
      await submitFeedback({
        rating,
        reason: rating === 'helpful' ? 'helpful' : (reason || fbReason),
        comment: rating === 'not_helpful' ? fbComment.trim().slice(0, 350) : undefined,
        question: prevQuestion?.slice(0, 220),
        answer_excerpt: message.text.slice(0, 220),
        language,
        detected_language: tr?.detected_input_language || null,
        category: message.category || 'general',
        authority: marjaName || null,
        confidence: tr?.confidence || message.confidence || 'none',
        evidence_level: tr?.evidence_level || null,
        source_refs: sources.slice(0, 5).map((s) => ({
          source_id: s.source_id || s.id,
          source_name: s.publisher || s.title,
          document_id: s.document_id || null,
          title: s.title,
          publisher: s.publisher,
        })),
        ...(fbHp ? { website: fbHp } : {}),
      } as Parameters<typeof submitFeedback>[0])
      onFeedbackSaved(message.id, rating)
      setFbOpen(false)
      setFbComment('')
    } catch (error) {
      setFbError(error instanceof ApiError ? error.message : 'Feedback could not be submitted right now.')
    } finally {
      setFbBusy(false)
    }
  }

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
            {marjaName && (
              <div className="msg-badges">
                <span className="msg-tag">{strings.marjaLabel}: {marjaName}</span>
              </div>
            )}
            {message.notice === 'not_a_fatwa' && <p className="msg-note"><Icon name="info" size={15} /><span>{strings.notFatwa}</span></p>}
            {tr?.evidence_level === 'insufficient_evidence' && (
              <p className="msg-note"><Icon name="info" size={15} /><span>{strings.insufficientEvidence}</span></p>
            )}
            {tr?.evidence_level === 'limited_evidence' && (
              <p className="msg-note"><Icon name="info" size={15} /><span>{strings.limitedEvidence}</span></p>
            )}
            {tr?.official_translation_warning ? (
              <p className="msg-note"><Icon name="info" size={15} /><span>{strings.marjaTranslationWarning}</span></p>
            ) : tr?.machine_translated_answer ? (
              <p className="msg-note"><Icon name="info" size={15} /><span>{strings.machineTranslated}</span></p>
            ) : null}
            {message.kind === 'answer' && !message.notice && sources.length === 0 && tr?.evidence_level !== 'insufficient_evidence' && (
              <p className="msg-note"><Icon name="info" size={15} /><span>{poweredBy === 'Google' ? strings.googleGeneralNote : strings.general}</span></p>
            )}
            {sources.length > 0 && (
              <div className="srcs">
                <button type="button" className="srcs-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
                  <Icon name="book" size={16} /> {strings.sources} ({sources.length}) <Icon name="chevronDown" size={16} />
                </button>
                {open && <ol className="src-list">{sources.map((s) => <SourceCard key={s.id} source={s} active={active === s.id} strings={strings} />)}</ol>}
              </div>
            )}
            {message.kind !== 'clarification' && poweredBy && (
              <p className="msg-powered">Powered by <strong>{poweredBy}</strong></p>
            )}
            <div className="msg-tools">
              <button type="button" className="icon-btn icon-btn-sm" onClick={copy} aria-label={copied ? 'Copied' : 'Copy answer'}><Icon name={copied ? 'check' : 'copy'} size={16} /></button>
              {message.kind !== 'clarification' && (
                message.feedbackGiven ? (
                  <span className="fb-done"><Icon name="check" size={14} /> {strings.feedbackThanks}</span>
                ) : (
                  <div className="fb-row">
                    <button type="button" className="fb-btn" disabled={fbBusy} aria-label={strings.helpful} onClick={() => void sendFeedback('helpful')}>
                      <Icon name="thumbsUp" size={15} /> <span>{strings.helpful}</span>
                    </button>
                    <button type="button" className={`fb-btn${fbOpen ? ' is-open' : ''}`} disabled={fbBusy} aria-expanded={fbOpen} aria-label={strings.notHelpful} onClick={() => { setFbOpen((v) => !v); setFbError('') }}>
                      <Icon name="thumbsDown" size={15} /> <span>{strings.notHelpful}</span>
                    </button>
                  </div>
                )
              )}
            </div>
            {fbOpen && !message.feedbackGiven && (
              <form className="fb-form" onSubmit={(e) => { e.preventDefault(); void sendFeedback('not_helpful', fbReason) }}>
                <b className="fb-title">{strings.feedbackTitle}</b>
                <div className="fb-reasons" role="radiogroup" aria-label={strings.feedbackTitle}>
                  {REASON_KEYS.map((rk) => (
                    <button
                      key={rk}
                      type="button"
                      className={`fb-chip${fbReason === rk ? ' is-on' : ''}`}
                      onClick={() => setFbReason(rk)}
                    >
                      {strings.reasons[rk]}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  className="sr-only"
                  aria-hidden="true"
                  value={fbHp}
                  onChange={(e) => setFbHp(e.target.value)}
                />
                <input
                  type="text"
                  className="fb-input"
                  dir="auto"
                  maxLength={350}
                  value={fbComment}
                  onChange={(e) => setFbComment(e.target.value)}
                  placeholder={strings.feedbackPlaceholder}
                  aria-label={strings.feedbackPlaceholder}
                />
                {fbError && <small className="fb-err" role="alert">{fbError}</small>}
                <div className="fb-actions">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={fbBusy}>{strings.sendFeedback}</button>
                  <button type="button" className="btn btn-sm" disabled={fbBusy} onClick={() => setFbOpen(false)}>{strings.cancel}</button>
                </div>
              </form>
            )}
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
      const rawAnswer = typeof reply?.answer === 'string' ? reply.answer.trim() : ''
      const answerText = rawAnswer || (
        reply?.sources?.length
          ? `Here are the approved sources related to "${message}":\n\n${reply.sources.slice(0, 2).map((s, idx) => `- **${s.title}** [S${idx + 1}]`).join('\n')}`
          : "I couldn't find a detailed answer for that query yet. Could you clarify what specific detail you would like to know?"
      )
      const aiMsg: Message = {
        id: newId(),
        role: 'assistant',
        text: answerText,
        sources: reply.sources || [],
        notice: reply.notice,
        kind: reply.kind,
        confidence: reply.confidence,
        category: reply.category,
        authority: reply.authority,
        powered_by: reply.powered_by || reply.transparency?.powered_by,
        transparency: reply.transparency,
        at: Date.now(),
      }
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

  const markFeedbackSaved = useCallback((msgId: string, rating: 'helpful' | 'not_helpful') => {
    const cur = chatRef.current
    const updatedMessages = cur.messages.map((m) => (m.id === msgId ? { ...m, feedbackGiven: rating } : m))
    commit({ ...cur, messages: updatedMessages })
  }, [commit])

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
                <p className="hint" dir="auto">{strings.guideText}</p>
                <div className="suggest">
                  {suggestions.map((s) => <button key={s} type="button" className="chip" dir="auto" onClick={() => void ask(s)}>{s}</button>)}
                </div>
                <p className="hint chat-privacy">Alipur AI can make mistakes. Check important details with the sources shown.</p>
              </div>
            ) : (
              <div className="thread">
                {chat.messages.map((m, i) => {
                  const prevUser = m.role === 'assistant'
                    ? [...chat.messages.slice(0, i)].reverse().find((x) => x.role === 'user')?.text
                    : undefined
                  return (
                    <Bubble key={m.id} message={m} prevQuestion={prevUser} language={language} strings={strings}
                      animate={m.id === freshId && i === lastIndex && !prefersReducedMotion()}
                      onPick={(t) => void ask(t)} onRetry={retry} canRetry={i === lastIndex && !busy}
                      onFeedbackSaved={markFeedbackSaved} />
                  )
                })}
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
