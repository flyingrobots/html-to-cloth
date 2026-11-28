---
status: accepted
---

# Debug UI is outside the simulation

The debug panels (Events panel, debug drawer, sandbox toolbar, menus, toasts) sit on the same page as the scene, and the scene reads the page: it turns marked DOM elements into bodies and reads the pointer from the whole window. So a panel could wake or push the cloth behind it just by having the mouse moved across it, and a click released on a panel ran a rigid-body pick. We decided that debug UI is not part of the scene. One predicate, `isDebugUi` in `src/lib/debugUi.ts`, says what counts, and the scene consults it at each of the two places where it reads the page.

An element is debug UI if it, or an ancestor, carries `data-physics-ignore`, or sits inside a Mantine portal (`data-portal`). The drawer, menus, toasts and the docked Events panel are portals. Debug UI that is rendered in the page itself, such as the floating Events panel and the sandbox toolbar, must carry the attribute.

The two places are:

- **Pointer input.** A pointer over debug UI counts as having left the scene: nothing is woken, pushed or picked.
- **Body discovery.** An element inside debug UI never becomes a cloth, rigid or static body, whatever classes it carries.

Debug UI changes the simulation only through its controls (pause, step, sliders, scene selection), which call `EngineActions`. That path is deliberate and is not affected.

## Considered Options

- **Stop pointer events from propagating out of each panel.** Rejected: every new panel has to remember to do it, and it breaks listeners the panels themselves rely on, such as the window-level mouse listeners that drag the floating panel.
- **Ask the browser what is under the pointer and compare stacking order with the canvas.** Rejected: it costs a hit test on every pointer move, and stacking order is the wrong question. Page content above the canvas is still part of the scene.
- **Give the scene its own root element and only listen there.** Rejected for now: the scene is the whole page by design (any element can become cloth), so the root would be `body` and the panels would still be inside it.

## Consequences

- New debug UI that is not rendered in a portal must add `data-physics-ignore`, or it will take part in the scene. The spec in `src/lib/__tests__/debugUi.test.ts` states the rule; nothing enforces it for a panel that forgets.
- Anything rendered in a Mantine portal is ignored by the scene, debug or not. Today only debug UI uses portals. A real page dialog that should respond to the scene's pointer would need the rule narrowed.
