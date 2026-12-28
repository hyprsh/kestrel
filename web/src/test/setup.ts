import * as matchers from '@testing-library/jest-dom/matchers'
import { Toast } from '@hyprsh/design'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, expect } from 'bun:test'
import { server } from './server'

expect.extend(matchers)

// Lazy-loaded screens can take >1 s on their first dynamic import under full parallel load.
configure({ asyncUtilTimeout: 5000 })

// Unhandled requests fail the test: every call the SPA makes needs a handler typed from the spec.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  cleanup()
  Toast.toasts.clear() // a Toast from one test must not show in the next
  if (document.querySelector('[data-hy-toaster]')) {
    throw new Error('A test triggered useToasts() without mounting <Toast />; wrap the render with <Toast /> or <App />.')
  }
  server.resetHandlers()
  sessionStorage.clear()
  localStorage.clear() // remembered UI state (open seasons, theme) must not leak into the next test
  history.replaceState(null, '', '/') // nor the screen and filter in the address bar
})
afterAll(() => server.close())
