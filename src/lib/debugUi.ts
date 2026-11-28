/**
 * The boundary between debug UI and the scene.
 *
 * Debug UI (panels, drawers, menus, toolbars, toasts) shares the page with the scene but is not
 * part of it: its elements never become bodies, and a pointer over it does not reach the
 * simulation. See docs/adr/0001-debug-ui-is-outside-the-simulation.md.
 */

/** Attribute that marks an element, and everything inside it, as debug UI. */
export const DEBUG_UI_ATTRIBUTE = 'data-physics-ignore'

/** Marked elements, plus anything Mantine renders in a portal (drawers, menus, toasts, affixes). */
const DEBUG_UI_SELECTOR = `[${DEBUG_UI_ATTRIBUTE}], [data-portal]`

/** True when `target` is an element that is debug UI or sits inside debug UI. */
export function isDebugUi(target: unknown): boolean {
  return target instanceof Element && target.closest(DEBUG_UI_SELECTOR) !== null
}

/** Elements under `root` matching `selector` that belong to the scene, i.e. are not debug UI. */
export function sceneElements(root: ParentNode, selector: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((element) => !isDebugUi(element))
}
