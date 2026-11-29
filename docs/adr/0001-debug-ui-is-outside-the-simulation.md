---
status: accepted
---

# Debug UI is outside the simulation

The debug panels (Events panel, debug drawer, sandbox toolbar, menus, toasts) sit on the same page as the scene, and the scene reads the page: it turns marked DOM elements into bodies and reads the pointer from the whole window. So a panel could wake or push the cloth behind it just by having the mouse moved across it, and a click released on a panel ran a rigid-body pick. We decided that debug UI is not part of the scene, and that the physics library enforces this through a scene boundary it is given, without knowing what the application's UI is made of.

## The rule

A **scene boundary** says which elements are outside the scene. The scene consults it at each of the two places where it reads the page:

- **Pointer input.** A pointer over an element outside the scene counts as having left the scene: nothing is woken, pushed or picked.
- **Body discovery.** An element outside the scene never becomes a cloth, rigid or static body, whatever classes it carries.

Debug UI changes the simulation only through its controls (pause, step, sliders, scene selection), which call `EngineActions`. That path is deliberate and is not affected.

## Who decides what is outside

The decision is split between two layers, and the split is the point of this record.

- **The physics library** (`src/lib`, `src/engine`) knows one rule: an element is outside the scene if it, or an ancestor, carries `data-physics-ignore`. `createSceneBoundary` in `src/lib/sceneBoundary.ts` builds a boundary from that rule plus any selectors it is handed. The library names no UI library.
- **The application** (`src/app`) decides everything else. This application builds its debug UI with Mantine, which renders drawers, menus, toasts and docked panels in portals, so `src/app/sceneBoundary.ts` adds `[data-portal]` and `App` passes the result to `ClothSceneController`. Debug UI that this application renders in the page itself (the floating Events panel, the sandbox toolbar) carries the marker.

A different application, or this one after a change of UI library, changes `src/app/sceneBoundary.ts` and nothing in the physics.

## Considered Options

- **Put the Mantine portal rule in the library.** This was the first implementation. Rejected: it ties the behaviour of the physics to this application's choice of UI library, and it would silently stop working if that choice changed.
- **Stop pointer events from propagating out of each panel.** Rejected: every new panel has to remember to do it, and it breaks listeners the panels themselves rely on, such as the window-level mouse listeners that drag the floating panel.
- **Ask the browser what is under the pointer and compare stacking order with the canvas.** Rejected: it costs a hit test on every pointer move, and stacking order is the wrong question. Page content above the canvas is still part of the scene.
- **Give the scene its own root element and only listen there.** Rejected for now: the scene is the whole page by design (any element can become cloth), so the root would be `body` and the panels would still be inside it.

## Consequences

- `src/__tests__/physicsLayering.test.ts` fails if anything in `src/lib` or `src/engine` mentions Mantine or its portal attribute.
- A `ClothSceneController` or `PhysicsRegistry` built without a boundary uses the marker rule alone. Used that way, portals are part of the scene.
- New debug UI that is rendered in the page itself must add `data-physics-ignore`, or it will take part in the scene. Nothing enforces this for a panel that forgets.
- In this application, anything rendered in a Mantine portal is outside the scene, debug or not. Today only debug UI uses portals. A real page dialog that should respond to the scene's pointer would need the application's rule narrowed.
- The scene reads the boundary when it reads the page: at `init`, on `PhysicsRegistry.discover`, on `resyncStaticDomBodies`, and on every pointer move, pointer release and cloth activation click. An element marked or unmarked later changes how the pointer and clicks treat it at once. Its body changes later: a static body at the next `resyncStaticDomBodies`, a registry entry at the next `discover`. Cloth elements are scanned once, at `init`, and there is no resync for them. Nothing watches the page for the marker.
