import { describe, expect, it } from 'vitest'
import { WindowMotion } from '../windowMotion'

describe('a moving window jolts the laundry', () => {
  it('gives no jolt on the first sample', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100 })
    expect(motion.sample(300, 200)).toEqual({ x: 0, y: 0 })
  })

  it('gives no jolt while the window is still', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100 })
    motion.sample(300, 200)
    expect(motion.sample(300, 200)).toEqual({ x: 0, y: 0 })
  })

  it('shifts the fabric left when the window moves right', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100 })
    motion.sample(300, 200)
    expect(motion.sample(320, 200)).toEqual({ x: -0.2, y: 0 })
  })

  it('shifts the fabric up when the window moves down the screen', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100 })
    motion.sample(300, 200)
    expect(motion.sample(300, 230)).toEqual({ x: 0, y: 0.3 })
  })

  it('measures each jolt from the previous sample', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100 })
    motion.sample(0, 0)
    motion.sample(10, 0)
    expect(motion.sample(15, 0).x).toBeCloseTo(-0.05, 10)
  })

  it('scales the jolt by its gain', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100, gain: 0.5 })
    motion.sample(0, 0)
    expect(motion.sample(20, 0).x).toBeCloseTo(-0.1, 10)
  })

  it('caps a jump across the screen and keeps its direction', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100, maxJolt: 0.5 })
    motion.sample(0, 0)
    const jolt = motion.sample(3000, -4000)
    expect(Math.hypot(jolt.x, jolt.y)).toBeCloseTo(0.5, 10)
    expect(jolt.x).toBeCloseTo(-0.3, 10)
    expect(jolt.y).toBeCloseTo(-0.4, 10)
  })

  it('ignores a position that is not a number and keeps its reference', () => {
    const motion = new WindowMotion({ pixelsPerMeter: 100 })
    motion.sample(0, 0)
    expect(motion.sample(Number.NaN, 0)).toEqual({ x: 0, y: 0 })
    expect(motion.sample(10, 0).x).toBeCloseTo(-0.1, 10)
  })
})
