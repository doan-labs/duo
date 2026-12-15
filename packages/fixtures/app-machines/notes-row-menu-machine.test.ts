import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextRow, type RowPhase } from '../../apps/notes/row-menu-machine.ts'

type Phase = RowPhase<'naming'>
const none: Phase = { kind: 'none' }
const menu: Phase = { kind: 'menu' }
const naming: Phase = { kind: 'naming' }

test('the menu opens from none and closes back to none', () => {
  assert.deepEqual(nextRow(none, 'open-menu'), menu)
  assert.deepEqual(nextRow(menu, 'close-menu'), none)
  assert.deepEqual(nextRow(menu, 'close'), none)
  assert.deepEqual(nextRow(none, 'close-menu'), none)
})

test('choosing an action swaps the menu for the sheet, and the trailing menu close keeps it', () => {
  const chosen = nextRow(menu, { choose: 'naming' })
  assert.deepEqual(chosen, naming)
  // Menu runs onSelect, then onClose: the close lands on a row already naming.
  assert.deepEqual(nextRow(chosen, 'close-menu'), naming)
})

test('menu and sheet never coexist', () => {
  // A second open while the sheet is up is ignored rather than stacking a menu on it.
  assert.deepEqual(nextRow(naming, 'open-menu'), naming)
  // Opening the menu again while it is up changes nothing.
  assert.deepEqual(nextRow(menu, 'open-menu'), menu)
})

test('a sheet cannot open without the menu', () => {
  assert.deepEqual(nextRow(none, { choose: 'naming' }), none)
  assert.deepEqual(nextRow(naming, { choose: 'naming' }), naming)
})

test('cancel or finish returns the sheet to none', () => {
  assert.deepEqual(nextRow(naming, 'close'), none)
  assert.deepEqual(nextRow(none, 'close'), none)
})
