---
title: "The engine: how a frame happens"
date: 2026-11-29
author: claude-code, session 56c9ae1d-e37a-4e1f-b94c-270ebffe0349
description: "How html-to-cloth turns one animation frame into fixed simulation steps and one rendered picture: the loop, the fifteen engine systems and their order, the event bus, world space, and the scene boundary."
tags: [engine, frame-loop, event-bus, scene-boundary]
draft: true
status: draft
project: html-to-cloth
---

# The engine: how a frame happens

*For an engineer who has not seen this code. It follows one pointer move, the record shown in section 2, from the browser event to the pixel it draws.*

This page was written from the code at commit `2eb608e` and has not yet had a human review. It describes what the code does, including where that falls short of what the names suggest; section 8 lists those places. Two checks in `src/__tests__/architectureDoc.test.ts` keep it honest: every path it names exists, and it names every system the controller registers.

For the cloth lifecycle (capture, activation, recycling) see [the data-flow notes](data-flow.md). For generated API reference, run `npm run docs:api`.

## 1. The guarantee

html-to-cloth draws a physics scene over an ordinary web page. Elements marked `.cloth-enabled` become cloth when clicked, elements marked `.rigid-static` are solid, and a WebGL canvas draws the result on top of the page.

Each browser animation frame the engine does two things, in this order: it advances the simulation by zero or more **fixed steps** of equal length, then it runs one **frame pass** that ends by drawing.

> **Invariant:** within one animation frame, every fixed step finishes before any frame system runs, and the world renderer runs after every other frame system. The picture therefore never shows a half-stepped world, and never shows an overlay from the previous frame.

```text
requestAnimationFrame
        │
        ▼
┌──────────────────────────────────┐
│ fixed steps (0..n), each:        │   systems with fixedUpdate, highest priority first
│   physics → cloth → camera       │
├──────────────────────────────────┤
│ one frame pass:                  │   systems with frameUpdate, highest priority first
│   overlays move → renderer draws │   the renderer has the lowest priority, so it is last
└──────────────────────────────────┘
        │
        ▼
     one picture
```

Three things to hold on to:

1. **Input:** the page (its marked elements and where they are) and the pointer, both read through the scene boundary of section 6.
2. **Transition:** fixed steps move bodies; nothing else does.
3. **Output:** one draw per animation frame, whether or not the simulation is paused.

## 2. The example: one pointer move

This is one entry from the app's event log, `window.__eventLog`, captured in headless Chromium at commit `2eb608e`:

```json
{ "ch": "frameBegin", "id": 1, "payload": { "x": 1, "y": -1.5 }, "ts": 1947.6 }
```

It was produced by moving the mouse to client position (896, 512) in a 1280 by 768 viewport, with the page scrolled down 256 px. The `ts` value varies from run to run.

- `id: 1` is `EventIds.PointerMove` (`src/engine/events/ids.ts`).
- `ch: "frameBegin"` is the event-bus channel it was published on.
- `x: 1, y: -1.5` is the pointer in **world space**, in metres. Section 5 derives these two numbers.

The rest of this page follows that record.

## 3. The nouns

```mermaid
classDiagram
    class ClothSceneController {
      owns the engine, the page listeners and the frame loop
    }
    class SimulationRunner {
      fixed-step accumulator
    }
    class EngineWorld {
      ordered list of systems
      paused flag
    }
    class EngineSystem {
      id
      priority
      allowWhilePaused
      fixedUpdate(dt)
      frameUpdate(dt)
    }
    class EventBus {
      four channels
      one mailbox per subscriber
    }
    class SceneBoundary {
      isOutside(target)
      elements(root, selector)
    }
    ClothSceneController --> SimulationRunner : drives
    ClothSceneController --> SceneBoundary : consults
    SimulationRunner --> EngineWorld : steps
    ClothSceneController --> EngineWorld : frames
    EngineWorld "1" o-- "15" EngineSystem : runs in priority order
    EngineSystem ..> EventBus : publish and read
```

*Figure 1: who owns what. The controller is the only object that touches the page; systems only see the world and the bus.*

