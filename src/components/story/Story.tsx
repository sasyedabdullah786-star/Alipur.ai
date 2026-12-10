import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { Icon } from '../Icon'
import { assets, links } from '../../lib/brand'
import { navigate } from '../../lib/router'
import { createFrameGovernor, detectTier, rememberLite, type Tier } from '../../lib/perf'
import {
  GAP_PX, STOPS, activeStop, cameraZ, captionOpacity, captionShift, clamp01, introPose,
  particleCount, plateFrame, smoothstep, spotlightOpacity,
} from '../../lib/choreography'
import { createParticleField } from './particles'

/** Scenes that appear as plates in the corridor. The 4th stop is the product itself. */
const plates = [
  { id: 'alipur', img: assets.alipur, alt: 'Alipur AI — the official Alipur logo', cls: 'plate-alipur', w: 1215, h: 1024 },
  { id: 'abdi', img: assets.abdi, alt: "ABDI — Abdullah's Intelligence, official logo", cls: 'plate-abdi', w: 1770, h: 1602 },
  { id: 'abdixcode', img: assets.abdiXCode, alt: 'ABDI X CODE — website development agency logo', cls: 'plate-xcode', w: 710, h: 350 },
] as const

const railLabels = ['Alipur AI', 'ABDI', 'ABDI X CODE', 'Ask']
const prompts = ['Where is Alipur and how do I get there?', 'Explain wudu step by step in simple words', 'What is the difference between Marjas?']

function AskForm({ inputId }: { inputId: string }) {
  const [value, setValue] = useState('')
  const go = (event?: FormEvent, text = value) => {
    event?.preventDefault()
    const q = text.trim()
    navigate(q ? `/chat?message=${encodeURIComponent(q)}` : '/chat')
  }
  return (
    <div className="ask">
      <form className="ask-form" onSubmit={go}>
        <label htmlFor={inputId} className="sr-only">Ask Alipur AI a question</label>
        <input id={inputId} className="ask-input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Ask in English, Kannada or Urdu…" enterKeyHint="send" autoComplete="off" />
        <button className="ask-send" type="submit" aria-label="Ask"><Icon name="arrowUp" size={20} stroke={2.2} /></button>
      </form>
      <div className="ask-chips">
        {prompts.map((p) => <button key={p} type="button" className="ask-chip" onClick={() => go(undefined, p)}>{p}</button>)}
      </div>
    </div>
  )
}

/** Reduced-motion version: the same story as a calm vertical sequence. No motion, no pinning. */
function StaticStory() {
  return (
    <section className="story-static" aria-label="Alipur AI brand story">
      <div className="story-static-inner container">
        <header className="ss-intro">
          <p className="ss-eyebrow">Alipur AI</p>
          <h1>Knowledge, closer to home.</h1>
          <p className="ss-lede">A community assistant for Alipur. Ask about local life, Shia Islamic learning and everyday questions — every answer shows where it came from.</p>
        </header>
        <div className="ss-plate plate-face"><img src={assets.alipur} alt="Alipur AI — the official Alipur logo" width="1215" height="1024" decoding="async" /></div>
        <div className="ss-scene">
          <div className="ss-plate plate-face"><img src={assets.abdi} alt="ABDI — Abdullah's Intelligence, official logo" width="1770" height="1602" loading="lazy" decoding="async" /></div>
          <div><p className="ss-eyebrow">Abdullah’s Intelligence</p><h2>A venture by ABDI.</h2><p>Alipur AI is created under ABDI — Abdullah’s Intelligence.</p><a className="link-arrow" href={links.abdi} target="_blank" rel="noopener noreferrer">abdi.is-best.net <Icon name="arrowUpRight" size={16} /></a></div>
        </div>
        <div className="ss-scene">
          <div className="ss-plate plate-face ss-wide"><img src={assets.abdiXCode} alt="ABDI X CODE — website development agency logo" width="710" height="350" loading="lazy" decoding="async" /></div>
          <div><p className="ss-eyebrow">ABDI X CODE</p><h2>Built with ABDI X CODE.</h2><p>Website and product development by ABDI X CODE, a website development agency.</p><a className="link-arrow" href={links.abdiXCode} target="_blank" rel="noopener noreferrer">abdi-x-code.great-site.net <Icon name="arrowUpRight" size={16} /></a></div>
        </div>
        <div className="ss-ask" id="ask">
          <h2>What would you like to know?</h2>
          <AskForm inputId="ask-static" />
        </div>
      </div>
    </section>
  )
}

