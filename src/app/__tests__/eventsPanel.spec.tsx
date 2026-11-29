import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../App'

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

  it('shows the HUD readout when the HUD tab is selected', async () => {
    render(<App />)
    const user = userEvent.setup()
    await user.keyboard(`{${modKey()}>}e{/${modKey()}}`)
    expect(screen.queryByText('visualViewport')).toBeNull()

    await user.click(await screen.findByRole('tab', { name: 'HUD' }))

    expect(await screen.findByText('visualViewport')).toBeTruthy()
  })
})
