import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MARKUP_OFF, type Markup, nextMarkup } from '../../apps/notes/markup-machine.ts'

const draw: Markup = { kind: 'draw' }
const erase: Markup = { kind: 'erase' }

test('the pencil button turns markup on to the pen and off again', () => {
  assert.deepEqual(nextMarkup(MARKUP_OFF, 'toggle'), draw)
  assert.deepEqual(nextMarkup(draw, 'toggle'), { kind: 'off', last: 'draw' })
  assert.deepEqual(nextMarkup(erase, 'toggle'), { kind: 'off', last: 'erase' })
})

test('reopening markup picks up the tool it was left with', () => {
  assert.deepEqual(nextMarkup(nextMarkup(erase, 'done'), 'toggle'), erase)
  assert.deepEqual(nextMarkup(nextMarkup(erase, 'toggle'), 'toggle'), erase)
  assert.deepEqual(nextMarkup(nextMarkup(draw, 'done'), 'toggle'), draw)
})

test('the eraser button swaps between pen and eraser', () => {
  assert.deepEqual(nextMarkup(draw, 'toggle-erase'), erase)
  assert.deepEqual(nextMarkup(erase, 'toggle-erase'), draw)
})

test('picking a pen colour or width leaves the eraser', () => {
  assert.deepEqual(nextMarkup(erase, 'pick-pen'), draw)
  assert.equal(nextMarkup(draw, 'pick-pen'), draw)
})

test('tool events while markup is off do nothing', () => {
  const off: Markup = { kind: 'off', last: 'erase' }
  assert.equal(nextMarkup(off, 'done'), off)
  assert.equal(nextMarkup(off, 'toggle-erase'), off)
  assert.equal(nextMarkup(off, 'pick-pen'), off)
})
