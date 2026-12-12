import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NO_OVERLAY, nextOverlay, type Overlay } from './overlay-machine.ts'

const finding: Overlay = { kind: 'find', q: 'cat', n: 3, at: 1 }

test('a menu button opens its menu and closes it when it is the one up', () => {
  assert.deepEqual(nextOverlay(NO_OVERLAY, { type: 'toggle', kind: 'aa' }), { kind: 'aa' })
  assert.deepEqual(nextOverlay({ kind: 'aa' }, { type: 'toggle', kind: 'aa' }), NO_OVERLAY)
  assert.deepEqual(nextOverlay(NO_OVERLAY, { type: 'toggle', kind: 'dots' }), { kind: 'dots' })
})

test('overlays are exclusive: Aa then More leaves only More', () => {
  assert.deepEqual(nextOverlay({ kind: 'aa' }, { type: 'toggle', kind: 'dots' }), { kind: 'dots' })
  assert.deepEqual(nextOverlay({ kind: 'dots' }, { type: 'toggle', kind: 'aa' }), { kind: 'aa' })
  assert.deepEqual(nextOverlay({ kind: 'dots' }, { type: 'open', kind: 'moving' }), { kind: 'moving' })
  assert.deepEqual(nextOverlay({ kind: 'moving' }, { type: 'open', kind: 'photos' }), { kind: 'photos' })
  assert.deepEqual(nextOverlay({ kind: 'aa' }, { type: 'open', kind: 'find' }), { kind: 'find', q: '', n: 0, at: 0 })
})

test('opening a sheet or menu ends Find and its query', () => {
  assert.deepEqual(nextOverlay(finding, { type: 'open', kind: 'photos' }), { kind: 'photos' })
  assert.deepEqual(nextOverlay(finding, { type: 'open', kind: 'moving' }), { kind: 'moving' })
  assert.deepEqual(nextOverlay(finding, { type: 'toggle', kind: 'aa' }), { kind: 'aa' })
  assert.deepEqual(nextOverlay(finding, { type: 'toggle', kind: 'dots' }), { kind: 'dots' })
})

test('opening Find while it is already open keeps the query', () => {
  assert.equal(nextOverlay(finding, { type: 'open', kind: 'find' }), finding)
})

test('a stale close cannot drop a newer overlay', () => {
  // The More menu closes right after its Find in Note row opened the find bar.
  const bar = nextOverlay({ kind: 'dots' }, { type: 'open', kind: 'find' })
  assert.equal(nextOverlay(bar, { type: 'close', kind: 'dots' }), bar)
  assert.deepEqual(nextOverlay({ kind: 'dots' }, { type: 'close', kind: 'dots' }), NO_OVERLAY)
  assert.deepEqual(nextOverlay(finding, { type: 'close', kind: 'find' }), NO_OVERLAY)
  assert.deepEqual(nextOverlay({ kind: 'photos' }, { type: 'close', kind: 'photos' }), NO_OVERLAY)
  assert.equal(nextOverlay(NO_OVERLAY, { type: 'close', kind: 'moving' }), NO_OVERLAY)
})

test('find: a query resets nothing until the editor reports its count', () => {
  const typed = nextOverlay({ kind: 'find', q: '', n: 0, at: 0 }, { type: 'query', q: 'cat' })
  assert.deepEqual(typed, { kind: 'find', q: 'cat', n: 0, at: 0 })
  const counted = nextOverlay(typed, { type: 'found', n: 4 })
  assert.deepEqual(counted, { kind: 'find', q: 'cat', n: 4, at: 0 })
  assert.deepEqual(nextOverlay(counted, { type: 'jump', at: 3 }), { kind: 'find', q: 'cat', n: 4, at: 3 })
  // A recount (the document changed) goes back to the first match.
  assert.deepEqual(nextOverlay({ kind: 'find', q: 'cat', n: 4, at: 3 }, { type: 'found', n: 5 }), {
    kind: 'find',
    q: 'cat',
    n: 5,
    at: 0
  })
})

test('find events outside find, or out of range, change nothing', () => {
  for (const s of [NO_OVERLAY, { kind: 'aa' }, { kind: 'dots' }, { kind: 'moving' }, { kind: 'photos' }] as Overlay[]) {
    assert.equal(nextOverlay(s, { type: 'query', q: 'x' }), s)
    assert.equal(nextOverlay(s, { type: 'found', n: 2 }), s)
    assert.equal(nextOverlay(s, { type: 'jump', at: 0 }), s)
  }
  assert.equal(nextOverlay(finding, { type: 'jump', at: 3 }), finding)
  assert.equal(nextOverlay(finding, { type: 'jump', at: -1 }), finding)
  assert.equal(nextOverlay(finding, { type: 'query', q: 'cat' }), finding)
})
