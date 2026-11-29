/**
 * Turns movement of the browser window into a jolt for the laundry.
 *
 * The lines are fixed to the page and the page to the window. When the window moves, the pins go
 * with it and the fabric, having mass, stays where it was for a moment. Seen from the page, every
 * free particle shifts the opposite way by the distance the window travelled.
 */

export type Jolt = {
  /** World metres, +X right. */
  x: number
  /** World metres, +Y up. */
  y: number
}

export type WindowMotionOptions = {
  pixelsPerMeter: number
  /** Share of the window's travel that the fabric lags by. */
  gain?: number
  /** Longest jolt from one sample, in metres, so a window snapped across the screen cannot fling the cloth away. */
  maxJolt?: number
}

export class WindowMotion {
  private readonly pixelsPerMeter: number
  private readonly gain: number
  private readonly maxJolt: number
  private last: { x: number; y: number } | null = null

  constructor(options: WindowMotionOptions) {
    this.pixelsPerMeter = options.pixelsPerMeter
    this.gain = options.gain ?? 1
    this.maxJolt = options.maxJolt ?? 0.5
  }

  /**
   * Takes the window's position on the screen, in pixels with Y growing downward, and returns how
   * far the free fabric should shift in the world. The first sample only sets the reference.
   */
  sample(screenX: number, screenY: number): Jolt {
    if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return { x: 0, y: 0 }
    const previous = this.last
    this.last = { x: screenX, y: screenY }
    if (!previous) return { x: 0, y: 0 }

    // The fabric lags: window right means fabric left. Screen Y grows downward and world Y upward,
    // so a window moving down (+screenY) shifts the fabric up (+world Y).
    let x = (-(screenX - previous.x) / this.pixelsPerMeter) * this.gain
    let y = ((screenY - previous.y) / this.pixelsPerMeter) * this.gain
    const length = Math.hypot(x, y)
    if (length > this.maxJolt) {
      x *= this.maxJolt / length
      y *= this.maxJolt / length
    }
    // `|| 0` normalises the -0 that negating a zero move produces.
    return { x: x || 0, y: y || 0 }
  }
}
