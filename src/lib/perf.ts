import { readMotionPref } from './prefs'

/**
 * Rendering tiers for the cinematic story.
 *  static – reduced motion requested: no pinned scroll story, no particles, no motion.
 *  lite   – same scroll choreography with flat plates and no canvas (low-end or slow devices).
 *  full   – plates with depth, light sweep, pointer parallax and an ambient particle field.
 *
 * No WebGL is involved: the effects are composited CSS transforms plus one 2D canvas,
 * so there is no GPU-context failure mode on low-end Android devices.
 */
export type Tier = 'static' | 'lite' | 'full'

type NavigatorHints = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }

export function detectTier(): Tier {
  if (typeof window === 'undefined') return 'static'
  if (readMotionPref() === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'static'
  try { if (window.sessionStorage.getItem('alipur-tier') === 'lite') return 'lite' } catch { /* ignore */ }
  const nav = navigator as NavigatorHints
  if (nav.connection?.saveData) return 'lite'
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2) return 'lite'
  if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 3) return 'lite'
  return 'full'
}

export function rememberLite() {
  try { window.sessionStorage.setItem('alipur-tier', 'lite') } catch { /* ignore */ }
}

/**
 * Watches frame times. When the average stays above the threshold for long enough
 * the callback fires once, so the caller can downgrade instead of janking.
 */
export function createFrameGovernor(onSlow: () => void, thresholdMs = 38, framesNeeded = 70) {
  let average = 16
  let slow = 0
  let fired = false
  return (dt: number) => {
    if (fired || dt > 250) return // ignore tab-switch gaps
    average = average * 0.9 + dt * 0.1
    slow = average > thresholdMs ? slow + 1 : Math.max(0, slow - 2)
    if (slow >= framesNeeded) { fired = true; onSlow() }
  }
}
