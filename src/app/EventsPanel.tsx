import { useEffect, useMemo, useRef, useState } from 'react'
import { Affix, Group, Paper, ScrollArea, Table, Text, TextInput, Button, Checkbox, Tabs, Slider, Code, Stack } from '@mantine/core'
import type { EventBus, Channel, EventHeaderView, EventReader, BusStats } from '../engine/events/bus'
import type { EngineActions } from '../engine/debug/engineActions'
import { EventIds } from '../engine/events/ids'

/** Smallest floating panel. At this size the controls scroll and the list keeps a few rows. */
const FLOAT_MIN_WIDTH = 360
const FLOAT_MIN_HEIGHT = 240
/** Height the event list always keeps, however much room the controls would like. */
const LIST_MIN_HEIGHT = 96
/** Pixels one arrow-key press moves, grows or shrinks the floating panel by. */
const FLOAT_KEY_STEP = 16
/** Closest a floating panel's top-left corner gets to the top and left edges of the page. */
const FLOAT_EDGE_MARGIN = 8

/** Where the floating panel is and how big it is, in page pixels. Kept as one value so every change fits both at once. */
type FloatRect = { x: number; y: number; width: number; height: number }

/**
 * The rectangle a floating panel may have, nearest the one asked for.
 *
 * Position first: the corner is no closer than the edge margin to the top and left, and far enough
 * from the right and bottom that a minimum-size panel is still on screen. Then size: no smaller
 * than the minimum and never past the right or bottom edge, so the resize grip stays on screen. On
 * a viewport too small for the minimum, the viewport wins.
 */
function fitFloatRect(rect: FloatRect): FloatRect {
  const maxX = Math.max(FLOAT_EDGE_MARGIN, window.innerWidth - FLOAT_MIN_WIDTH - FLOAT_EDGE_MARGIN)
  const maxY = Math.max(FLOAT_EDGE_MARGIN, window.innerHeight - FLOAT_MIN_HEIGHT - FLOAT_EDGE_MARGIN)
  const x = Math.min(Math.max(rect.x, FLOAT_EDGE_MARGIN), maxX)
  const y = Math.min(Math.max(rect.y, FLOAT_EDGE_MARGIN), maxY)
  return {
    x,
    y,
    width: Math.min(Math.max(rect.width, FLOAT_MIN_WIDTH), maxFloatWidth(x)),
    height: Math.min(Math.max(rect.height, FLOAT_MIN_HEIGHT), Math.max(0, window.innerHeight - y - FLOAT_EDGE_MARGIN)),
  }
}

/** Widest a floating panel whose left edge is at `x` can be without passing the right edge. */
function maxFloatWidth(x: number): number {
  return Math.max(0, window.innerWidth - x - FLOAT_EDGE_MARGIN)
}

const EVENTS_TABS = ['stream', 'latest', 'stats', 'hud'] as const
type EventsTab = (typeof EVENTS_TABS)[number]

