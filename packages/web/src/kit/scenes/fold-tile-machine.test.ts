import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type FoldTile, nextFoldTile } from './fold-tile-machine.ts'

const playing: FoldTile = { kind: 'playing' }
const hovering: FoldTile = { kind: 'hovering' }
const taken: FoldTile = { kind: 'taken' }

test('the pointer pauses the timer while inside and resumes it on leaving', () => {
  assert.deepEqual(nextFoldTile(playing, 'enter'), hovering)
  assert.deepEqual(nextFoldTile(hovering, 'leave'), playing)
})

test('a pick hands the tile to the visitor from any phase', () => {
  assert.deepEqual(nextFoldTile(playing, 'pick'), taken)
  assert.deepEqual(nextFoldTile(hovering, 'pick'), taken)
})

test('picked while hovering, then leaving, never resumes the timer', () => {
  // The press that picks a width, dragged out and released outside, ends here:
  // pointerleave arrives while taken and must not bring the autoplay back.
  const afterPick = nextFoldTile(nextFoldTile(playing, 'enter'), 'pick')
  assert.deepEqual(nextFoldTile(afterPick, 'leave'), taken)
  assert.deepEqual(nextFoldTile(taken, 'enter'), taken)
  assert.deepEqual(nextFoldTile(taken, 'pick'), taken)
})

test('events that do not apply leave the phase as it was', () => {
  assert.equal(nextFoldTile(playing, 'leave'), playing)
  assert.equal(nextFoldTile(hovering, 'enter'), hovering)
  assert.equal(nextFoldTile(taken, 'leave'), taken)
})
