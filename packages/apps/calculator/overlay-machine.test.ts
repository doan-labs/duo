import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NO_OVERLAY, nextOverlay, type Overlay, type OverlayKind } from './overlay-machine.ts'

const KINDS: OverlayKind[] = ['menu', 'history', 'graph', 'ink']

test('toggle opens an overlay and a second toggle closes it', () => {
  for (const overlay of KINDS) {
    const open = nextOverlay(NO_OVERLAY, { type: 'toggle', overlay })
    assert.deepEqual(open, { kind: overlay })
    assert.deepEqual(nextOverlay(open, { type: 'toggle', overlay }), NO_OVERLAY)
  }
})

test('overlays never stack: opening one replaces whichever was up', () => {
  for (const from of KINDS) {
    for (const overlay of KINDS) {
      const s = nextOverlay({ kind: from }, { type: 'toggle', overlay })
      assert.deepEqual(s, from === overlay ? NO_OVERLAY : { kind: overlay })
    }
  }
  assert.deepEqual(nextOverlay({ kind: 'history' }, { type: 'toggle', overlay: 'menu' }), { kind: 'menu' })
  assert.deepEqual(nextOverlay({ kind: 'history' }, { type: 'open', overlay: 'graph' }), { kind: 'graph' })
})

test('open is idempotent', () => {
  const s: Overlay = { kind: 'graph' }
  assert.equal(nextOverlay(s, { type: 'open', overlay: 'graph' }), s)
  assert.deepEqual(nextOverlay(NO_OVERLAY, { type: 'open', overlay: 'graph' }), { kind: 'graph' })
})

test('close only closes the overlay that asked', () => {
  assert.deepEqual(nextOverlay({ kind: 'history' }, { type: 'close', overlay: 'history' }), NO_OVERLAY)
  // The menu closes after a pick; a history that replaced it meanwhile stays.
  const s: Overlay = { kind: 'history' }
  assert.equal(nextOverlay(s, { type: 'close', overlay: 'menu' }), s)
  assert.equal(nextOverlay(NO_OVERLAY, { type: 'close', overlay: 'ink' }), NO_OVERLAY)
})

test('leaving Math Notes drops the notes-only overlays', () => {
  assert.deepEqual(nextOverlay({ kind: 'ink' }, { type: 'mode', notes: false }), NO_OVERLAY)
  assert.deepEqual(nextOverlay({ kind: 'graph' }, { type: 'mode', notes: false }), NO_OVERLAY)
  const menu: Overlay = { kind: 'menu' }
  assert.equal(nextOverlay(menu, { type: 'mode', notes: false }), menu)
  const history: Overlay = { kind: 'history' }
  assert.equal(nextOverlay(history, { type: 'mode', notes: false }), history)
})

test('entering Math Notes drops History, which has no button there', () => {
  assert.deepEqual(nextOverlay({ kind: 'history' }, { type: 'mode', notes: true }), NO_OVERLAY)
  const ink: Overlay = { kind: 'ink' }
  assert.equal(nextOverlay(ink, { type: 'mode', notes: true }), ink)
  const graph: Overlay = { kind: 'graph' }
  assert.equal(nextOverlay(graph, { type: 'mode', notes: true }), graph)
})