| Term | What it is | Where | Rule it keeps |
| --- | --- | --- | --- |
| **Controller** | `ClothSceneController`. Reads the page, listens for the pointer, owns `requestAnimationFrame`, registers every system. | `src/lib/clothSceneController.ts` | The only code that reads the DOM for the scene. |
| **Engine world** | `EngineWorld`. A list of systems kept sorted by priority, and a paused flag. | `src/engine/world.ts` | Higher priority runs first; equal priorities run in registration order. |
| **System** | Anything with `fixedUpdate`, `frameUpdate`, or both. | `src/engine/types.ts` | A system removed during a pass is not called again in that pass. |
| **Runner** | `SimulationRunner` with a `FixedStepLoop`. Turns elapsed time into fixed steps. | `src/engine/simulationRunner.ts`, `src/engine/fixedStepLoop.ts` | Every step has the same length, 1/60 s by default. |
| **Fixed step** | One call of `EngineWorld.step(dt)`. | | Only fixed steps move bodies. |
| **Frame pass** | One call of `EngineWorld.frame(dt)`. | | Runs once per animation frame, paused or not. |
| **Event bus** | `EventBus`. Fixed-size rings of numeric events, read later by subscribers. | `src/engine/events/bus.ts` | Publishing never calls a subscriber. |
| **World space** | Metres, +Y up, 256 px to the metre. It is page space: scrolling moves the camera, not the bodies. | `src/lib/units.ts` | A DOM element has the same world position at any scroll offset. |
| **Scene boundary** | Says which elements are outside the scene. | `src/lib/sceneBoundary.ts` | Outside elements never become bodies and their pointer events never reach the simulation. |

> **Keep in mind:** a system is placed in time by two facts only, which update it implements and its priority. Everything in section 4 follows from the table below.

### The fifteen systems

The controller registers these. The list was read from the running app (`controller.getEngine()`), so it is the order the engine uses. "While paused" is the system's `allowWhilePaused` setting.

| Priority | Id | Class | Runs in | While paused | What it does |
| ---: | --- | --- | --- | --- | --- |
| 1000 | `event-bus` | `EventBusSystem` | fixed, frame | yes | Owns the `EventBus`. Its updates do no work that anything reads. |
| 998 | `perf-emitter-rigid` | `PerfEmitterSystem` | frame | yes | Publishes a `PerfRow` with the frame's length, lane 0. |
| 997 | `perf-emitter-cloth` | `PerfEmitterSystem` | frame | yes | The same, lane 1. |
| 101 | `physics-core` | `PhysicsSystem` | fixed | no | Rigid bodies: integrate, collide with static boxes and each other, sleep and wake. |
| 100 | `sim-core` | `SimulationSystem` | fixed | no | Cloth: steps every awake cloth body, then takes a snapshot. |
| 55 | `ccd-stepper` | `CcdStepperSystem` | fixed | no | Moves the CCD demo probe, when the demo is on. |
| 50 | `render-camera` | `CameraSystem` | fixed | yes | Advances the camera spring and refreshes its snapshot. |
| 9 | `event-overlay-adapter` | `EventOverlayAdapter` | frame | yes | Reads the bus: mirrors pointer moves into the overlay state and fills the event log. |
| 8 | `render-settings` | `RenderSettingsSystem` | frame | yes | Applies render settings such as wireframe to the meshes. |
| 8 | `wake-markers` | `WakeMarkerSystem` | frame | yes | Turns `Wake` events into short-lived markers. Not registered when the build mode is `test`. |
| 7 | `wireframe-overlay` | `WireframeOverlaySystem` | frame | yes | Draws the wireframe pass. |
| 6 | `bus-metrics-overlay` | `BusMetricsOverlaySystem` | frame | yes | Three bars showing bus drop counts. |
| 6 | `ccd-probe-overlay` | `CcdProbeOverlaySystem` | frame | yes | Outlines the CCD probe and its wall while the demo is on. |
| 5 | `debug-overlay` | `DebugOverlaySystem` | frame | yes | Moves the debug gizmos: pointer circle, static boxes, sleep state, pins, rigid outlines. |
| -1000 | `world-renderer` | `WorldRendererSystem` | frame | yes | Copies the camera snapshot to the WebGL camera and draws. |

Reading down the "Runs in" column gives both orders:

