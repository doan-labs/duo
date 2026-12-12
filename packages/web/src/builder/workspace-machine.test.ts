import { expect, test } from 'bun:test'
import { chatShowing, connectionOpen, initialView, nextView, previewShowing, type View } from './workspace-machine'

const build: View = { mode: 'build', tab: 'chat', connection: false }
const sim: View = { mode: 'simulator' }

test('the upcoming workspace opens on the simulator, the live one on Build and Chat', () => {
  expect(initialView(true)).toEqual(sim)
  expect(initialView(false)).toEqual(build)
})

test('switching to Simulator and back lands on Chat with the Connection panel closed', () => {
  const preview = nextView(build, { type: 'set-tab', tab: 'preview' })
  expect(preview).toEqual({ mode: 'build', tab: 'preview', connection: false })
  expect(nextView(preview, { type: 'set-mode', mode: 'simulator' })).toEqual(sim)
  expect(nextView(sim, { type: 'set-mode', mode: 'build' })).toEqual(build)
})

test('the Connection panel opens and closes within Build only', () => {
  const open = nextView(build, { type: 'open-connection' })
  expect(open).toEqual({ mode: 'build', tab: 'chat', connection: true })
  expect(nextView(open, { type: 'close-connection' })).toEqual(build)
})

test('leaving Build drops an open Connection panel (the illegal overlap)', () => {
  const open = nextView(build, { type: 'open-connection' })
  const left = nextView(open, { type: 'set-mode', mode: 'simulator' })
  expect(left).toEqual(sim)
  expect(connectionOpen(left)).toBe(false)
  // Nothing reopens it on the way back.
  expect(connectionOpen(nextView(left, { type: 'set-mode', mode: 'build' }))).toBe(false)
})

test('Build-only events in Simulator return the same state', () => {
  expect(nextView(sim, { type: 'open-connection' })).toBe(sim)
  expect(nextView(sim, { type: 'close-connection' })).toBe(sim)
  expect(nextView(sim, { type: 'set-tab', tab: 'chat' })).toBe(sim)
})

test('repeated events return the same state', () => {
  expect(nextView(build, { type: 'set-mode', mode: 'build' })).toBe(build)
  expect(nextView(build, { type: 'set-tab', tab: 'chat' })).toBe(build)
  expect(nextView(build, { type: 'close-connection' })).toBe(build)
  const open = nextView(build, { type: 'open-connection' })
  expect(nextView(open, { type: 'open-connection' })).toBe(open)
  expect(nextView(sim, { type: 'set-mode', mode: 'simulator' })).toBe(sim)
})

test('the tab and the panel change independently inside Build', () => {
  const open = nextView(build, { type: 'open-connection' })
  expect(nextView(open, { type: 'set-tab', tab: 'preview' })).toEqual({
    mode: 'build',
    tab: 'preview',
    connection: true
  })
})

test('which side shows is derived from the view', () => {
  expect(chatShowing(build)).toBe(true)
  expect(previewShowing(build)).toBe(false)
  const preview = nextView(build, { type: 'set-tab', tab: 'preview' })
  expect(chatShowing(preview)).toBe(false)
  expect(previewShowing(preview)).toBe(true)
  expect(chatShowing(sim)).toBe(false)
  expect(previewShowing(sim)).toBe(true)
})
