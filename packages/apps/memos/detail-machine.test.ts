import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type DetailEvent, type DetailSheet, nextDetailSheet } from './detail-machine.ts'

const none: DetailSheet = { kind: 'none' }
const menu: DetailSheet = { kind: 'menu' }
const rename: DetailSheet = { kind: 'rename' }
const move: DetailSheet = { kind: 'move' }

test('the menu opens from the bare page and closes on its own close', () => {
  assert.deepEqual(nextDetailSheet(none, 'open-menu'), menu)
  assert.deepEqual(nextDetailSheet(menu, 'close-menu'), none)
})

test('picking Rename or Move replaces the menu', () => {
  assert.deepEqual(nextDetailSheet(menu, 'rename'), rename)
  assert.deepEqual(nextDetailSheet(menu, 'move'), move)
})

test("the menu's trailing close after a pick leaves the chosen sheet up", () => {
  assert.deepEqual(nextDetailSheet(nextDetailSheet(menu, 'move'), 'close-menu'), move)
  assert.deepEqual(nextDetailSheet(nextDetailSheet(menu, 'rename'), 'close-menu'), rename)
})

test('a sheet closes on cancel or save', () => {
  assert.deepEqual(nextDetailSheet(rename, 'close'), none)
  assert.deepEqual(nextDetailSheet(move, 'close'), none)
})

test('overlays never stack: illegal events return the same state', () => {
  for (const s of [rename, move]) {
    assert.equal(nextDetailSheet(s, 'open-menu'), s)
    assert.equal(nextDetailSheet(s, 'rename'), s)
    assert.equal(nextDetailSheet(s, 'move'), s)
  }
  assert.equal(nextDetailSheet(menu, 'open-menu'), menu)
  assert.equal(nextDetailSheet(menu, 'close'), menu)
  for (const e of ['rename', 'move', 'close', 'close-menu'] as DetailEvent[]) {
    assert.equal(nextDetailSheet(none, e), none)
  }
})