export function EventsPanel({
  open,
  onOpenChange,
  bus,
  actions,
  realTime,
  onRealTimeChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  bus?: EventBus | null
  actions?: EngineActions | null
  realTime?: boolean
  onRealTimeChange?: (enabled: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<Array<{ time: number; ch: Channel; type: string; detail: string }>>([])
  const [latest, setLatest] = useState<Record<string, { ch: Channel; detail: string; time: number }>>({})
  const [stats, setStats] = useState<BusStats | null>(null)
  const [paused, setPaused] = useState(() => realTime === false)
  const [autoScroll, setAutoScroll] = useState(true)
  const [activeTab, setActiveTab] = useState<EventsTab>('stream')
  const [panelHeight, setPanelHeight] = useState(45)
  const [dock, setDock] = useState<'left' | 'right' | 'float'>('right')
  /** Position and size of the floating panel (a docked panel is sized by its slider instead). */
  const [floatRect, setFloatRect] = useState<FloatRect>({ x: 24, y: 24, width: 620, height: 460 })
  const draggingRef = useRef<{ kind: 'move' | 'resize'; startX: number; startY: number; start: FloatRect } | null>(null)
  const [enabledChannels, setEnabledChannels] = useState<Record<Channel, boolean>>({ frameBegin: true, fixedEnd: true, frameEnd: true, immediate: true })
  const [enabledTypes, setEnabledTypes] = useState<Record<string, boolean>>({
    // Off by default: perf rows arrive twice a frame and pointer rows on every mouse move, which
    // buries the events that mean something and makes an idle scene look busy.
    PointerMove: false,
    PerfRow: false,
    CcdHit: true,
    Collision: true,
    Registry: true,
    Pick: true,
    Sleep: true,
  })
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const cursorRef = useRef<ReturnType<EventBus['subscribe']> | null>(null)
  const rafRef = useRef<number | null>(null)
  const [hud, setHud] = useState<null | {
    dpr: number
    inner: { w: number; h: number }
    vv: { w: number; h: number; x: number; y: number } | null
    domRect: { left: number; top: number; width: number; height: number } | null
    aabb: { min: { x: number; y: number }; max: { x: number; y: number } } | null
  }>(null)

  useEffect(() => {
    setPaused(realTime === false)
  }, [realTime])

  // Subscribe when opened and bus available
  useEffect(() => {
    if (!open || !bus) return
    // Subscribe to a minimal set: pointer moves (frameBegin) + perf rows (frameEnd)
    cursorRef.current = bus.subscribe('ui.eventsPanel', [
      { channel: 'frameBegin', ids: [EventIds.PointerMove] },
      { channel: 'fixedEnd', ids: [EventIds.CollisionV2, EventIds.Sleep] },
      {
        channel: 'frameEnd',
        ids: [
          EventIds.PerfRow,
          EventIds.CcdHit,
          EventIds.RegistryAdd,
          EventIds.RegistryUpdate,
          EventIds.RegistryRemove,
          EventIds.Pick,
        ],
      },
    ])

    const read = () => {
      const cur = cursorRef.current
      if (!cur) return
      if (!paused) {
        if (enabledChannels.frameBegin) {
          // Read even when the rows are switched off, as the other channels do. A subscribed
          // channel that is never read fills its mailbox and then counts every event as a drop.
          cur.read('frameBegin', (h: EventHeaderView, r: EventReader) => {
            if (!enabledTypes.PointerMove) return
            const x = r.f32[0]; const y = r.f32[1]
            pushRow(h, 'frameBegin', 'PointerMove', `x=${x.toFixed(3)} y=${y.toFixed(3)}`)
          }, 128)
        }
        if (enabledChannels.fixedEnd) {
          cur.read('fixedEnd', (h: EventHeaderView, r: EventReader) => {
            const id = h.id >>> 0
            if (id === EventIds.CollisionV2 && enabledTypes.Collision) {
              const a = r.u32[0] >>> 0
              const b = r.u32[1] >>> 0
              const depth = r.f32[4]
              pushRow(
                h,
                'fixedEnd',
                'Collision',
                `a=${a} b=${b} depth=${depth.toFixed(3)}`
              )
            } else if (id === EventIds.Sleep && enabledTypes.Sleep) {
              const eid = r.u32[0] >>> 0
              pushRow(h, 'fixedEnd', 'Sleep', `id=${eid}`)
            }
          }, 128)
        }
        if (enabledChannels.frameEnd) {
          cur.read('frameEnd', (h: EventHeaderView, r: EventReader) => {
            // Distinguish by header id (Phase 0 stores numeric ids in header)
            const id = h.id >>> 0
            if (id === EventIds.PerfRow && enabledTypes.PerfRow) {
              const ms = r.f32[0]
              const lane = r.u32[0] >>> 0
              const laneLabel =
                lane === 0 ? 'rigid:fixed' :
                lane === 1 ? 'cloth:fixed' :
                lane === 2 ? 'render:frame' :
                `lane-${lane}`
              pushRow(h, 'frameEnd', 'PerfRow', `${laneLabel} ${ms.toFixed(2)} ms`)
            } else if (id === EventIds.CcdHit && enabledTypes.CcdHit) {
              const t = r.f32[0]
              const nx = r.f32[1]
              const ny = r.f32[2]
              pushRow(h, 'frameEnd', 'CcdHit', `t=${t.toFixed(3)} n=(${nx.toFixed(2)}, ${ny.toFixed(2)})`)
            } else if (enabledTypes.Registry && (id === EventIds.RegistryAdd || id === EventIds.RegistryUpdate || id === EventIds.RegistryRemove)) {
              const detail =
                id === EventIds.RegistryAdd ? 'add' : id === EventIds.RegistryUpdate ? 'update' : 'remove'
              pushRow(h, 'frameEnd', 'Registry', detail)
            } else if (id === EventIds.Pick && enabledTypes.Pick) {
              const eid = r.u32[0] >>> 0
              const px = r.f32[0]
              const py = r.f32[1]
              pushRow(h, 'frameEnd', 'Pick', `id=${eid} p=(${px.toFixed(3)}, ${py.toFixed(3)})`)
            } else if (id === EventIds.Sleep && enabledTypes.Sleep) {
              const eid = r.u32[0] >>> 0
              pushRow(h, 'frameEnd', 'Sleep', `id=${eid}`)
            }
          }, 128)
        }
      }
      // Keep pumping
      rafRef.current = window.requestAnimationFrame(read)
    }
    const pushRow = (_h: EventHeaderView, ch: Channel, type: string, detail: string) => {
      setRows((prev) => {
        const next = prev.length > 200 ? prev.slice(prev.length - 200) : prev.slice(0)
        next.push({ time: Date.now(), ch, type, detail })
        return next
      })
      setLatest((prev) => ({ ...prev, [type]: { ch, detail, time: Date.now() } }))
    }
    rafRef.current = window.requestAnimationFrame(read)
    const statsTimer = window.setInterval(() => {
      if (paused) return
      try { setStats(bus.stats()) } catch { /* stats are advisory; retry on the next tick */ }
    }, 300)
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      cursorRef.current = null
      window.clearInterval(statsTimer)
    }
  }, [open, bus, paused, enabledChannels.frameBegin, enabledChannels.frameEnd, enabledTypes.PointerMove, enabledTypes.PerfRow, enabledTypes.CcdHit])

  // Lightweight HUD to surface viewport/DPR and the first static AABB mapping
  useEffect(() => {
    if (!open) return
    const id = window.setInterval(() => {
      const vv = window.visualViewport
      const aabb = window.__playwrightHarness?.overlay?.aabbs?.[0] ?? null
      const el = document.querySelector('.rigid-static') as HTMLElement | null
      const rect = el?.getBoundingClientRect?.()
      setHud({
        dpr: window.devicePixelRatio ?? 1,
        inner: { w: window.innerWidth, h: window.innerHeight },
        vv: vv ? { w: vv.width ?? 0, h: vv.height ?? 0, x: vv.offsetLeft ?? 0, y: vv.offsetTop ?? 0 } : null,
        domRect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
        aabb: aabb ?? null,
      })
    }, 500)
    return () => window.clearInterval(id)
  }, [open])

  // Reset filter when panel closes
  useEffect(() => { if (!open) setQuery('') }, [open])

  // Drag/resize handlers for floating mode
  useEffect(() => {
    if (!open) return
    const onMove = (e: MouseEvent) => {
      const drag = draggingRef.current
      if (!drag) return
      e.preventDefault()
      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY
      const { start } = drag
      if (drag.kind === 'move') {
        setFloatRect(fitFloatRect({ ...start, x: start.x + dx, y: start.y + dy }))
      } else if (drag.kind === 'resize') {
        setFloatRect(fitFloatRect({ ...start, width: start.width + dx, height: start.height + dy }))
      }
    }
    const onUp = () => { draggingRef.current = null }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    // The release is not always seen: the window can lose focus mid-drag.
    window.addEventListener('blur', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onUp)
      // Closing the panel ends any drag in progress, so it cannot resume when the panel reopens.
      draggingRef.current = null
    }
  }, [open])

  // A floating panel is fitted to the viewport when it appears (opened, or switched to floating)
  // and whenever the window is resized, so it cannot be left off screen.
  useEffect(() => {
    if (!open || dock !== 'float') return
    const fit = () => {
      // A drag measured against the old window would go on from a stale starting rectangle.
      draggingRef.current = null
      setFloatRect(fitFloatRect)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [open, dock])

  const filtered = useMemo(() => {
    if (!query) return rows
    const q = query.toLowerCase()
    return rows.filter((r) => r.type.toLowerCase().includes(q) || r.detail.toLowerCase().includes(q) || r.ch.toLowerCase().includes(q))
  }, [rows, query])

  // Auto-scroll when new rows arrive
  useEffect(() => {
    if (!autoScroll || paused) return
    const el = scrollerRef.current?.querySelector('[data-scrollarea-viewport]') as HTMLElement | null
    if (el) el.scrollTop = el.scrollHeight
  }, [filtered.length, autoScroll, paused])

  if (!open) return null

  const floating = dock === 'float'

  /** Starts a move or resize; the window listeners above follow the mouse until it is released. */
  const startDrag = (kind: 'move' | 'resize') => (event: React.MouseEvent) => {
    if (!floating || event.button !== 0) return
    // Controls inside the header keep their own behaviour.
    if (kind === 'move' && (event.target as HTMLElement).closest('button, input, label')) return
    event.preventDefault()
    draggingRef.current = {
      kind,
      startX: event.clientX,
      startY: event.clientY,
      start: floatRect,
    }
  }

  /** Arrow keys on the focused move handle move the panel, with the same edge margin as the mouse. */
  const moveFromKeyboard = (event: React.KeyboardEvent) => {
    const steps: Record<string, { dx: number; dy: number }> = {
      ArrowRight: { dx: FLOAT_KEY_STEP, dy: 0 },
      ArrowLeft: { dx: -FLOAT_KEY_STEP, dy: 0 },
      ArrowDown: { dx: 0, dy: FLOAT_KEY_STEP },
      ArrowUp: { dx: 0, dy: -FLOAT_KEY_STEP },
    }
    const step = steps[event.key]
    if (!step) return
    event.preventDefault()
    setFloatRect((rect) => fitFloatRect({ ...rect, x: rect.x + step.dx, y: rect.y + step.dy }))
  }

  /**
   * Captures the pointer for the length of a move or resize. While captured, every pointer event
   * targets the handle, which is debug UI, so the scene ignores the pointer (ADR 0001) even when
   * it runs ahead of the panel's edge onto the page behind.
   */
  const capturePointer = (kind: 'move' | 'resize') => (event: React.PointerEvent<HTMLElement>) => {
    if (!floating || event.button !== 0) return
    if (kind === 'move' && (event.target as HTMLElement).closest('button, input, label')) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  /** Arrow keys on the focused grip resize the panel, with the same minimum size as the mouse. */
  const resizeFromKeyboard = (event: React.KeyboardEvent) => {
    const steps: Record<string, { dw: number; dh: number }> = {
      ArrowRight: { dw: FLOAT_KEY_STEP, dh: 0 },
      ArrowLeft: { dw: -FLOAT_KEY_STEP, dh: 0 },
      ArrowDown: { dw: 0, dh: FLOAT_KEY_STEP },
      ArrowUp: { dw: 0, dh: -FLOAT_KEY_STEP },
    }
    const step = steps[event.key]
    if (!step) return
    event.preventDefault()
    setFloatRect((rect) => fitFloatRect({ ...rect, width: rect.width + step.dw, height: rect.height + step.dh }))
  }

  // The panel is a column that clips its content: the header takes the height it needs (it wraps
  // when the panel is narrow) and the event list takes the rest, so nothing spills below the
  // panel's background.
  const panelStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    ...(floating
      ? { position: 'fixed', left: floatRect.x, top: floatRect.y, width: floatRect.width, height: floatRect.height, zIndex: 1200 }
      : { height: `${panelHeight}vh`, minHeight: 220 }),
  }

  const panel = (
      <Paper withBorder radius="md" shadow="sm" data-testid="events-panel" data-physics-ignore style={panelStyle}>
        {/* The controls wrap when the panel is narrow. They scroll before they take the list's room. */}
        <div
          data-testid="events-panel-controls"
          style={{ flexShrink: 0, maxHeight: `calc(100% - ${LIST_MIN_HEIGHT}px)`, overflowY: 'auto' }}
        >
        <Group p="sm" justify="space-between" wrap="wrap" gap="xs">
          <Group
            gap="xs"
            align="center"
            data-testid="events-panel-drag-handle"
            onMouseDown={startDrag('move')}
            onPointerDown={capturePointer('move')}
            style={{ cursor: floating ? 'grab' : 'default', flex: floating ? 1 : undefined, userSelect: 'none' }}
          >
            <Text fw={600}>Events</Text>
            <Group gap={4} wrap="nowrap">
              <Button size="xs" variant={dock === 'left' ? 'filled' : 'light'} onClick={() => setDock('left')}>Dock L</Button>
              <Button size="xs" variant={dock === 'right' ? 'filled' : 'light'} onClick={() => setDock('right')}>Dock R</Button>
              <Button size="xs" variant={dock === 'float' ? 'filled' : 'light'} onClick={() => setDock('float')}>Float</Button>
            </Group>
            {floating ? (
              <Text
                size="xs"
                c="dimmed"
                component="span"
                data-testid="events-panel-move-handle"
                role="button"
                tabIndex={0}
                aria-label="Move events panel (drag, or arrow keys)"
                onKeyDown={moveFromKeyboard}
              >
                Drag here to move
              </Text>
            ) : null}
          </Group>
          <Group gap="xs" wrap="wrap">
            <TextInput aria-label="Filter events" placeholder="Filter…" value={query} onChange={(e) => setQuery(e.currentTarget.value)} style={{ minWidth: 120 }} />
            <Checkbox label="Auto-scroll" checked={autoScroll} onChange={(e) => setAutoScroll(e.currentTarget.checked)} styles={{ label: { whiteSpace: 'nowrap' } }} />
            <Button size="xs" variant="outline" style={{ flexShrink: 0 }} onClick={() => setRows([])}>Clear</Button>
            <Button
              size="xs"
              variant="default"
              style={{ flexShrink: 0 }}
              onClick={() => {
                const next = !paused
                setPaused(next)
                const desiredRealTime = !next
                if (onRealTimeChange) onRealTimeChange(desiredRealTime)
                else actions?.setRealTime?.(desiredRealTime)
              }}
            >
              {paused ? 'Resume' : 'Pause'}
            </Button>
            <Button size="xs" variant="default" style={{ flexShrink: 0 }} onClick={() => onOpenChange(false)}>Close</Button>
          </Group>
        </Group>
        {floating ? null : (
          // Docked panels are sized by this slider; a floating panel is sized by its corner grip.
          <Group pl="sm" pr="sm" pb="lg" gap="md" align="center">
            <Text size="xs" fw={600}>Height</Text>
            <Slider value={panelHeight} onChange={setPanelHeight} min={30} max={75} step={1} style={{ width: 200 }} marks={[{ value: 30, label: '30vh' }, { value: 50, label: '50vh' }, { value: 70, label: '70vh' }]} />
          </Group>
        )}
        <Group pl="sm" pr="sm" gap="xl" wrap="wrap">
          <Group gap="xs">
            <Text size="sm" fw={600}>Channels</Text>
            {(['frameBegin','fixedEnd','frameEnd','immediate'] as Channel[]).map((ch) => (
              <Checkbox key={ch} label={ch} checked={enabledChannels[ch]} onChange={(e) => setEnabledChannels((prev) => ({ ...prev, [ch]: e.currentTarget.checked }))} />
            ))}
          </Group>
          <Group gap="xs">
            <Text size="sm" fw={600}>Types</Text>
            {['PointerMove','PerfRow','CcdHit','Collision','Registry','Pick','Sleep'].map((t) => (
              <Checkbox key={t} label={t} checked={enabledTypes[t]} onChange={(e) => setEnabledTypes((prev) => ({ ...prev, [t]: e.currentTarget.checked }))} />
            ))}
          </Group>
        </Group>
        </div>
        <ScrollArea data-testid="events-panel-list" style={{ flexGrow: 1, flexBasis: 0, minHeight: 0 }} viewportRef={scrollerRef}>
          <Tabs value={activeTab} onChange={(v) => { const tab = EVENTS_TABS.find((t) => t === v); if (tab) setActiveTab(tab) }} keepMounted={false}>
            <Tabs.List>
            <Tabs.Tab value="stream">Stream</Tabs.Tab>
            <Tabs.Tab value="latest">Latest</Tabs.Tab>
            <Tabs.Tab value="stats">Stats</Tabs.Tab>
            <Tabs.Tab value="hud">HUD</Tabs.Tab>
          </Tabs.List>
            <Tabs.Panel value="stream">
              <Table striped highlightOnHover stickyHeader>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Ch</Table.Th>
                    <Table.Th>Type</Table.Th>
                    <Table.Th>Detail</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {filtered.map((r, i) => (
                    <Table.Tr key={i}>
                      <Table.Td>{r.ch}</Table.Td>
                      <Table.Td>{r.type}</Table.Td>
                      <Table.Td>{r.detail}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Tabs.Panel>
            <Tabs.Panel value="latest">
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Type</Table.Th>
                    <Table.Th>Channel</Table.Th>
                    <Table.Th>Detail</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {Object.entries(latest).map(([type, v]) => (
                    <Table.Tr key={type}>
                      <Table.Td>{type}</Table.Td>
                      <Table.Td>{v.ch}</Table.Td>
                      <Table.Td>{v.detail}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Tabs.Panel>
            <Tabs.Panel value="stats">
              {stats ? (
                <>
                  <Text size="sm" fw={600} pl="sm" pr="sm" pt="xs">Bus internals</Text>
                  <Table withTableBorder withColumnBorders>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Channel</Table.Th>
                        <Table.Th>seqHead</Table.Th>
                        <Table.Th>tick</Table.Th>
                        <Table.Th>subs</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {(['frameBegin','fixedEnd','frameEnd','immediate'] as Channel[]).map((ch) => (
                        <Table.Tr key={ch}>
                          <Table.Td>{ch}</Table.Td>
                          <Table.Td>{stats.channels[ch].seqHead}</Table.Td>
                          <Table.Td>{stats.channels[ch].tick}</Table.Td>
                          <Table.Td>{stats.channels[ch].subs}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                  <Group pl="sm" pr="sm" pt="xs" gap="xl">
                    <Text size="sm">capacity={stats.capacity}</Text>
                    <Text size="sm">mailboxCapacity={stats.mailboxCapacity}</Text>
                    <Text size="sm">subscribers={stats.subscribers.total}</Text>
                    <Text size="sm">drops: ch={stats.drops.channel} tomb={stats.drops.tombstone}</Text>
                  </Group>
                  {stats.subscribers.mailboxes.length ? (
                    <>
                      <Text size="sm" fw={600} pl="sm" pr="sm" pt="xs">Top mailboxes by backlog</Text>
                      <Table withTableBorder withColumnBorders>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th>Subscriber</Table.Th>
                            <Table.Th>frameBegin</Table.Th>
                            <Table.Th>fixedEnd</Table.Th>
                            <Table.Th>frameEnd</Table.Th>
                            <Table.Th>immediate</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {[...stats.subscribers.mailboxes]
                            .sort((a, b) => (b.frameBegin+b.fixedEnd+b.frameEnd+b.immediate) - (a.frameBegin+a.fixedEnd+a.frameEnd+a.immediate))
                            .slice(0, 5)
                            .map((m) => (
                              <Table.Tr key={m.id}>
                                <Table.Td>{m.id}</Table.Td>
                                <Table.Td>{m.frameBegin}</Table.Td>
                                <Table.Td>{m.fixedEnd}</Table.Td>
                                <Table.Td>{m.frameEnd}</Table.Td>
                                <Table.Td>{m.immediate}</Table.Td>
                              </Table.Tr>
                            ))}
                        </Table.Tbody>
                      </Table>
                    </>
                  ) : null}
                </>
              ) : <Text pl="sm" pr="sm">No stats yet</Text>}
            </Tabs.Panel>
            <Tabs.Panel value="hud">
              <Stack gap={6} p="xs" c="dimmed" fz="xs">
                <Group gap="sm" wrap="wrap">
                  <Text fw={600}>DPR</Text><Code>{hud?.dpr.toFixed(2) ?? '–'}</Code>
                  <Text fw={600}>Inner</Text><Code>{hud ? `${hud.inner.w}×${hud.inner.h}` : '–'}</Code>
                  <Text fw={600}>visualViewport</Text><Code>{hud?.vv ? `${hud.vv.w}×${hud.vv.h} @ (${hud.vv.x},${hud.vv.y})` : 'n/a'}</Code>
                </Group>
                <Group gap="sm" wrap="wrap">
                  <Text fw={600}>DOM .rigid-static</Text>
                  <Code>
                    {hud?.domRect
                      ? `l=${hud.domRect.left.toFixed(1)} t=${hud.domRect.top.toFixed(1)} w=${hud.domRect.width.toFixed(1)} h=${hud.domRect.height.toFixed(1)}`
                      : 'none'}
                  </Code>
                </Group>
                <Group gap="sm" wrap="wrap">
                  <Text fw={600}>First AABB</Text>
                  <Code>
                    {hud?.aabb
                      ? `min=(${hud.aabb.min.x.toFixed(3)},${hud.aabb.min.y.toFixed(3)}) max=(${hud.aabb.max.x.toFixed(3)},${hud.aabb.max.y.toFixed(3)})`
                      : 'none'}
                  </Code>
                </Group>
              </Stack>
            </Tabs.Panel>
          </Tabs>
        </ScrollArea>
        {floating ? (
          <div
            data-testid="events-panel-resize-handle"
            role="separator"
            tabIndex={0}
            aria-label="Resize events panel (arrow keys)"
            aria-valuenow={floatRect.width}
            aria-valuemin={Math.min(FLOAT_MIN_WIDTH, floatRect.width)}
            aria-valuemax={Math.max(floatRect.width, maxFloatWidth(floatRect.x))}
            aria-valuetext={`${floatRect.width} by ${floatRect.height} pixels`}
            onMouseDown={startDrag('resize')}
            onPointerDown={capturePointer('resize')}
            onKeyDown={resizeFromKeyboard}
            style={{
              position: 'absolute',
              right: 0,
              bottom: 0,
              width: 18,
              height: 18,
              cursor: 'nwse-resize',
              // Two diagonal strokes, the usual corner-grip mark.
              background:
                'linear-gradient(135deg, transparent 50%, var(--mantine-color-dimmed) 50%, var(--mantine-color-dimmed) 58%, transparent 58%, transparent 72%, var(--mantine-color-dimmed) 72%, var(--mantine-color-dimmed) 80%, transparent 80%)',
            }}
          />
        ) : null}
      </Paper>
  )

  if (floating) return panel

  return (
    <Affix position={{ left: dock === 'left' ? 12 : undefined, right: dock === 'right' ? 12 : undefined, bottom: 12 }}>
      {panel}
    </Affix>
  )
}
