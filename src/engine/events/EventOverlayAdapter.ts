import type { EngineSystem } from '../types'
import type { EventBus, EventHeaderView, EventReader } from './bus'
import { EventIds } from './ids'
import type { DebugOverlayState } from '../render/DebugOverlayState'

/** One buffered bus event as handed to the log sink (and to `window.__eventLog` in the app). */
export type EventLogEntry = { ch: string; id: number; payload: unknown; ts: number }

type LogSink = (batch: EventLogEntry[]) => void

/**
 * Reads pointer move events from the bus and mirrors them into DebugOverlayState.
 * Isolated adapter so DebugOverlaySystem remains render-only.
 */
export class EventOverlayAdapter implements EngineSystem {
  id?: string
  priority?: number
  allowWhilePaused = true

  private readonly bus: EventBus
  private readonly overlay: DebugOverlayState
  private cursor: import('./bus').EventCursor
  private buffer: EventLogEntry[] = []
  private logSink?: LogSink
  private lastFlush = 0

  constructor(opts: { bus: EventBus; overlay: DebugOverlayState; logSink?: LogSink }) {
    this.bus = opts.bus
    this.overlay = opts.overlay
    this.logSink = opts.logSink
    this.id = 'event-overlay-adapter'
    this.priority = 9
    this.cursor = this.bus.subscribe('overlay', [
      { channel: 'frameBegin', ids: [EventIds.PointerMove] },
      // Channels match the publishers: the fixed step emits collisions, sleeps, wakes and CCD hits.
      { channel: 'fixedEnd', ids: [EventIds.CollisionV2, EventIds.Sleep, EventIds.Wake, EventIds.CcdHit] },
      { channel: 'frameEnd', ids: [EventIds.PerfRow, EventIds.RegistryAdd, EventIds.RegistryUpdate, EventIds.RegistryRemove] },
      { channel: 'immediate', ids: [EventIds.EventLogFlush] },
    ])
  }

  frameUpdate(): void {
    const now = performance.now()
    this.cursor.read('frameBegin', (_h, r) => {
      // f32[0]=x, f32[1]=y
      const x = r.f32[0]
      const y = r.f32[1]
      this.overlay.pointer.set(x, y)
      this.maybeBuffer('frameBegin', EventIds.PointerMove, { x, y }, now)
    })

    const bufferFrom = (ch: 'fixedEnd' | 'frameEnd') => (h: EventHeaderView, r: EventReader) => {
      // capture small payloads where possible
      let payload: unknown = null
      if (h.id === EventIds.PerfRow) {
        payload = { ms: r.f32[0] }
      } else if (h.id === EventIds.CollisionV2) {
        payload = { a: r.u32[0], b: r.u32[1] }
      } else if (h.id === EventIds.CcdHit) {
        payload = { t: r.f32[0], nx: r.f32[1], ny: r.f32[2] }
      }
      // Registry events carry no payload (see publishRegistryEvent); they stay null.
      this.maybeBuffer(ch, h.id, payload, now)
    }
    this.cursor.read('fixedEnd', bufferFrom('fixedEnd'))
    this.cursor.read('frameEnd', bufferFrom('frameEnd'))

    // Flush on explicit request. The flush runs after the read returns: the bus allows one read at
    // a time, so a sink called from inside a read could not read the bus itself.
    let flushRequested = false
    this.cursor.read('immediate', (h) => {
      if (h.id === EventIds.EventLogFlush) flushRequested = true
    })
    if (flushRequested) this.flush()

    // Periodic flush (1s) to avoid unbounded growth
    if (this.buffer.length > 0 && now - this.lastFlush > 1000) {
      this.flush()
    }
  }

  /**
   * Logs the pointer moves still queued without applying them to the overlay. Call when the
   * pointer leaves the scene, so a move queued before it left cannot put the overlay pointer back.
   */
  discardPendingPointer(): void {
    const now = performance.now()
    this.cursor.read('frameBegin', (_h, r) => {
      this.maybeBuffer('frameBegin', EventIds.PointerMove, { x: r.f32[0], y: r.f32[1] }, now)
    })
  }

  private maybeBuffer(ch: string, id: number, payload: unknown, ts: number) {
    this.buffer.push({ ch, id, payload, ts })
  }

  flush() {
    if (this.buffer.length === 0) return
    const snapshot = this.captureSnapshot()
    if (snapshot) {
      this.buffer.push({ ch: 'snapshot', id: EventIds.SimSnapshotReady, payload: snapshot, ts: performance.now() })
    }
    if (this.logSink) {
      try { this.logSink(this.buffer.slice()) } catch { /* a failing log sink must not block the flush */ }
    }
    this.buffer.length = 0
    this.lastFlush = performance.now()
  }

  private captureSnapshot() {
    try {
      const vv = (typeof window !== 'undefined' && window.visualViewport) || null
      const vvSnap = vv
        ? { w: vv.width ?? 0, h: vv.height ?? 0, x: vv.offsetLeft ?? 0, y: vv.offsetTop ?? 0 }
        : null
      return {
        aabbs: this.overlay.aabbs ?? [],
        domRects: this.overlay.domRects ?? [],
        sim: this.overlay.simSnapshot ?? null,
        rigid: this.overlay.rigidBodies ?? [],
        pointer: this.overlay.pointer ? { x: this.overlay.pointer.x, y: this.overlay.pointer.y } : null,
        inner: { w: typeof window !== 'undefined' ? window.innerWidth : 0, h: typeof window !== 'undefined' ? window.innerHeight : 0 },
        vv: vvSnap,
      }
    } catch {
      return null
    }
  }
}
