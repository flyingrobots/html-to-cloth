import type { SandboxSceneId } from '../app/sandboxScenes'
import type { EngineActions } from '../engine/debug/engineActions'
import type { EventLogEntry } from '../engine/events/EventOverlayAdapter'
import type { DebugOverlayState } from '../engine/render/DebugOverlayState'
import type { ClothSceneController } from '../lib/clothSceneController'

/**
 * Debug handles the app publishes on `window` so Playwright specs can drive scenes and wait
 * for the overlay. The first six fields exist from mount; the rest arrive once the controller
 * has initialised.
 */
export type PlaywrightHarness = {
  controller: ClothSceneController | null
  overlay: DebugOverlayState | null
  actions: EngineActions | null
  ready: Promise<void> | null
  readyResolved: boolean
  loadScene: (sceneId: SandboxSceneId) => void | Promise<void>
  getHudSnapshot: () => unknown
  overlayReady: Promise<void> | null
  waitForOverlayReady: () => Promise<void>
  aabbReady?: Promise<void> | null
  waitForAabbReady: () => Promise<void>
  simReady?: Promise<void> | null
  waitForSimReady?: () => Promise<void>
  eventLog?: () => EventLogEntry[]
}

declare global {
  interface Window {
    __clothWorldSleepVel?: number
    /** Readiness hooks the scene controller calls when the overlay, AABBs or simulation have data. */
    __overlayReady?: () => void
    __aabbReady?: () => void
    __simReady?: () => void
    /** Bus events mirrored for Playwright assertions. */
    __eventLog?: EventLogEntry[]
    __playwrightHarness?: PlaywrightHarness
  }
}

export {}
