/** Canvas painter for the hero globe: a slowly rotating dotted sphere with warm "city lights" and a star field. */
export type Palette = { dot: string; dotDim: string; light: string; star: string }
export const palettes: Record<'dark' | 'light', Palette> = {
  dark: { dot: '120,190,255', dotDim: '70,130,230', light: '255,206,96', star: '255,255,255' },
  light: { dot: '16,60,140', dotDim: '40,90,180', light: '214,150,20', star: '16,60,140' },
}

type P = { lat: number; lon: number; lit: boolean; r: number }

export function buildPoints(count: number, seed = 7): P[] {
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
  const pts: P[] = []
  // Fibonacci sphere for even coverage
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2
    const lat = Math.asin(y)
    const lon = (i * Math.PI * (3 - Math.sqrt(5))) % (Math.PI * 2)
    pts.push({ lat, lon, lit: rnd() > 0.93, r: 0.7 + rnd() * 0.9 })
  }
  return pts
}

export function buildStars(count: number, seed = 3) {
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
  return Array.from({ length: count }, () => ({ x: rnd(), y: rnd() * 0.85, r: 0.4 + rnd() * 1.1, ph: rnd() * 6.28, sp: 0.4 + rnd() * 1.2 }))
}

export function drawGlobe(ctx: CanvasRenderingContext2D, w: number, h: number, pts: P[], rot: number, pal: Palette, dpr: number) {
  ctx.clearRect(0, 0, w * dpr, h * dpr)
  const R = Math.min(w, h) / 2
  const cx = w / 2, cy = h / 2
  const k = Math.max(1, R / 420) * 1.35
  const tilt = 0.38
  const ct = Math.cos(tilt), st = Math.sin(tilt)
  ctx.save(); ctx.scale(dpr, dpr)
  for (const p of pts) {
    const lon = p.lon + rot
    const x = Math.cos(p.lat) * Math.sin(lon)
    const y0 = Math.sin(p.lat)
    const z0 = Math.cos(p.lat) * Math.cos(lon)
    const y = y0 * ct - z0 * st
    const z = y0 * st + z0 * ct
    if (z < 0.02) continue
    const a = Math.pow(z, 0.9)
    const px = cx + x * R, py = cy - y * R
    if (p.lit) { ctx.fillStyle = `rgba(${pal.light},${0.35 + a * 0.65})`; ctx.beginPath(); ctx.arc(px, py, p.r * k * 1.4 * (0.6 + a * 0.5), 0, 6.283); ctx.fill() }
    else { const s = p.r * k; ctx.fillStyle = `rgba(${a > 0.5 ? pal.dot : pal.dotDim},${0.22 + a * 0.7})`; ctx.fillRect(px - s * 0.5, py - s * 0.5, s, s) }
  }
  ctx.restore()
}

export function drawStars(ctx: CanvasRenderingContext2D, w: number, h: number, stars: ReturnType<typeof buildStars>, t: number, pal: Palette, dpr: number, twinkle: boolean) {
  ctx.clearRect(0, 0, w * dpr, h * dpr)
  ctx.save(); ctx.scale(dpr, dpr)
  for (const s of stars) {
    const a = twinkle ? 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * s.sp + s.ph)) : 0.7
    ctx.fillStyle = `rgba(${pal.star},${a * 0.85})`
    ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 6.283); ctx.fill()
  }
  ctx.restore()
}
