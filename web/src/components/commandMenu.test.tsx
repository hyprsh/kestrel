import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, mock } from 'bun:test'
import { createRef } from 'react'
import { CommandMenu } from './CommandMenu'

const open = (onClose = mock()) => {
  render(
    <CommandMenu label="Commands" query="" onQueryChange={() => {}} onClose={onClose} inputRef={createRef<HTMLInputElement>()}>
      rows
    </CommandMenu>,
  )
  return onClose
}

describe('CommandMenu on a phone', () => {
  const real = Object.getOwnPropertyDescriptor(window, 'visualViewport')
  afterEach(() => {
    if (real) Object.defineProperty(window, 'visualViewport', real)
    else delete (window as { visualViewport?: unknown }).visualViewport
  })

  it('closes on Back, rather than staying over the page it went back to', () => {
    const onClose = open()
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('follows what the on-screen keyboard leaves in view', () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    open()
    const popup = screen.getByRole('dialog', { name: 'Commands' })
    viewport.height = 420
    viewport.offsetTop = 30
    act(() => void viewport.dispatchEvent(new Event('resize')))
    expect(popup.style.getPropertyValue('--visible-height')).toBe('420px')
    expect(popup.style.getPropertyValue('--visible-top')).toBe('30px')
  })
})
