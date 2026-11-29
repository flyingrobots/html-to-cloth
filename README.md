# HTML-to-cloth

<img src="https://github.com/user-attachments/assets/976ff0de-e55b-46d6-990b-bba48cbe741e" width="480" align="right" />

A portfolio playground that hides a WebGL cloth simulation beneath an accessible DOM layout. Clicking any `.cloth-enabled` element swaps it for a textured mesh, lets the fabric react to pointer gusts, and eventually returns the DOM element when the cloth falls off screen. The codebase is deliberately modular so the experiment can be reused for future interactive sites.

## Architecture at a Glance

| Layer | Responsibilities | Source |
| ----- | ---------------- | ------ |
| UI / DOM | captures elements, handles pointer input, debug UI | `src/lib/clothSceneController.ts` + React components (Mantine) |
| Render | applies camera snapshot to DOMToWebGL and renders each frame | `src/engine/render/worldRendererSystem.ts`, `src/lib/domToWebGL.ts` |
| Camera | spring camera with read-only snapshots | `src/engine/camera/CameraSystem.ts`, `src/engine/camera/CameraSpring.ts` |
| Simulation | 3D cloth physics (bend, shear, air drag, wind), obstacle collisions, sleep/wake, scheduler | `src/lib/clothPhysics.ts`, `src/lib/simWorld.ts`, `src/lib/collisionSystem.ts` |
| Fold shading | per-vertex light and shadow from surface normals | `src/lib/clothShading.ts` |
| Engine | fixed-step loop & system ordering | `src/engine/simulationRunner.ts`, `src/engine/world.ts` |
| Entity | lightweight ECS tracking cloth body adapters | `src/engine/entity/` |

Long-form docs live in:

- [`docs/architecture.md`](docs/architecture.md) – layer overview, DI strategy, extension tips.
- [`docs/components.md`](docs/components.md) – Mermaid component diagram.
- [`docs/data-flow.md`](docs/data-flow.md) – step-by-step activation/update/offscreen flows.
- [`docs/adr/`](docs/adr/) – architecture decision records, starting with [debug UI is outside the simulation](docs/adr/0001-debug-ui-is-outside-the-simulation.md).
- Generated API docs (`npm run docs:api`) end up in `docs/api/`.

## Getting Started

```bash
npm install
npm run dev        # start the Vite dev server
npm run build      # type-check + production bundle
npm test           # run Vitest suites
npm run docs:api   # generate Markdown API reference via TypeDoc
```

Key entry points:

- `src/App.tsx` – React shell + debug drawer wiring (Mantine components, zero custom CSS).
- `src/lib/clothSceneController.ts` – DOM orchestration + simulation delegation (rendering handled by a system).
- `src/engine/render/worldRendererSystem.ts` – applies the camera snapshot and calls DOMToWebGL render.
- `src/engine/camera/CameraSystem.ts` – spring-based camera that exposes read-only snapshots.
- `src/engine/simulationRunner.ts` – deterministic fixed-step loop.
- `src/lib/clothPhysics.ts` – cloth solver plus impulse helpers.

## Testing

- Unit suites cover cloth physics, impulse helpers, simulation scheduler, SimWorld, entity lifecycle, and the simulation runner.
- Integration suite (`src/lib/__tests__/domIntegration.test.ts`) verifies DOM capture, activation lifecycle, pointer wakeups, offscreen recycling, and debug controls.
- App UI tests (`src/app/__tests__/debugActions.test.tsx`) assert that the debug palette routes actions into the engine (real-time, substeps, camera zoom, gravity, iterations).
- Render-while-paused integration (`src/engine/render/__tests__/pausedRenderIntegration.test.ts`) verifies the render system still runs during `engine.frame(dt)` when real-time is disabled.

## Pass the Laundry: the offline single-file demo

A guestbook with no server. Each signature is an HTML card that becomes cloth and hangs on a washing line, and the guestbook travels inside the file: "Pass it on" saves a copy of the page with your card in it, and you send that copy to someone.

![Three cards hanging as cloth from a sagging rope, which dips under their weight; a second, empty rope hangs below](docs/images/pass-the-laundry.png)

Build it:

```bash
npm run build:laundry
```

