import assert from 'node:assert/strict'
import { test } from 'node:test'
import { free, nextHoming } from './homing-machine.ts'

test('Reset eases the camera home and a drag ends it', () => {
  const homing = nextHoming(free, 'reset')
  assert.deepEqual(homing, { kind: 'homing' })
  assert.deepEqual(nextHoming(homing, 'drag'), { kind: 'free' })
})

test('a page turning the phone eases home too, and arriving ends it', () => {
  const homing = nextHoming(free, 'turn')
  assert.deepEqual(homing, { kind: 'homing' })
  assert.deepEqual(nextHoming(homing, 'arrived'), { kind: 'free' })
})

test('events that do not apply leave the state as it was', () => {
  assert.equal(nextHoming(free, 'drag'), free)
  assert.equal(nextHoming(free, 'arrived'), free)
  const homing = nextHoming(free, 'reset')
  assert.equal(nextHoming(homing, 'reset'), homing)
  assert.equal(nextHoming(homing, 'turn'), homing)
})
