/**
 * Ambient particle field for the cinematic stage: a 2D canvas with a cheap
 * perspective projection. Particles stream towards the viewer as the camera advances.
 * Gold and electric-blue motes only — refined, sparse, never decorative noise.
 */
type Mote = { x: number; y: number; z: number; r: number; tint: 0 | 1 | 2 }

const COLORS = ['239,191,36', '77,163,255', '220,230,255'] as const

export function createParticleField(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { alpha: true })
  let motes: Mote[] = []
  let width = 0
  let height = 0
  let dpr = 1

  const seed = (count: number) => {
    motes = Array.from({ length: count }, () => ({
      x: Math.random() * 2 - 1,
      y: Math.random() * 2 - 1,
      z: Math.random(),
      r: 0.6 + Math.random() * 1.5,
      tint: (Math.random() < 0.34 ? 0 : Math.random() < 0.5 ? 1 : 2) as 0 | 1 | 2,
    }))
  }

  return {
    available: Boolean(ctx),
    resize(w: number, h: number, count: number) {
      width = w
      height = h
      dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      if (motes.length !== count) seed(count)
    },
    /** cam: camera position (0…3); time: ms */
    draw(cam: number, time: number) {
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const cx = width / 2
      const cy = height * 0.46
      const spread = Math.max(width, height) * 0.62
      for (const m of motes) {
        // depth wraps: moving the camera forward pulls motes towards the viewer
        let z = (m.z - cam * 0.2 - time / 90000) % 1
        if (z < 0) z += 1
        const depth = 0.12 + z * 0.88
        const scale = 0.22 / depth
        const px = cx + m.x * spread * scale * 0.5
        const py = cy + m.y * spread * scale * 0.5
        if (px < -8 || px > width + 8 || py < -8 || py > height + 8) continue
        const alpha = Math.min(1, (1 - z) * 1.1) * Math.min(1, z * 6) * 0.7
        ctx.fillStyle = `rgba(${COLORS[m.tint]},${alpha.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(px, py, m.r * Math.min(2.4, scale * 1.1), 0, Math.PI * 2)
        ctx.fill()
      }
    },
    clear() { ctx?.clearRect(0, 0, width, height) },
  }
}