- **A fixed step** calls, in order: `event-bus`, `physics-core`, `sim-core`, `ccd-stepper`, `render-camera`.
- **A frame pass** calls, in order: `event-bus`, `perf-emitter-rigid`, `perf-emitter-cloth`, `event-overlay-adapter`, `render-settings`, `wake-markers`, `wireframe-overlay`, `bus-metrics-overlay`, `ccd-probe-overlay`, `debug-overlay`, `world-renderer`.

`sim-core` is registered in the controller's constructor. The rest are registered by `installRenderPipeline` during `init`, once the WebGL view exists. The classes live under `src/engine/systems/`, `src/engine/camera/`, `src/engine/render/`, `src/engine/events/` and `src/engine/ccd/`.

## 4. One frame, step by step

The pointer move of section 2 happens between two frames. The browser delivers it straight away; the engine acts on it in the next frame.

```mermaid
sequenceDiagram
    participant B as Browser
    participant C as Controller
    participant Bus as EventBus
    participant R as Runner
    participant W as EngineWorld
    B->>C: pointermove (896, 512)
    C->>C: scene boundary: inside the scene
    C->>C: to world space: (1, -1.5)
    C->>Bus: publish frameBegin, PointerMove
    Note over B,W: next animation frame
    B->>C: requestAnimationFrame
    C->>R: update(delta)
    R->>W: step(1/60), zero or more times
    C->>W: frame(delta)
    W->>Bus: event-overlay-adapter reads frameBegin
    W->>W: debug-overlay moves the pointer circle
    W->>B: world-renderer draws
```

*Figure 2: the pointer move of section 2, from event to picture.*

| Turn | Actor | What happens | What it preserves |
| --- | --- | --- | --- |
| 1 | Browser | Fires `pointermove` on `window`. | |
| 2 | Controller, `handlePointerMove` | Asks the scene boundary about the event's target. It is page content, so the move counts. | Section 6: debug UI never reaches the simulation. |
| 3 | Controller | Converts the client position to world space, `(1, -1.5)`, stores it as the pointer, and tells `SimulationSystem.notifyPointer`, which wakes any sleeping cloth the point is inside. | Section 5: world space is page space. |
| 4 | Controller | Publishes `PointerMove` on the `frameBegin` channel. Nothing is called; the record waits in each subscriber's mailbox. | Publishing never calls a subscriber. |
| 5 | Controller, `animate` | On the next animation frame, measures the time since the last one, capped at 0.05 s, and calls `SimulationRunner.update`. | |
| 6 | Runner | Adds the time to its accumulator and calls `EngineWorld.step(1/60)` while a whole step is available, up to its catch-up limit. | Every step has the same length. |
| 7 | Engine world, fixed step | Runs `physics-core`, then `sim-core`. The cloth adapter applies the pointer's push to the cloth here, then the cloth collides with static and rigid bodies. `render-camera` runs last. | Rigid bodies move before cloth reads them. |
| 8 | Controller | Calls `EngineWorld.frame(delta)`. | Fixed steps are finished. |
| 9 | `event-overlay-adapter` | Reads its `frameBegin` mailbox, sets the overlay's pointer to `(1, -1.5)`, and appends the record of section 2 to its log buffer. | |
| 10 | `debug-overlay` | Moves the pointer circle to the overlay's pointer. | |
| 11 | `world-renderer` | Copies the camera snapshot to the WebGL camera, adds the scroll offset, and draws. | The renderer is last, so the circle is drawn where it was just moved. |

### Paused

Pausing (`SimulationRunner.setRealTime(false)`) sets the world's paused flag and stops the runner from stepping. Turn 6 then does nothing, so no body moves. Turn 8 still happens, with a delta of 0, and every frame system runs because all of them allow it. The picture keeps being drawn and the overlays keep following the pointer.

**Step** in the debug UI calls `SimulationRunner.stepOnce`, which lifts the pause for one fixed step of 1/60 s (split into the configured number of substeps), so every fixed system runs.

## 5. World space is page space

One metre is 256 px (`PX_PER_METER` in `src/lib/units.ts`). With the page scrolled to the top, the world origin is the centre of the viewport, +X is right and +Y is up. Scrolling does not move anything in the world. It moves the viewport: `viewOffsetMeters` returns where the viewport's centre now is, and `WorldRendererSystem` pans the camera by that amount.

The example works out like this, for a 1280 by 768 viewport scrolled 256 px:

