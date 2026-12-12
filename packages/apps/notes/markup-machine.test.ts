import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextMarkup } from './markup-machine.ts'

test('the pencil button turns markup on to the pen and off again', () => {
  assert.equal(nextMarkup('off', 'toggle'), 'draw')
  assert.equal(nextMarkup('draw', 'toggle'), 'off')
  assert.equal(nextMarkup('erase', 'toggle'), 'off')
})

test('Done leaves markup from any tool, and the eraser does not survive it', () => {
  assert.equal(nextMarkup('draw', 'done'), 'off')
  assert.equal(nextMarkup('erase', 'done'), 'off')
  assert.equal(nextMarkup(nextMarkup('erase', 'done'), 'toggle'), 'draw')
})

test('the eraser button swaps between pen and eraser', () => {
  assert.equal(nextMarkup('draw', 'toggle-erase'), 'erase')
  assert.equal(nextMarkup('erase', 'toggle-erase'), 'draw')
})

test('picking a pen colour or width leaves the eraser', () => {
  assert.equal(nextMarkup('erase', 'pick-pen'), 'draw')
  assert.equal(nextMarkup('draw', 'pick-pen'), 'draw')
})

test('tool events while markup is off do nothing', () => {
  assert.equal(nextMarkup('off', 'done'), 'off')
  assert.equal(nextMarkup('off', 'toggle-erase'), 'off')
  assert.equal(nextMarkup('off', 'pick-pen'), 'off')
})