export function Story() {
  const [tier, setTier] = useState<Tier>(() => detectTier())

  // Live reaction to the OS "reduce motion" setting.
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setTier(detectTier())
    media.addEventListener('change', on)
    return () => media.removeEventListener('change', on)
  }, [])

  if (tier === 'static') return <StaticStory />
  return <CinematicStage key={tier} tier={tier} onDowngrade={() => { rememberLite(); setTier('lite') }} />
}

function CinematicStage({ tier, onDowngrade }: { tier: Exclude<Tier, 'static'>; onDowngrade: () => void }) {
  const section = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const plateEls = useRef<Array<HTMLDivElement | null>>([])
  const capEls = useRef<Array<HTMLDivElement | null>>([])
  const spotEls = useRef<Array<HTMLDivElement | null>>([])
  const railEls = useRef<Array<HTMLButtonElement | null>>([])
  const foot = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)

  const lengthVh = useMemo(() => (window.innerWidth < 700 ? 470 : 560), [])

  useEffect(() => {
    const sectionEl = section.current, stageEl = stage.current
    if (!sectionEl || !stageEl) return
    const full = tier === 'full'
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches

    let raf = 0, last = performance.now(), target = 0, smooth = 0
    let width = stageEl.clientWidth, height = stageEl.clientHeight
    let visible = true
    let px = 0, py = 0, tx = 0, ty = 0
    let introStart = 0, introDone = false
    const particles = full && canvas.current ? createParticleField(canvas.current) : null
    const governor = createFrameGovernor(() => onDowngrade())

    const measure = () => {
      const rect = sectionEl.getBoundingClientRect()
      const range = Math.max(1, rect.height - window.innerHeight)
      target = clamp01(-rect.top / range)
      const inStage = rect.bottom > 0 && rect.top < window.innerHeight
      document.documentElement.dataset.stage = rect.bottom > 72 ? 'on' : 'off'
      visible = inStage
    }

    const sizeUp = () => {
      width = stageEl.clientWidth
      height = stageEl.clientHeight
      particles?.resize(width, height, particleCount(width, height, tier))
      measure()
      schedule()
    }

    const apply = (cam: number, introT: number, time: number) => {
      const intro = introPose(introT)
      plates.forEach((_, k) => {
        const el = plateEls.current[k]
        if (!el) return
        const f = plateFrame(k, cam)
        let opacity = f.opacity, z = f.z, rotY = f.rotY, rotX = f.rotX
        if (k === 0) { opacity *= intro.opacity; z += intro.z; rotY += intro.rotY; rotX += intro.rotX }
        const focus = clamp01(f.opacity)
        if (full) {
          rotY += px * 6 * focus
          rotX += -py * 4 * focus
        }
        const bob = full ? Math.sin(time / 1700 + k * 1.7) * 4 * focus : 0
        el.style.opacity = opacity.toFixed(3)
        el.style.visibility = opacity < 0.01 ? 'hidden' : 'visible'
        el.style.transform = `translate3d(${(f.x * width).toFixed(1)}px,${bob.toFixed(1)}px,${z.toFixed(1)}px) rotateY(${rotY.toFixed(2)}deg) rotateX(${rotX.toFixed(2)}deg)`
        if (k === 0) { el.style.setProperty('--sheen', intro.sheen.toFixed(3)); el.style.setProperty('--halo', intro.halo.toFixed(3)) }
      })
      capEls.current.forEach((el, k) => {
        if (!el) return
        let o = captionOpacity(k, cam)
        if (k === 0) o *= smoothstep(0.5, 0.9, introT)
        el.style.opacity = o.toFixed(3)
        el.style.transform = `translate3d(0,${captionShift(k, cam).toFixed(1)}px,0)`
        el.style.visibility = o < 0.01 ? 'hidden' : 'visible'
        el.toggleAttribute('inert', o < 0.5)
      })
      spotEls.current.forEach((el, k) => {
        if (!el) return
        let o = spotlightOpacity(k, cam)
        if (k === 0) o *= smoothstep(0, 0.6, introT)
        el.style.opacity = o.toFixed(3)
      })
      const active = activeStop(cam)
      railEls.current.forEach((el, k) => el?.setAttribute('aria-current', k === active ? 'step' : 'false'))
      if (foot.current) foot.current.style.opacity = (1 - smoothstep(0.02, 0.1, smooth)).toFixed(2)
      stageEl.dataset.stop = String(active)
      particles?.draw(cam, time)
    }

    const frame = (now: number) => {
      raf = 0
      const dt = Math.min(64, now - last)
      last = now
      smooth += (target - smooth) * (1 - Math.exp(-dt / 105))
      if (Math.abs(target - smooth) < 0.00015) smooth = target
      px += (tx - px) * (1 - Math.exp(-dt / 160))
      py += (ty - py) * (1 - Math.exp(-dt / 160))
      const introT = introDone ? 1 : clamp01((now - introStart) / 2300)
      if (introT >= 1) introDone = true
      apply(cameraZ(smooth), introT, now)
      if (introDone) governor(dt)
      const settling = smooth !== target || !introDone || Math.abs(tx - px) > 0.002 || Math.abs(ty - py) > 0.002
      // Idle motion (bobbing, drifting particles) only on the full tier and only while the stage is on screen.
      if (settling || (full && visible && !document.hidden)) schedule()
    }
    function schedule() { if (!raf) raf = requestAnimationFrame(frame) }

    const onScroll = () => { measure(); schedule() }
    const onMove = (event: PointerEvent) => {
      if (!canHover || event.pointerType !== 'mouse') return
      tx = (event.clientX / window.innerWidth) * 2 - 1
      ty = (event.clientY / window.innerHeight) * 2 - 1
      schedule()
    }
    const onVisibility = () => { if (!document.hidden) { last = performance.now(); schedule() } }

    measure()
    // Returning visitors who refresh mid-page skip the intro and land exactly where they were.
    if (target > 0.02) { introDone = true; smooth = target }
    sizeUp()

    const start = () => {
      introStart = performance.now() + 250
      setReady(true)
      schedule()
    }
    // Wait for the first logo to decode so the reveal never starts on an empty plate.
    const first = plateEls.current[0]?.querySelector('img')
    let started = false
    const go = () => { if (!started) { started = true; start() } }
    if (first?.complete) go()
    else { first?.addEventListener('load', go, { once: true }); window.setTimeout(go, 1500) }

    const resizeObserver = new ResizeObserver(sizeUp)
    resizeObserver.observe(stageEl)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(raf)
      resizeObserver.disconnect()
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('visibilitychange', onVisibility)
      particles?.clear()
      delete document.documentElement.dataset.stage
    }
  }, [tier, onDowngrade])

  const goToStop = (k: number) => {
    const el = section.current
    if (!el) return
    const range = el.offsetHeight - window.innerHeight
    // land in the middle of the stop's rest period
    const p = k >= STOPS ? 1 : (k + 0.2) / STOPS
    window.scrollTo({ top: el.offsetTop + range * p, behavior: 'smooth' })
  }
  const skip = () => document.getElementById('what')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const style = { '--story-len': `${lengthVh}svh`, '--gap': `${GAP_PX}px` } as CSSProperties

  return (
    <section ref={section} className={`story story-${tier}${ready ? ' is-ready' : ''}`} style={style} aria-label="Alipur AI brand story">
      <div className="story-stage" ref={stage}>
        <canvas ref={canvas} className="story-canvas" aria-hidden="true" />
        <div className="story-spots" aria-hidden="true">
          <div className="spot spot-gold" ref={(el) => { spotEls.current[0] = el }} />
          <div className="spot spot-cool" ref={(el) => { spotEls.current[1] = el }} />
          <div className="spot spot-blue" ref={(el) => { spotEls.current[2] = el }} />
          <div className="spot spot-dawn" ref={(el) => { spotEls.current[3] = el }} />
        </div>
        <div className="story-floor" aria-hidden="true" />

        <div className="story-world">
          {plates.map((plate, k) => (
            <div key={plate.id} className={`plate ${plate.cls}`} ref={(el) => { plateEls.current[k] = el }}>
              {k === 0 && <div className="plate-halo" aria-hidden="true" />}
              <div className="plate-body">
                <span className="plate-edge e1" aria-hidden="true" />
                <span className="plate-edge e2" aria-hidden="true" />
                <div className="plate-face">
                  <img src={plate.img} alt={plate.alt} width={plate.w} height={plate.h} decoding="async" fetchPriority={k === 0 ? 'high' : 'low'} draggable={false} />
                  <span className="plate-sheen" aria-hidden="true" />
                </div>
              </div>
              <span className="plate-shadow" aria-hidden="true" />
            </div>
          ))}
        </div>

        <div className="story-caps">
          <div className="cap" ref={(el) => { capEls.current[0] = el }}>
            <p className="cap-eyebrow gold">Alipur AI</p>
            <h1>Knowledge, closer to home.</h1>
            <p className="cap-text">A community assistant for Alipur. Ask about local life, Shia Islamic learning and everyday questions — every answer shows where it came from.</p>
          </div>
          <div className="cap" ref={(el) => { capEls.current[1] = el }}>
            <p className="cap-eyebrow">ABDI — Abdullah’s Intelligence</p>
            <h2>A venture by ABDI.</h2>
            <p className="cap-text">Alipur AI is created under ABDI, the official identity of Abdullah’s Intelligence.</p>
            <a className="cap-link" href={links.abdi} target="_blank" rel="noopener noreferrer">abdi.is-best.net <Icon name="arrowUpRight" size={16} /></a>
          </div>
          <div className="cap" ref={(el) => { capEls.current[2] = el }}>
            <p className="cap-eyebrow blue">ABDI X CODE</p>
            <h2>Built with ABDI X CODE.</h2>
            <p className="cap-text">The website and product engineering come from ABDI X CODE, a website development agency.</p>
            <a className="cap-link" href={links.abdiXCode} target="_blank" rel="noopener noreferrer">abdi-x-code.great-site.net <Icon name="arrowUpRight" size={16} /></a>
          </div>
          <div className="cap cap-ask" ref={(el) => { capEls.current[3] = el }} id="ask">
            <p className="cap-eyebrow gold">Now, ask</p>
            <h2>What would you like to know?</h2>
            <AskForm inputId="ask-stage" />
          </div>
        </div>

        <nav className="story-rail" aria-label="Story chapters">
          {railLabels.map((label, k) => (
            <button key={label} ref={(el) => { railEls.current[k] = el }} className="rail-dot" onClick={() => goToStop(k)} aria-label={`Go to ${label}`}>
              <span className="rail-label">{label}</span>
            </button>
          ))}
        </nav>

        <div className="story-foot" ref={foot}>
          <span className="scroll-cue"><Icon name="arrowDown" size={16} /> Scroll</span>
          <button className="skip" onClick={skip}>Skip intro</button>
        </div>
      </div>
    </section>
  )
}
