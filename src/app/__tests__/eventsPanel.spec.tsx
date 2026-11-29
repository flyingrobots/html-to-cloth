import { describe, it, expect } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import App from '../../App'
import { EventsPanel } from '../EventsPanel'
import { EventBus } from '../../engine/events/bus'
import { EventIds } from '../../engine/events/ids'

function modKey() {
  const isMac = (globalThis.navigator?.platform || '').toLowerCase().includes('mac')
  return isMac ? 'Meta' : 'Control'
}

describe('Events panel (spec)', () => {
  it('toggles with Cmd/Ctrl+E and is non-modal (scene remains interactive)', async () => {
    render(<App />)
    const user = userEvent.setup()

    // Toggle open with modifier + E
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)
    // Title should be visible
    expect(await screen.findByText('Events')).toBeTruthy()
    // HUD tab should exist now
    expect(await screen.findByText('HUD')).toBeTruthy()

    // Non-modal: the primary scene button remains clickable
    const btn = await screen.findByRole('button', { name: /peel back/i })
    await user.click(btn)
    // Toggle closed with modifier + E
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)
    expect(screen.queryByText('Events')).toBeNull()
  })

  const openFloating = async () => {
    render(<App />)
    const user = userEvent.setup()
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)
    await user.click(await screen.findByRole('button', { name: 'Float' }))
    return screen.getByTestId('events-panel')
  }

  it('floating: dragging the header moves the panel by the drag distance', async () => {
    const panel = await openFloating()
    const before = { left: parseFloat(panel.style.left), top: parseFloat(panel.style.top) }

    fireEvent.mouseDown(screen.getByTestId('events-panel-drag-handle'), { clientX: 200, clientY: 100 })
    fireEvent.mouseMove(window, { clientX: 300, clientY: 150 })
    fireEvent.mouseUp(window)

    expect(parseFloat(panel.style.left)).toBe(before.left + 100)
    expect(parseFloat(panel.style.top)).toBe(before.top + 50)

    // The drag ended with the mouse-up, so further movement leaves the panel alone.
    fireEvent.mouseMove(window, { clientX: 900, clientY: 900 })
    expect(parseFloat(panel.style.left)).toBe(before.left + 100)
  })

  it('floating: pressing a button in the header does not start a drag', async () => {
    const panel = await openFloating()
    const left = panel.style.left

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Float' }), { clientX: 200, clientY: 100 })
    fireEvent.mouseMove(window, { clientX: 300, clientY: 150 })
    fireEvent.mouseUp(window)

    expect(panel.style.left).toBe(left)
  })

  it('floating: dragging the corner grip resizes the panel', async () => {
    const panel = await openFloating()
    const before = { width: parseFloat(panel.style.width), height: parseFloat(panel.style.height) }

    fireEvent.mouseDown(screen.getByTestId('events-panel-resize-handle'), { clientX: 500, clientY: 500 })
    fireEvent.mouseMove(window, { clientX: 560, clientY: 540 })
    fireEvent.mouseUp(window)

    expect(parseFloat(panel.style.width)).toBe(before.width + 60)
    expect(parseFloat(panel.style.height)).toBe(before.height + 40)
  })

  it('floating: the move handle can be focused and moves the panel from the keyboard', async () => {
    const panel = await openFloating()
    const before = { left: parseFloat(panel.style.left), top: parseFloat(panel.style.top) }
    const handle = screen.getByTestId('events-panel-move-handle')

    handle.focus()
    expect(document.activeElement).toBe(handle)
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.keyDown(handle, { key: 'ArrowDown' })

    expect(parseFloat(panel.style.left)).toBeGreaterThan(before.left)
    expect(parseFloat(panel.style.top)).toBeGreaterThan(before.top)
  })

  it('floating: keyboard movement stops at the same edge margin as a mouse drag', async () => {
    const panel = await openFloating()
    const handle = screen.getByTestId('events-panel-move-handle')

    for (let i = 0; i < 20; i++) {
      fireEvent.keyDown(handle, { key: 'ArrowLeft' })
      fireEvent.keyDown(handle, { key: 'ArrowUp' })
    }

    // Oracle: a mouse drag keeps the panel 8 px from the top and left edges.
    expect(parseFloat(panel.style.left)).toBe(8)
    expect(parseFloat(panel.style.top)).toBe(8)
  })

  it('floating: opens no wider than a narrow viewport, so the resize grip stays reachable', async () => {
    const original = { width: window.innerWidth, height: window.innerHeight }
    window.innerWidth = 390
    window.innerHeight = 700
    try {
      const panel = await openFloating()

      // Oracle: the 360 px minimum fits with 8 px clear on the right once the panel's corner moves
      // in from 24 to 390 - 360 - 8.
      expect(parseFloat(panel.style.left)).toBe(22)
      expect(parseFloat(panel.style.width)).toBe(360)
      // The default height of 460 fits in 700, so it is kept.
      expect(parseFloat(panel.style.height)).toBe(460)
    } finally {
      window.innerWidth = original.width
      window.innerHeight = original.height
    }
  })

  it('floating: brings the panel back into view when the window shrinks past where it was put', async () => {
    const original = { width: window.innerWidth, height: window.innerHeight }
    const panel = await openFloating()
    // Put the panel well to the right and down: from 24, 24 to 524, 224.
    fireEvent.mouseDown(screen.getByTestId('events-panel-drag-handle'), { clientX: 200, clientY: 100 })
    fireEvent.mouseMove(window, { clientX: 700, clientY: 300 })
    fireEvent.mouseUp(window)
    try {
      window.innerWidth = 500
      window.innerHeight = 400
      fireEvent(window, new Event('resize'))

      // Oracle: the panel keeps its 360 by 240 minimum on screen with 8 px clear on each side,
      // so its corner moves in to 500 - 360 - 8 and 400 - 240 - 8.
      expect(parseFloat(panel.style.left)).toBe(132)
      expect(parseFloat(panel.style.top)).toBe(152)
      expect(parseFloat(panel.style.width)).toBe(360)
      expect(parseFloat(panel.style.height)).toBe(240)
    } finally {
      window.innerWidth = original.width
      window.innerHeight = original.height
    }
  })

  it('floating: the panel cannot be moved off the right or bottom of the viewport', async () => {
    const panel = await openFloating()

    fireEvent.mouseDown(screen.getByTestId('events-panel-drag-handle'), { clientX: 200, clientY: 100 })
    fireEvent.mouseMove(window, { clientX: 9000, clientY: 9000 })
    fireEvent.mouseUp(window)

    // Oracle: as above, the minimum panel stays on screen with 8 px clear.
    expect(parseFloat(panel.style.left)).toBe(window.innerWidth - 360 - 8)
    expect(parseFloat(panel.style.top)).toBe(window.innerHeight - 240 - 8)
    expect(parseFloat(panel.style.width)).toBe(360)
    expect(parseFloat(panel.style.height)).toBe(240)
  })

  it('floating: reopening the panel fits it to a window that shrank while it was closed', async () => {
    const original = { width: window.innerWidth, height: window.innerHeight }
    const panel = await openFloating()
    const user = userEvent.setup()
    fireEvent.mouseDown(screen.getByTestId('events-panel-drag-handle'), { clientX: 200, clientY: 100 })
    fireEvent.mouseMove(window, { clientX: 700, clientY: 300 })
    fireEvent.mouseUp(window)
    expect(parseFloat(panel.style.left)).toBe(524)
    try {
      // Close, shrink the window with nothing listening, and reopen.
      await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)
      window.innerWidth = 500
      window.innerHeight = 400
      fireEvent(window, new Event('resize'))
      await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)

      const reopened = screen.getByTestId('events-panel')
      // Oracle: the 360 by 240 minimum on screen with 8 px clear: 500 - 360 - 8 and 400 - 240 - 8.
      expect(parseFloat(reopened.style.left)).toBe(132)
      expect(parseFloat(reopened.style.top)).toBe(152)
    } finally {
      window.innerWidth = original.width
      window.innerHeight = original.height
    }
  })

  it('floating: two arrow keys handled before a re-render both take effect', async () => {
    const panel = await openFloating()
    const before = { left: parseFloat(panel.style.left), top: parseFloat(panel.style.top) }
    const handle = screen.getByTestId('events-panel-move-handle')

    // One act: React does not re-render between the two key events.
    act(() => {
      fireEvent.keyDown(handle, { key: 'ArrowRight' })
      fireEvent.keyDown(handle, { key: 'ArrowDown' })
    })

    expect(parseFloat(panel.style.left)).toBe(before.left + 16)
    expect(parseFloat(panel.style.top)).toBe(before.top + 16)
  })

  it('floating: a window shrink in the middle of a resize drag ends the drag and keeps the panel usable', async () => {
    const original = { width: window.innerWidth, height: window.innerHeight }
    const panel = await openFloating()
    fireEvent.mouseDown(screen.getByTestId('events-panel-drag-handle'), { clientX: 200, clientY: 100 })
    fireEvent.mouseMove(window, { clientX: 700, clientY: 300 })
    fireEvent.mouseUp(window)
    try {
      fireEvent.mouseDown(screen.getByTestId('events-panel-resize-handle'), { clientX: 800, clientY: 500 })
      window.innerWidth = 500
      window.innerHeight = 400
      fireEvent(window, new Event('resize'))
      fireEvent.mouseMove(window, { clientX: 790, clientY: 490 })

      // Oracle: the shrink leaves a minimum-size panel on screen, and the drag that began in the
      // old window does not go on resizing it.
      expect(parseFloat(panel.style.width)).toBe(360)
      expect(parseFloat(panel.style.height)).toBe(240)
    } finally {
      fireEvent.mouseUp(window)
      window.innerWidth = original.width
      window.innerHeight = original.height
    }
  })

  it('floating: fits a viewport smaller than the minimum panel', async () => {
    const original = { width: window.innerWidth, height: window.innerHeight }
    window.innerWidth = 300
    window.innerHeight = 200
    try {
      const panel = await openFloating()

      // Oracle: 8 px clear on every side of a 300 by 200 viewport.
      expect(parseFloat(panel.style.left)).toBe(8)
      expect(parseFloat(panel.style.top)).toBe(8)
      expect(parseFloat(panel.style.width)).toBe(284)
      expect(parseFloat(panel.style.height)).toBe(184)
    } finally {
      window.innerWidth = original.width
      window.innerHeight = original.height
    }
  })

  it('floating: the resize grip reports the largest width the panel can reach where it is', async () => {
    await openFloating()

    // Oracle: from left 24 with 8 px clear on the right: the viewport width less 32.
    expect(screen.getByTestId('events-panel-resize-handle').getAttribute('aria-valuemax')).toBe(String(window.innerWidth - 32))
  })

  it('floating: a resize drag cannot push the panel past the edge of the viewport', async () => {
    const panel = await openFloating()

    fireEvent.mouseDown(screen.getByTestId('events-panel-resize-handle'), { clientX: 500, clientY: 500 })
    fireEvent.mouseMove(window, { clientX: 5000, clientY: 5000 })
    fireEvent.mouseUp(window)

    // Oracle: 8 px clear of the right and bottom edges, from a panel at 24, 24.
    expect(parseFloat(panel.style.width)).toBe(window.innerWidth - 24 - 8)
    expect(parseFloat(panel.style.height)).toBe(window.innerHeight - 24 - 8)
  })

  it('floating: a drag or resize captures the pointer, so its moves never reach the scene behind', async () => {
    // docs/adr/0001-debug-ui-is-outside-the-simulation.md: the scene ignores a pointer whose
    // target is debug UI. Capture keeps the target on the handle while the pointer is outside it.
    await openFloating()
    const captured: Array<{ testId: string | undefined; pointerId: number }> = []
    const original = Element.prototype.setPointerCapture
    Element.prototype.setPointerCapture = function (this: Element, pointerId: number) {
      captured.push({ testId: (this as HTMLElement).dataset.testid, pointerId })
    }
    try {
      fireEvent.pointerDown(screen.getByTestId('events-panel-resize-handle'), { pointerId: 7, button: 0 })
      fireEvent.pointerDown(screen.getByTestId('events-panel-drag-handle'), { pointerId: 8, button: 0 })
      // Pressing a button in the header is not a drag, so it must not capture.
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Float' }), { pointerId: 9, button: 0 })
    } finally {
      Element.prototype.setPointerCapture = original
    }

    expect(captured).toEqual([
      { testId: 'events-panel-resize-handle', pointerId: 7 },
      { testId: 'events-panel-drag-handle', pointerId: 8 },
    ])
  })

  it('floating: a drag left unfinished when the panel closes does not resume when it reopens', async () => {
    const panel = await openFloating()
    const user = userEvent.setup()
    const left = panel.style.left

    // Press on the header, then close the panel before releasing; the release is never seen.
    fireEvent.mouseDown(screen.getByTestId('events-panel-drag-handle'), { clientX: 200, clientY: 100 })
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)
    fireEvent.mouseUp(window)
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)

    fireEvent.mouseMove(window, { clientX: 400, clientY: 300 })

    expect(screen.getByTestId('events-panel').style.left).toBe(left)
  })

  it('floating: a drag is dropped when the window loses focus', async () => {
    const panel = await openFloating()
    const left = panel.style.left

    fireEvent.mouseDown(screen.getByTestId('events-panel-drag-handle'), { clientX: 200, clientY: 100 })
    fireEvent.blur(window)
    fireEvent.mouseMove(window, { clientX: 400, clientY: 300 })

    expect(panel.style.left).toBe(left)
  })

  it('floating: the resize grip reports a valid range and both dimensions to assistive technology', async () => {
    await openFloating()
    const grip = screen.getByTestId('events-panel-resize-handle')

    const now = Number(grip.getAttribute('aria-valuenow'))
    const min = Number(grip.getAttribute('aria-valuemin'))
    const max = Number(grip.getAttribute('aria-valuemax'))
    expect(min).toBeLessThanOrEqual(now)
    expect(now).toBeLessThanOrEqual(max)
    // Oracle: the panel opens floating at 620 by 460.
    expect(grip.getAttribute('aria-valuetext')).toBe('620 by 460 pixels')
  })

  it('floating: the controls scroll instead of squeezing the event list out of a small panel', async () => {
    await openFloating()

    // jsdom does no layout, so this pins the rule that does the work: the controls may take at
    // most the panel's height less 96 px, and scroll past that, which leaves the list 96 px.
    const controls = screen.getByTestId('events-panel-controls')
    expect(controls.style.maxHeight).toBe('calc(100% - 96px)')
    expect(controls.style.overflowY).toBe('auto')
    expect(controls.contains(screen.getByRole('button', { name: 'Float' }))).toBe(true)
    expect(controls.contains(screen.getByTestId('events-panel-list'))).toBe(false)
  })

  it('floating: the corner grip can be focused and resizes the panel from the keyboard', async () => {
    const panel = await openFloating()
    const before = { width: parseFloat(panel.style.width), height: parseFloat(panel.style.height) }
    const grip = screen.getByTestId('events-panel-resize-handle')

    grip.focus()
    expect(document.activeElement).toBe(grip)
    fireEvent.keyDown(grip, { key: 'ArrowRight' })
    fireEvent.keyDown(grip, { key: 'ArrowDown' })

    expect(parseFloat(panel.style.width)).toBeGreaterThan(before.width)
    expect(parseFloat(panel.style.height)).toBeGreaterThan(before.height)
  })

  it('floating: keyboard resizing stops at the minimum size', async () => {
    const panel = await openFloating()
    const grip = screen.getByTestId('events-panel-resize-handle')

    // Oracle: the panel's minimum floating size is 360 by 240. From 620 by 460 in 16 px steps,
    // 17 presses reach the minimum width and 14 the minimum height; 20 also presses at the limit.
    for (let i = 0; i < 20; i++) {
      fireEvent.keyDown(grip, { key: 'ArrowLeft' })
      fireEvent.keyDown(grip, { key: 'ArrowUp' })
    }

    expect(parseFloat(panel.style.width)).toBe(360)
    expect(parseFloat(panel.style.height)).toBe(240)
  })

  it('floating: the event list sits inside the panel instead of spilling below its background', async () => {
    const panel = await openFloating()

    // The panel is a column that clips its content; the list takes whatever height is left over.
    expect(panel.style.display).toBe('flex')
    expect(panel.style.flexDirection).toBe('column')
    expect(panel.style.overflow).toBe('hidden')
    const list = screen.getByTestId('events-panel-list')
    expect(list.style.flexGrow).toBe('1')
    expect(list.style.minHeight).toBe('0')
  })

  it('opens showing meaningful events only: per-frame and per-move rows are off until asked for', async () => {
    render(<App />)
    const user = userEvent.setup()
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)

    // Perf rows arrive twice a frame and pointer rows on every mouse move; on by default they
    // bury everything else and make an idle scene look busy.
    expect(screen.getByRole('checkbox', { name: 'PerfRow' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'PointerMove' })).not.toBeChecked()
    for (const type of ['Collision', 'Sleep', 'Pick', 'Registry', 'CcdHit']) {
      expect(screen.getByRole('checkbox', { name: type })).toBeChecked()
    }
  })

  it('shows the HUD readout when the HUD tab is selected', async () => {
    render(<App />)
    const user = userEvent.setup()
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)
    expect(screen.queryByText('visualViewport')).toBeNull()

    await user.click(await screen.findByRole('tab', { name: 'HUD' }))

    expect(await screen.findByText('visualViewport')).toBeTruthy()
  })
})

describe('Events panel and the event bus', () => {
  it('keeps reading pointer moves while their rows are switched off, so its mailbox does not fill', async () => {
    const bus = new EventBus({ capacity: 64, mailboxCapacity: 64 })
    render(
      <MantineProvider>
        <EventsPanel open onOpenChange={() => {}} bus={bus} />
      </MantineProvider>
    )
    // PointerMove rows are off by default.
    for (let i = 0; i < 10; i++) {
      bus.publish('frameBegin', EventIds.PointerMove, (w) => {
        w.f32[0] = i
        w.f32[1] = i
      })
    }
    const backlog = () => bus.stats().subscribers.mailboxes.find((m) => m.id === 'ui.eventsPanel')?.frameBegin

    await waitFor(() => expect(backlog()).toBe(0))
    expect(screen.queryByText('PointerMove', { selector: 'td' })).toBeNull()
  })
})