| Step | X | Y |
| --- | --- | --- |
| Client position | 896 px | 512 px |
| Offset from the viewport centre (640, 384), Y flipped | +256 px | -128 px |
| In metres | 1 | -0.5 |
| Plus the viewport centre's world position (scrolled 256 px down is 1 m toward -Y) | 1 | **-1.5** |

`DOMToWebGL.pointerToCanonical` (`src/lib/domToWebGL.ts`) does this by unprojecting through the camera, which the renderer has already panned. `CollisionSystem` (`src/lib/collisionSystem.ts`) applies the same offset when it measures a `.rigid-static` element, which is why a box resting on a page element stays on it while the page scrolls.

## 6. The scene boundary

Debug panels sit on the same page as the scene, and the scene reads the whole page. Without a rule, moving the mouse across a panel would push the cloth behind it. The rule is [ADR 0001, "Debug UI is outside the simulation"](adr/0001-debug-ui-is-outside-the-simulation.md):

- The library knows one marker. An element is outside the scene if it, or an ancestor, carries `data-physics-ignore`. `createSceneBoundary` in `src/lib/sceneBoundary.ts` builds a boundary from that marker plus any selectors it is given.
- The application adds its own. This app's drawers, menus and toasts are rendered in portals, so `src/app/sceneBoundary.ts` adds `[data-portal]` and passes the result to the controller.

The controller consults the boundary every time it reads the page:

| When | What an outside element gets |
| --- | --- |
| `init`: finding `.cloth-enabled` and `.rigid-static` elements | It is not turned into a body. |
| `PhysicsRegistry.discover` (`src/engine/registry/PhysicsRegistry.ts`) | It is not registered, and is removed if it was. |
| Pointer move | The pointer is treated as having left the scene. |
| Pointer release | No rigid-body pick. |
| Click on a cloth element | A click on debug UI nested inside it does not activate the cloth. |

Nothing watches the page for the marker. An element marked later changes how the pointer treats it at once, and its body at the next discovery or resync.

### Two cases that look like the example and are not

| | The example | Foil A: pointer over a panel | Foil B: pointer leaves before the next frame |
| --- | --- | --- | --- |
| Browser event | `pointermove` at (896, 512) | The same event, with a debug panel under the pointer | `pointermove`, then `pointerleave` before the next animation frame |
| Boundary | Inside | **Outside** | Inside, then gone |
| Reaches the simulation | Yes | No. `handlePointerMove` resets the pointer and returns. | The move does; nothing after it. |
| Published on the bus | Yes | No | Yes, and it is still queued when the pointer leaves |
| Overlay pointer next frame | `(1, -1.5)` | `(0, 0)` | `(0, 0)` |
| Event log | The record of section 2 | Nothing | The record of section 2 |

Foil A is rejected at the first step and silently, on purpose: a panel must be able to sit over the scene without the scene noticing.

Foil B is the reason `resetPointer` calls `EventOverlayAdapter.discardPendingPointer`. The move was already queued for the adapter. Applied on the next frame, it would put the pointer circle back where the pointer no longer is. The adapter moves the queued records into the log without applying them.

While the floating Events panel is dragged or resized, the pointer runs ahead of the panel onto the page. The panel's handles capture the pointer, so those events still target debug UI and fall under foil A.

## 7. The event bus

`EventBus` (`src/engine/events/bus.ts`) carries small numeric records from the simulation to tooling without either side calling the other.

- There are four **channels**: `frameBegin`, `fixedEnd`, `frameEnd` and `immediate`. Each is a ring of 1024 slots.
- A **record** is a numeric id (`src/engine/events/ids.ts`) and a fixed-size payload of numbers. Typed helpers in `src/engine/events/typed.ts` pack the common ones.
- A **subscriber** names the ids it wants on each channel and gets a mailbox per channel, 1024 entries deep. Publishing writes the record and adds it to those mailboxes. A subscriber sees it only when it reads its cursor.

The channel names describe when a record is *meant* to be consumed. The bus itself does not flush anything at those moments; every subscriber in this app reads during the frame pass.

