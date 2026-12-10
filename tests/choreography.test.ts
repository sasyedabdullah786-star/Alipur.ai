import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraZ, plateFrame, captionOpacity, spotlightOpacity, introPose, particleCount, STOPS, HOLD, activeStop } from '../src/lib/choreography.ts'

test('camera starts at stop 0 and ends at the last stop', () => {
  assert.equal(cameraZ(0), 0)
  assert.equal(cameraZ(1), STOPS)
  assert.equal(cameraZ(-5), 0)
  assert.equal(cameraZ(9), STOPS)
})

test('camera is monotonic', () => {
  let previous = -1
  for (let i = 0; i <= 1000; i += 1) {
    const value = cameraZ(i / 1000)
    assert.ok(value >= previous - 1e-9, `non-monotonic at ${i}`)
    previous = value
  }
})

test('camera rests on each stop for the hold portion of a segment', () => {
  for (let k = 0; k < STOPS; k += 1) {
    const mid = (k + HOLD / 2) / STOPS
    assert.ok(Math.abs(cameraZ(mid) - k) < 1e-9, `no rest at stop ${k}`)
  }
})

test('the focused plate is fully visible and its neighbours are hidden', () => {
  for (let k = 0; k <= 2; k += 1) {
    for (let j = 0; j <= 2; j += 1) {
      const frame = plateFrame(j, k)
      if (j === k) assert.equal(frame.opacity, 1)
      else assert.ok(frame.opacity < 0.001, `plate ${j} leaks at stop ${k}: ${frame.opacity}`)
    }
  }
})

test('plate poses are resting-flat when focused', () => {
  const frame = plateFrame(1, 1)
  assert.equal(frame.z + 0, 0)
  assert.equal(frame.rotY + 0, 0)
  assert.equal(frame.x + 0, 0)
})

test('two captions are never both readable at the same time', () => {
  for (let i = 0; i <= 3000; i += 1) {
    const cam = (i / 3000) * STOPS
    const readable = [0, 1, 2, 3].filter((stop) => captionOpacity(stop, cam) > 0.5)
    assert.ok(readable.length <= 1, `overlap at cam=${cam}`)
  }
})

test('there is always a spotlight (the stage is never fully dark mid-glide)', () => {
  for (let i = 0; i <= 600; i += 1) {
    const cam = (i / 600) * STOPS
    const total = [0, 1, 2, 3].reduce((sum, stop) => sum + spotlightOpacity(stop, cam), 0)
    assert.ok(total > 0.45, `dark at cam=${cam}`)
  }
})

test('activeStop rounds to the nearest stop', () => {
  assert.equal(activeStop(0.4), 0)
  assert.equal(activeStop(0.6), 1)
  assert.equal(activeStop(2.9), 3)
})

test('intro pose settles flat and fully lit', () => {
  const end = introPose(1)
  assert.equal(end.z + 0, 0)
  assert.equal(end.rotY + 0, 0)
  assert.equal(end.opacity, 1)
  const start = introPose(0)
  assert.ok(start.z < -500 && start.opacity === 0)
})

test('particles are only created on the full tier and are bounded', () => {
  assert.equal(particleCount(390, 844, 'lite'), 0)
  assert.equal(particleCount(390, 844, 'static'), 0)
  const mobile = particleCount(360, 640, 'full')
  const desktop = particleCount(2560, 1440, 'full')
  assert.ok(mobile >= 36 && mobile <= 110)
  assert.equal(desktop, 110)
})
