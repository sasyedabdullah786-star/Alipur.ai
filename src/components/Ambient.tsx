import { useEffect, useRef } from 'react'
import { detectTier } from '../lib/perf'

/** Page-wide atmosphere. Two blurred light blobs drift with scroll via transform only (composited, no repaint). */
export function Ambient() {
  const blue = useRef<HTMLElement>(null)
  const gold = useRef<HTMLElement>(null)
  useEffect(() => {
    if (detectTier() === 'static') return
    let raf = 0
    const update = () => {
      raf = 0
      const max = Math.max(1, document.documentElement.scrollHeight - innerHeight)
      const f = Math.min(1, scrollY / max)
      if (blue.current) blue.current.style.transform = `translate3d(${-f * 18}vmax, ${f * 26}vmax, 0)`
      if (gold.current) gold.current.style.transform = `translate3d(${f * 30}vmax, ${-f * 32}vmax, 0)`
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update) }
    update()
    addEventListener('scroll', onScroll, { passive: true })
    return () => { removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf) }
  }, [])
  return <div className="ambient" aria-hidden="true"><i className="blob-blue" ref={blue} /><i className="blob-gold" ref={gold} /></div>
}