| Record | Channel | Published by |
| --- | --- | --- |
| `PointerMove` | `frameBegin` | The controller, on each pointer move inside the scene. |
| `CollisionV2`, `Wake`, `Sleep`, `Impulse` | `fixedEnd` | `RigidStaticSystem` (`src/engine/systems/rigidStaticSystem.ts`), inside `physics-core`. |
| `CcdHit` | `fixedEnd` | The controller, when the CCD demo probe hits its wall. |
| `Pick` | `frameEnd` | `RigidStaticSystem.pickAt`, on pointer release over a rigid body. |
| `RegistryAdd`, `RegistryUpdate`, `RegistryRemove` | `frameEnd` | `attachRegistryToEventBus` (`src/engine/registry/registryBusAdapter.ts`). |
| `PerfRow` | `frameEnd` | The two `PerfEmitterSystem` instances. |
| `EventLogFlush` | `immediate` | The controller, to ask the adapter to flush its log. |

Three subscribers exist: `overlay` (the `event-overlay-adapter` system), `wakeMarkers` (the `wake-markers` system) and `ui.eventsPanel` (the Events panel, `src/app/EventsPanel.tsx`, while it is open).

A mailbox that is full drops its oldest entry to take the newest and counts the drop. A subscriber that arrives late is given the records still in the ring for the ids it asks for, once.

## 8. Where the code does less than its names suggest

Each of these was observed in the code or in a running app, and none is a promise this page makes:

- **The camera does not move while paused.** `render-camera` allows running while paused, but it advances in `fixedUpdate`, and no fixed step happens while paused. A zoom change made while paused takes effect on resume or on **Step**.
- **Catch-up is one fixed step per frame by default.** The controller passes its substep count, 1, as the runner's catch-up limit. A display running below 60 Hz therefore advances the simulation slower than real time.
- **Both perf lanes report the same number.** Each `PerfEmitterSystem` publishes the frame's length, not the time its lane took. Per-system timing is [issue 41](https://github.com/flyingrobots/html-to-cloth/issues/41).
- **The Events panel shows no CCD hits and no wakes.** It listens for `CcdHit` on `frameEnd`, where none is published, and does not subscribe to `Wake`.
- **Rigid-body picking and pair collisions ignore rotation.** See issues [73](https://github.com/flyingrobots/html-to-cloth/issues/73) and [74](https://github.com/flyingrobots/html-to-cloth/issues/74).
- **A record's `frame` field is always 0.** `EventBusSystem` counts frames and nothing reads the count.

## 9. How to check this page

```mermaid
flowchart LR
    A["Unit: system order<br/>engineWorld.test.ts"] --> B["Unit: renderer is last<br/>worldRendererSystem.test.ts"]
    B --> C["Integration: draws while paused<br/>pausedRenderIntegration.test.ts"]
    C --> D["Integration: boundary and pointer<br/>domIntegration.test.ts"]
    D --> E["Layering: library names no UI library<br/>physicsLayering.test.ts"]
    E --> F["This page: paths and system ids<br/>architectureDoc.test.ts"]
```

*Figure 3: the specs that would fail if a claim on this page stopped being true, narrowest first.*

| Claim | Spec that fails if it is false |
| --- | --- |
| Systems run highest priority first; a system removed mid-pass is skipped. | `src/engine/__tests__/engineWorld.test.ts` |
| The world renderer runs after the overlays. | `src/engine/render/__tests__/worldRendererSystem.test.ts` |
| The frame pass draws while the simulation is paused. | `src/engine/render/__tests__/pausedRenderIntegration.test.ts` |
| Outside elements never become bodies; a pointer over them is ignored; a queued move is not applied after the pointer leaves. | `src/lib/__tests__/domIntegration.test.ts` |
| A boundary follows the marker and the selectors it is given. | `src/lib/__tests__/sceneBoundary.test.ts` |
| The library does not name the application's UI library. | `src/__tests__/physicsLayering.test.ts` |
| A late subscriber is backfilled; a full mailbox drops its oldest entry. | `src/engine/events/__tests__/backfill.test.ts`, `src/engine/events/__tests__/mailbox.test.ts` |
| Every path named here exists, and every registered system is named here. | `src/__tests__/architectureDoc.test.ts` |

Run them all with:

```bash
npx vitest run
```

Questions the specs do not answer, which a reader should treat as open:

- Nothing checks the *priorities* the controller passes when it registers systems, only that the renderer's default priority is the lowest. The table in section 3 was read from a running app, by hand.
- Nothing checks the worked numbers of section 5 against a browser. The record in section 2 was captured once, by hand.
