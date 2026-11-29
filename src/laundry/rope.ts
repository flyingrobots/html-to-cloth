/**
 * A washing line: a chain of point masses between two fixed ends, in page pixels with Y growing
 * downward. It is slightly longer than the gap it spans, so it sags, and it sags further wherever
 * something hangs from it.
 *
 * Position Verlet with distance constraints, the same method as the cloth. A segment only resists
 * being stretched: a rope pushed together goes slack instead of pushing back.
 */

export type Point = { x: number; y: number }

export type RopeOptions = {
  start: Point
  end: Point
  /** Number of point masses, ends included. */
  nodes?: number
  /** Rope length divided by the straight distance between its ends. */
  slack?: number
  /** Downward acceleration in pixels per second squared. */
  gravity?: number
  /** Share of its speed a node keeps per sixtieth of a second. */
  damping?: number
  iterations?: number
  /** Peak sideways acceleration of a slow ripple of air along the rope, in pixels per second squared. */
  breeze?: number
}

type Load = { at: number; weight: number }

const SUBSTEPS = 2

export class Rope {
  private readonly count: number
  private readonly x: Float64Array
  private readonly y: Float64Array
  private readonly previousX: Float64Array
  private readonly previousY: Float64Array
  private readonly inverseMass: Float64Array
  private restLength: number
  private readonly slack: number
  private readonly gravity: number
  private readonly damping: number
  private readonly iterations: number
  private readonly breeze: number
  private readonly loads = new Map<string, Load>()
  private elapsed = 0

