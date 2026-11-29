/**
 * The boundary between the scene and everything else that shares its page.
 *
 * The scene reads the page: marked elements become bodies, and the pointer is read from the whole
 * window. Some of the page is not scene content (debug panels, toolbars, overlays). A scene
 * boundary says which elements those are, so they never become bodies and a pointer over them
 * does not reach the simulation.
 *
 * This module knows one rule only: its own marker attribute. It knows nothing about any UI
 * library. Whatever else is outside the scene is the application's decision, passed in as
 * selectors. See docs/adr/0001-debug-ui-is-outside-the-simulation.md.
 */

/** Attribute that puts an element, and everything inside it, outside the scene. */
export const SCENE_IGNORE_ATTRIBUTE = 'data-physics-ignore'

export type SceneBoundary = {
  /** True when `target` is an element that is outside the scene. */
  isOutside: (target: unknown) => boolean
  /** Elements under `root` matching `selector` that are inside the scene. */
  elements: (root: ParentNode, selector: string) => HTMLElement[]
}

export type SceneBoundaryOptions = {
  /**
   * CSS selectors for further containers the application keeps outside the scene, such as the
   * portal root of its UI library. An element is outside when it or an ancestor matches.
   */
  ignore?: readonly string[]
}

export function createSceneBoundary(options: SceneBoundaryOptions = {}): SceneBoundary {
  const selector = [`[${SCENE_IGNORE_ATTRIBUTE}]`, ...(options.ignore ?? [])].join(', ')
  const isOutside = (target: unknown) => target instanceof Element && target.closest(selector) !== null
  return {
    isOutside,
    elements: (root, match) =>
      Array.from(root.querySelectorAll<HTMLElement>(match)).filter((element) => !isOutside(element)),
  }
}
