import type { ReactNode } from 'react'
import type { Citation } from '../services/api'

/**
 * A small, safe renderer for model answers: paragraphs, bullet/numbered lists, **bold**, *italic*, `code`,
 * https links and [S1] citation markers. It builds React elements only (never raw HTML), so model output
 * cannot inject markup or scripts.
 */
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[S\d{1,2}\]|\[[^\]\n]{1,120}\]\(https:\/\/[^\s)]{1,300}\)|\*[^*\n]+\*)/g

function inline(text: string, sources: Citation[], onCite: (id: string) => void, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  text.split(INLINE).forEach((part, i) => {
    if (!part) return
    const key = `${keyBase}-${i}`
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) out.push(<strong key={key}>{part.slice(2, -2)}</strong>)
    else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) out.push(<code key={key}>{part.slice(1, -1)}</code>)
    else if (/^\[S\d{1,2}\]$/.test(part)) {
      const id = part.slice(1, -1)
      if (sources.some((s) => s.id === id)) out.push(<button key={key} type="button" className="cite-btn" onClick={() => onCite(id)} aria-label={`Source ${id.slice(1)}`}>{id.slice(1)}</button>)
    } else if (/^\[[^\]]+\]\(https:\/\//.test(part)) {
      const m = /^\[([^\]]+)\]\((https:\/\/[^)]+)\)$/.exec(part)
      if (m) out.push(<a key={key} href={m[2]} target="_blank" rel="noopener noreferrer nofollow">{m[1]}</a>)
      else out.push(part)
    } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) out.push(<em key={key}>{part.slice(1, -1)}</em>)
    else out.push(part)
  })
  return out
}

export function Markdown({ text, sources = [], onCite = () => {} }: { text: string; sources?: Citation[]; onCite?: (id: string) => void }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let para: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  const flushPara = () => { if (para.length) { const i = blocks.length; blocks.push(<p key={i}>{inline(para.join(' '), sources, onCite, `p${i}`)}</p>); para = [] } }
  const flushList = () => {
    if (!list) return
    const i = blocks.length
    const items = list.items.map((item, j) => <li key={j}>{inline(item, sources, onCite, `l${i}-${j}`)}</li>)
    blocks.push(list.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>)
    list = null
  }
  for (const raw of lines) {
    const line = raw.trim()
    const bullet = /^[-*•]\s+(.*)$/.exec(line)
    const numbered = /^\d{1,2}[.)]\s+(.*)$/.exec(line)
    const heading = /^#{1,4}\s+(.*)$/.exec(line)
    if (!line) { flushPara(); flushList() }
    else if (bullet || numbered) {
      flushPara()
      const ordered = Boolean(numbered)
      if (list && list.ordered !== ordered) flushList()
      if (!list) list = { ordered, items: [] }
      list.items.push((bullet || numbered)![1])
    } else if (heading) { flushPara(); flushList(); const i = blocks.length; blocks.push(<p key={i} className="md-h"><strong>{inline(heading[1], sources, onCite, `h${i}`)}</strong></p>) }
    else { flushList(); para.push(line) }
  }
  flushPara(); flushList()
  return <div className="md" dir="auto">{blocks}</div>
}
