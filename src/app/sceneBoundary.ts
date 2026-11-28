import { createSceneBoundary } from '../lib/sceneBoundary'

/**
 * What this application keeps outside the physics scene, beyond elements that carry the
 * `data-physics-ignore` marker themselves.
 *
 * This app builds its debug UI with Mantine, which renders drawers, menus, toasts and docked
 * panels in portals (`data-portal`). That is a fact about this application, not about the physics
 * library, so the rule lives here. See docs/adr/0001-debug-ui-is-outside-the-simulation.md.
 */
export const appSceneBoundary = createSceneBoundary({ ignore: ['[data-portal]'] })