```text
dist-laundry/pass-the-laundry.html: 705 KiB, 1 script and 1 stylesheet inlined
```

Open `dist-laundry/pass-the-laundry.html` by double-clicking it. It needs no server and makes no network request.

What you can do on the page:

- **Sign.** Type a name and one line, then press "Hang it up". The form you typed in turns into a card, becomes cloth and is carried up to the line.
- **Shake the window.** Drag the browser window around the screen. The poles move with the page; the ropes and the fabric lag behind and swing.
- **Unclip a peg.** Click a peg and the card hangs by one corner. Click the other and it falls into the grass at the bottom of the page, and the rope lifts where it hung. "Peg everything back up" restores the line.
- **Resize the window.** Nothing resets. The ropes are retied to the poles and every card slides along its own rope; in a narrower window the cards hang closer together and overlap.
- **Pass it on.** Saves `pass-the-laundry-<n>.html`, a copy that contains every signature so far. The file you have open does not change.

How it works:

- The signatures are a JSON block in the page (`<script id="laundry-data">`). The built file keeps its own source text as it loads, and "Pass it on" writes that text out again with the block replaced (`src/laundry/guestbook.ts`).
- Text from the file is treated as untrusted: it is validated on load, shown only as text, and written back with every `<` escaped.
- Each line is a simulated rope (`src/laundry/rope.ts`): a chain of point masses tied to the poles. A pegged card weighs it down, a swinging card tugs it sideways, and the card's pins follow the pegs.
- The cloth is the engine's own `ClothPhysics` and `DOMToWebGL`, driven by `src/laundry/scene.ts`. The page is plain TypeScript and CSS, without React or Mantine, which keeps the file small.
- With "reduce motion" set in the operating system, the cards stay as HTML until you ask for cloth.

Check it:

```bash
npm run test:laundry
```

This builds the file and runs `qa-portable/pass-the-laundry.e2e.spec.ts`, which opens it from `file://` with all network access refused. Set `CHROME_BIN` to a Chrome or Chromium executable if Playwright's own browser is not installed.

Known limits:

- Checked in Chromium only. Firefox and Safari have not been tried from `file://`.
- A phone has no window to drag, so the shake does not apply there.
- Cards do not collide with each other or with the ropes; a falling card passes through whatever is below it.
- The rope stretches by a few percent under load, because its solver is iterative.
- An HTML file is a program. Open a copy only from someone you trust, as with any HTML attachment.

## UI Library

The app uses Mantine (no Tailwind, no shadcn/ui). We avoid custom CSS entirely and compose the debug UI purely from Mantine components and props. Global styles come from `@mantine/core/styles.css` imported in `src/main.tsx`.

## Debug Presets

For quick demos, the debug palette includes presets that apply multiple settings at once:

- Floaty – gravity 6.0, 3 iterations, looser sleep (0.0005, 80f), 1.2× zoom, warm-start 2 passes
- Crisp – gravity 9.81, 6 iterations, default sleep (0.001, 60f), 1.0× zoom, warm-start 3 passes
- Heavy – gravity 14.0, 8 iterations, tighter sleep (0.002, 40f), 0.9× zoom, warm-start 1 pass
- Manual QA scenarios are listed in [`TEST_PLAN.md`](TEST_PLAN.md); progress is tracked in [`PROGRESS_CHECKLIST.md`](PROGRESS_CHECKLIST.md).

## Workflow

We follow the cycle described in [`AGENTS.md`](AGENTS.md): branch-per-task, write failing specs first, implement, document, log the session, open a PR. Notes and experiments are appended to [`BLOG_NOTES.md`](BLOG_NOTES.md).

Debug actions entry point: create `EngineActions` with `runner`, `world`, `camera`, and `simulation` from the controller. The UI never reaches into simulation internals directly.

## Roadmap

- Camera/render systems that consume simulation snapshots instead of hand-rolling controller logic.
- Continuous collision for sweeping pointer helpers.
- Expanded component library (e.g., cloth analytics, audio emitters) via the entity layer.
- Portable presets for gravity, pinning, and impulse tuning.

Contributions, experiments, and wild ideas are welcome—this repository is a sandbox on purpose.
