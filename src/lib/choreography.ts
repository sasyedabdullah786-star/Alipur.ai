/**
 * Choreography for the opening brand story.
 *
 * One virtual camera dollies along a corridor with four stops:
 *   0 Alipur AI  →  1 ABDI  →  2 ABDI X CODE  →  3 the product (ask box)
 * Scroll progress p ∈ [0,1] maps to camera position `cam` ∈ [0,3]. Each segment
 * holds still first (so the viewer can read), then glides to the next stop.
 *
 * Everything here is pure maths so it can be unit-tested and reused by every
 * rendering tier (full / lite). Rendering code only applies the numbers.
 */

export const STOPS = 3
/** Share of each segment that the camera rests on its stop before gliding. */
export const HOLD = 0.42
/** Depth between two plates, in CSS pixels (perspective is applied by the stage). */
export const GAP_PX = 560

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Hermite smoothstep; works for a < b and for a > b (reverse). */
export function smoothstep(a: number, b: number, v: number) {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)
export const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4)

/** Scroll progress → camera position (0…STOPS), with a rest at every stop. */
export function cameraZ(p: number) {
  const u = clamp01(p) * STOPS
  const k = Math.min(Math.floor(u), STOPS - 1)
  const f = u - k
  const glide = clamp01((f - HOLD) / (1 - HOLD))
  return k + easeInOutCubic(glide)
}

/** Which stop the viewer is nearest to. */
export const activeStop = (cam: number) => Math.round(clamp01(cam / STOPS) * STOPS)

export type PlateFrame = {
  opacity: number
  /** horizontal drift as a fraction of stage width */
  x: number
  /** depth in px (negative = further away) */
  z: number
  rotY: number
  rotX: number
}

/** Pose of the plate at corridor position `index` when the camera is at `cam`. */
export function plateFrame(index: number, cam: number): PlateFrame {
  const d = index - cam // >0: still ahead of the camera, <0: already passed
  if (d >= 0) {
    return {
      opacity: 1 - smoothstep(0.22, 0.95, d),
      x: d * 0.3,
      z: -d * GAP_PX,
      rotY: -d * 22,
      rotX: d * -5,
    }
  }
  return {
    opacity: 1 - smoothstep(0, 0.5, -d),
    x: d * 0.4,
    z: -d * GAP_PX * 0.85,
    rotY: -d * 26,
    rotX: -d * 3,
  }
}

/** Caption (text) opacity for a stop. Windows are narrow so two never overlap. */
export function captionOpacity(stop: number, cam: number) {
  return 1 - smoothstep(0.1, 0.34, Math.abs(cam - stop))
}
/** Vertical offset (px) so text drifts slightly with the camera. */
export function captionShift(stop: number, cam: number) {
  return (cam - stop) * -34
}
/** Coloured light behind a stop — wider than its caption so light overlaps softly. */
export function spotlightOpacity(stop: number, cam: number) {
  return 1 - smoothstep(0.05, 0.95, Math.abs(cam - stop))
}

/** Time-based intro for the first plate (independent of scroll). t ∈ [0,1]. */
export function introPose(t: number) {
  const e = easeOutQuart(clamp01(t))
  return {
    z: (1 - e) * -640,
    rotY: (1 - e) * -34,
    rotX: (1 - e) * 11,
    opacity: smoothstep(0, 0.42, t),
    /** 0→1 position of the light sweep across the plate */
    sheen: easeInOutCubic(clamp01((t - 0.38) / 0.62)),
    halo: easeOutCubic(clamp01(t / 0.8)),
  }
}

/** Number of ambient particles for a stage of the given size. */
export function particleCount(width: number, height: number, tier: 'full' | 'lite' | 'static') {
  if (tier !== 'full') return 0
  return Math.round(Math.min(110, Math.max(36, (width * height) / 16000)))
}
