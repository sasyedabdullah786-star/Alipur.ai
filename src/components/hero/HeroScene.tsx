import { useEffect, useRef, useState, type RefObject } from 'react'
import { createFrameGovernor, detectTier, rememberLite, type Tier } from '../../lib/perf'
import { useTheme } from '../../lib/prefs'
import { Architecture } from './Architecture'
import { Ring } from './Ring'
import { buildPoints, buildStars, drawGlobe, drawStars, palettes } from './globe'

/** Sets --p (scroll progress through the hero, 0→1) and --mx/--my (pointer, −1→1) for CSS parallax. */
export function useHeroMotion(root: RefObject<HTMLElement | null>, tier: Tier) {
  useEffect(() => {
    const el = root.current
    if (!el || tier === 'static') return
    let raf = 0, tx = 0, ty = 0, cx = 0, cy = 0, running = true
    const fine = matchMedia('(hover: hover) and (pointer: fine)').matches && tier === 'full'
    const onScroll = () => { const r = el.getBoundingClientRect(); el.style.setProperty('--p', Math.max(0, Math.min(1, -r.top / Math.max(1, r.height))).toFixed(3)) }
    const onMove = (e: PointerEvent) => { tx = (e.clientX / innerWidth - 0.5) * 2; ty = (e.clientY / innerHeight - 0.5) * 2 }
    const loop = () => {
      if (!running) return
      cx += (tx - cx) * 0.06; cy += (ty - cy) * 0.06
      el.style.setProperty('--mx', cx.toFixed(3)); el.style.setProperty('--my', cy.toFixed(3))
      raf = requestAnimationFrame(loop)
    }
    onScroll()
    addEventListener('scroll', onScroll, { passive: true })
    if (fine) { addEventListener('pointermove', onMove, { passive: true }); raf = requestAnimationFrame(loop) }
    return () => { running = false; cancelAnimationFrame(raf); removeEventListener('scroll', onScroll); removeEventListener('pointermove', onMove) }
  }, [root, tier])
}

function useVisible(ref: RefObject<HTMLElement | null>) {
  const [v, setV] = useState(true)
  useEffect(() => {
    const el = ref.current
    if (!el || !('IntersectionObserver' in window)) return
    const io = new IntersectionObserver(([e]) => setV(e.isIntersecting), { rootMargin: '80px' })
    io.observe(el)
    return () => io.disconnect()
  }, [ref])
  return v
}

function fit(canvas: HTMLCanvasElement, dprCap: number) {
  const dpr = Math.min(devicePixelRatio || 1, dprCap)
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
  return { w, h, dpr }
}

/** Full-bleed star field behind the hero (dark theme only — a light sky has no stars). */
export function HeroSky({ tier }: { tier: Tier }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const visible = useVisible(canvas)
  const { resolved } = useTheme()
  useEffect(() => {
    const c = canvas.current
    if (!c || resolved !== 'dark') return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const stars = buildStars(tier === 'full' ? (innerWidth < 700 ? 70 : 150) : 55)
    let size = fit(c, 1.5), raf = 0, last = 0
    const pal = palettes.dark
    const draw = (t: number) => drawStars(ctx, size.w, size.h, stars, t / 1000, pal, size.dpr, tier === 'full')
    const onResize = () => { size = fit(c, 1.5); draw(performance.now()) }
    draw(0)
    addEventListener('resize', onResize)
    const loop = (t: number) => { raf = requestAnimationFrame(loop); if (t - last > 120) { last = t; draw(t) } }
    if (tier === 'full' && visible) raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', onResize) }
  }, [tier, visible, resolved])
  return <canvas ref={canvas} className="hero-sky" aria-hidden="true" />
}

/** Globe + stylised architecture + orbit rings. Pure CSS transforms and one 2D canvas — no WebGL, so there is nothing to fail on old phones. */
export function HeroScene({ tier, onSlow }: { tier: Tier; onSlow: () => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const visible = useVisible(wrap)
  const { resolved } = useTheme()
  const motion = tier !== 'static'

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    let size = fit(c, tier === 'full' ? 1.75 : 1.25)
    const count = () => Math.round(Math.min(1300, Math.max(260, (size.w * size.h) / (tier === 'full' ? 330 : 700))))
    let pts = buildPoints(count())
    const pal = palettes[resolved]
    let rot = 0.9, raf = 0, last = performance.now(), acc = 0
    const governor = createFrameGovernor(() => { rememberLite(); onSlow() })
    const draw = () => drawGlobe(ctx, size.w, size.h, pts, rot, pal, size.dpr)
    const onResize = () => { size = fit(c, tier === 'full' ? 1.75 : 1.25); pts = buildPoints(count()); draw() }
    draw()
    addEventListener('resize', onResize)
    const frameGap = tier === 'full' ? 0 : 50
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop)
      const dt = t - last; last = t
      governor(dt)
      acc += dt
      if (acc < frameGap) return
      rot += acc * 0.000045; acc = 0 // one full turn in ≈ 2.3 minutes: slow and calm
      draw()
    }
    if (motion && visible) raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', onResize) }
  }, [tier, motion, visible, resolved, onSlow])

  return (
    <div className={`hero-scene tier-${tier}`} ref={wrap}>
      <div className="layer layer-globe"><div className="globe"><canvas ref={canvas} aria-hidden="true" /><span className="globe-shade" /></div></div>
      <div className="layer layer-ring-blue"><Ring half="back" motion={tier === 'full'} tone="blue" className="ring-big" /></div>
      <div className="layer layer-ring-back"><Ring half="back" motion={tier !== 'static'} /></div>
      <div className="layer layer-arch"><Architecture /></div>
      <div className="layer layer-ring-front"><Ring half="front" motion={tier !== 'static'} /></div>
      <div className="layer layer-ring-blue front"><Ring half="front" motion={tier === 'full'} tone="blue" className="ring-big" /></div>
    </div>
  )
}

export { detectTier }
