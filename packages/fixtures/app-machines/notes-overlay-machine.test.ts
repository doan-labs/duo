import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Find, NO_OVERLAY, nextOverlay, type Overlay, type Surface } from '../../apps/notes/overlay-machine.ts'

const on = (kind: Surface['kind'], find: Find = { kind: 'closed' }): Overlay => ({ surface: { kind } as Surface, find })
const searching: Find = { kind: 'open', q: 'cat', n: 3, at: 1 }
const finding = on('none', searching)

test('a menu button opens its menu and closes it when it is the one up', () => {
  assert.deepEqual(nextOverlay(NO_OVERLAY, { type: 'toggle', kind: 'aa' }), on('aa'))
  assert.deepEqual(nextOverlay(on('aa'), { type: 'toggle', kind: 'aa' }), NO_OVERLAY)
  assert.deepEqual(nextOverlay(NO_OVERLAY, { type: 'toggle', kind: 'dots' }), on('dots'))
})

test('menus and sheets are exclusive: Aa then More leaves only More', () => {
  assert.deepEqual(nextOverlay(on('aa'), { type: 'toggle', kind: 'dots' }), on('dots'))
  assert.deepEqual(nextOverlay(on('dots'), { type: 'toggle', kind: 'aa' }), on('aa'))
  assert.deepEqual(nextOverlay(on('dots'), { type: 'open', kind: 'moving' }), on('moving'))
  assert.deepEqual(nextOverlay(on('moving'), { type: 'open', kind: 'photos' }), on('photos'))
})

test('Find survives a menu or sheet opening and closing over it', () => {
  for (const event of [
    { type: 'open', kind: 'photos' },
    { type: 'open', kind: 'moving' },
    { type: 'toggle', kind: 'aa' },
    { type: 'toggle', kind: 'dots' }
  ] as const) {
    const over = nextOverlay(finding, event)
    assert.equal(over.find, searching, event.kind)
    assert.notEqual(over.surface.kind, 'none')
    const back = nextOverlay(over, { type: 'close', kind: event.kind })
    assert.deepEqual(back, finding, event.kind)
  }
})

test('opening Find leaves the menu to close itself, and keeps a query already typed', () => {
  assert.deepEqual(
    nextOverlay(on('dots'), { type: 'open', kind: 'find' }),
    on('dots', { kind: 'open', q: '', n: 0, at: 0 })
  )
  assert.equal(nextOverlay(finding, { type: 'open', kind: 'find' }), finding)
})

test('a stale close cannot drop a newer surface', () => {
  // The More menu closes right after its Move row opened the Move sheet.
  const sheet = nextOverlay(on('dots'), { type: 'open', kind: 'moving' })
  assert.equal(nextOverlay(sheet, { type: 'close', kind: 'dots' }), sheet)
  assert.deepEqual(nextOverlay(on('dots'), { type: 'close', kind: 'dots' }), NO_OVERLAY)
  assert.deepEqual(nextOverlay(finding, { type: 'close', kind: 'find' }), NO_OVERLAY)
  assert.deepEqual(nextOverlay(on('photos', searching), { type: 'close', kind: 'find' }), on('photos'))
  assert.equal(nextOverlay(NO_OVERLAY, { type: 'close', kind: 'moving' }), NO_OVERLAY)
  assert.equal(nextOverlay(NO_OVERLAY, { type: 'close', kind: 'find' }), NO_OVERLAY)
})

test('find: a query resets nothing until the editor reports its count', () => {
  const typed = nextOverlay(on('none', { kind: 'open', q: '', n: 0, at: 0 }), { type: 'query', q: 'cat' })
  assert.deepEqual(typed.find, { kind: 'open', q: 'cat', n: 0, at: 0 })
  const counted = nextOverlay(typed, { type: 'found', n: 4 })
  assert.deepEqual(counted.find, { kind: 'open', q: 'cat', n: 4, at: 0 })
  assert.deepEqual(nextOverlay(counted, { type: 'jump', at: 3 }).find, { kind: 'open', q: 'cat', n: 4, at: 3 })
  // A recount (the document changed) goes back to the first match.
  const recount = nextOverlay(on('none', { kind: 'open', q: 'cat', n: 4, at: 3 }), { type: 'found', n: 5 })
  assert.deepEqual(recount.find, { kind: 'open', q: 'cat', n: 5, at: 0 })
})

test('find events with the bar closed, or out of range, change nothing', () => {
  for (const kind of ['none', 'aa', 'dots', 'moving', 'photos'] as const) {
    const s = on(kind)
    assert.equal(nextOverlay(s, { type: 'query', q: 'x' }), s)
    assert.equal(nextOverlay(s, { type: 'found', n: 2 }), s)
    assert.equal(nextOverlay(s, { type: 'jump', at: 0 }), s)
  }
  assert.equal(nextOverlay(finding, { type: 'jump', at: 3 }), finding)
  assert.equal(nextOverlay(finding, { type: 'jump', at: -1 }), finding)
  assert.equal(nextOverlay(finding, { type: 'query', q: 'cat' }), finding)
})
