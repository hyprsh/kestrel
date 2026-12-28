import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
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
    mock.restore()
    if (real) Object.defineProperty(window, 'visualViewport', real)
    else delete (window as { visualViewport?: unknown }).visualViewport
  })

  it('closes on Back, rather than staying over the page it went back to', () => {
    const onClose = open()
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  /** Opens the menu on an 800px screen, then shows `view` of it. */
  const showing = (view: { height: number; offsetTop: number; scale: number }) => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800)
    open()
    Object.assign(viewport, view)
    act(() => void viewport.dispatchEvent(new Event('resize')))
    const { style } = screen.getByRole('dialog', { name: 'Commands' })
    return [style.getPropertyValue('--covered-top'), style.getPropertyValue('--covered-bottom')]
  }

  it('keeps its content clear of what the on-screen keyboard covers', () => {
    expect(showing({ height: 420, offsetTop: 30, scale: 1 })).toEqual(['30px', '350px'])
  })

  it('leaves a pinch zoom alone', () => {
    expect(showing({ height: 400, offsetTop: 100, scale: 2 })).toEqual(['0px', '0px'])
  })
})