  constructor(options: RopeOptions) {
    this.count = Math.max(3, Math.round(options.nodes ?? 40))
    this.gravity = options.gravity ?? 9.81 * 256
    this.damping = options.damping ?? 0.985
    this.iterations = Math.max(1, Math.round(options.iterations ?? 40))
    this.breeze = options.breeze ?? 0
    const slack = Math.max(1, options.slack ?? 1.02)
    this.slack = slack

    const n = this.count
    this.x = new Float64Array(n)
    this.y = new Float64Array(n)
    this.previousX = new Float64Array(n)
    this.previousY = new Float64Array(n)
    this.inverseMass = new Float64Array(n)

    const span = Math.hypot(options.end.x - options.start.x, options.end.y - options.start.y)
    this.restLength = (span * slack) / (n - 1)
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1)
      this.x[i] = options.start.x + (options.end.x - options.start.x) * t
      this.y[i] = options.start.y + (options.end.y - options.start.y) * t
      this.previousX[i] = this.x[i]
      this.previousY[i] = this.y[i]
    }
    this.weigh()
  }

  /**
   * Ties the ends somewhere else, as when the poles move apart or together. The rope keeps its
   * shape, its motion and what hangs from it, stretched or squeezed across the new gap, and its
   * length follows the gap so the sag stays in proportion.
   */
  retie(start: Point, end: Point) {
    const last = this.count - 1
    const oldStartX = this.x[0]
    const oldSpanX = this.x[last] - oldStartX
    const scale = oldSpanX === 0 ? 1 : (end.x - start.x) / oldSpanX
    const liftStart = start.y - this.y[0]
    const liftEnd = end.y - this.y[last]
    for (let i = 0; i <= last; i++) {
      const lift = liftStart + ((liftEnd - liftStart) * i) / last
      this.x[i] = start.x + (this.x[i] - oldStartX) * scale
      this.previousX[i] = start.x + (this.previousX[i] - oldStartX) * scale
      this.y[i] += lift
      this.previousY[i] += lift
    }
    this.x[0] = this.previousX[0] = start.x
    this.y[0] = this.previousY[0] = start.y
    this.x[last] = this.previousX[last] = end.x
    this.y[last] = this.previousY[last] = end.y
    this.restLength = (Math.hypot(end.x - start.x, end.y - start.y) * this.slack) / last
  }

  /** Hangs `weight` (in rope-node masses) at `at`, a position from 0 to 1 along the rope. Replaces the load of the same name. */
  setLoad(name: string, at: number, weight: number) {
    if (!Number.isFinite(at) || !Number.isFinite(weight) || weight <= 0) return
    this.loads.set(name, { at: Math.min(1, Math.max(0, at)), weight })
    this.weigh()
  }

  clearLoad(name: string) {
    if (this.loads.delete(name)) this.weigh()
  }

  hasLoad(name: string) {
    return this.loads.has(name)
  }

  /** Where the rope is at `at`, a position from 0 to 1 along it. */
  pointAt(at: number): Point {
    const f = Math.min(1, Math.max(0, at)) * (this.count - 1)
    const i = Math.min(this.count - 2, Math.floor(f))
    const share = f - i
    return {
      x: this.x[i] + (this.x[i + 1] - this.x[i]) * share,
      y: this.y[i] + (this.y[i + 1] - this.y[i]) * share,
    }
  }

  points(): Point[] {
    return Array.from({ length: this.count }, (_, i) => ({ x: this.x[i], y: this.y[i] }))
  }

  /** Length of one segment when it is taut. */
  getRestLength() {
    return this.restLength
  }

  /** Moves every node but the ends by an offset and keeps its speed: a jolt to the poles, seen from the poles. */
  displaceFree(dx: number, dy: number) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    for (let i = 1; i < this.count - 1; i++) {
      this.x[i] += dx
      this.y[i] += dy
      this.previousX[i] += dx
      this.previousY[i] += dy
    }
  }

  /** Pushes the nodes within `radius` of `point` by up to (`dx`, `dy`), fading with distance. */
  shove(point: Point, dx: number, dy: number, radius: number) {
    if (radius <= 0) return
    for (let i = 1; i < this.count - 1; i++) {
      const distance = Math.hypot(this.x[i] - point.x, this.y[i] - point.y)
      if (distance >= radius) continue
      const share = 1 - distance / radius
      this.x[i] += dx * share
      this.y[i] += dy * share
    }
  }

  /**
   * Accelerates the rope at `at` (0 to 1 along it) for `seconds`, in pixels per second squared.
   * This is how something hanging from the rope tugs on it when it swings.
   */
  pull(at: number, ax: number, ay: number, seconds: number) {
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !(seconds > 0)) return
    const f = Math.min(1, Math.max(0, at)) * (this.count - 1)
    const i = Math.min(this.count - 2, Math.floor(f))
    const share = f - i
    const move = seconds * seconds
    for (const [node, weight] of [[i, 1 - share], [i + 1, share]] as const) {
      if (this.inverseMass[node] === 0) continue
      this.x[node] += ax * move * weight
      this.y[node] += ay * move * weight
    }
  }

  step(seconds: number) {
    if (!(seconds > 0)) return
    const dt = seconds / SUBSTEPS
    const damping = Math.pow(this.damping, dt * 60)
    for (let sub = 0; sub < SUBSTEPS; sub++) {
      this.elapsed += dt
      for (let i = 1; i < this.count - 1; i++) {
        const vx = (this.x[i] - this.previousX[i]) * damping
        const vy = (this.y[i] - this.previousY[i]) * damping
        this.previousX[i] = this.x[i]
        this.previousY[i] = this.y[i]
        const air = this.breeze === 0 ? 0 : this.breeze * Math.sin(this.elapsed * 1.3 + i * 0.35)
        this.x[i] += vx + air * dt * dt
        this.y[i] += vy + this.gravity * dt * dt
      }
      // Alternate the sweep direction: a correction then travels the whole rope in one pass either way.
      for (let pass = 0; pass < this.iterations; pass++) this.tighten(pass % 2 === 1)
    }
  }

  /** Runs the rope forward until it hangs still, for a page that opens with the line already at rest. */
  settle(seconds = 4) {
    for (let t = 0; t < seconds; t += 1 / 60) this.step(1 / 60)
  }

  private tighten(backward: boolean) {
    const last = this.count - 2
    for (let k = 0; k <= last; k++) {
      const i = backward ? last - k : k
      const dx = this.x[i + 1] - this.x[i]
      const dy = this.y[i + 1] - this.y[i]
      const length = Math.hypot(dx, dy)
      if (length <= this.restLength) continue
      const a = this.inverseMass[i]
      const b = this.inverseMass[i + 1]
      if (a + b === 0) continue
      const excess = (length - this.restLength) / length / (a + b)
      this.x[i] += dx * excess * a
      this.y[i] += dy * excess * a
      this.x[i + 1] -= dx * excess * b
      this.y[i + 1] -= dy * excess * b
    }
  }

  /** A loaded node is heavier, so the constraints move it less and its neighbours more. */
  private weigh() {
    const mass = new Float64Array(this.count).fill(1)
    for (const load of this.loads.values()) {
      const f = load.at * (this.count - 1)
      const i = Math.min(this.count - 2, Math.floor(f))
      const share = f - i
      mass[i] += load.weight * (1 - share)
      mass[i + 1] += load.weight * share
    }
    for (let i = 0; i < this.count; i++) this.inverseMass[i] = 1 / mass[i]
    this.inverseMass[0] = 0
    this.inverseMass[this.count - 1] = 0
  }
}
