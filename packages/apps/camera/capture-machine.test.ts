import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Capture, type CaptureEvent, clockText, IDLE, next } from './capture-machine.ts'

const idle: Capture = IDLE
const countdown = (left: number): Capture => ({ kind: 'countdown', left, owner: 'a' })
const recording: Capture = { kind: 'recording', since: 1000, clock: '00:00', resume: null }
const burst: Capture = { kind: 'burst', owner: 'a' }
const pano: Capture = { kind: 'panorama', progress: 0.25, owner: 'a' }

const starts: CaptureEvent[] = [
  { type: 'start-countdown', secs: 3, owner: 'b' },
  { type: 'start-record', now: 5000, resume: 'PHOTO' },
  { type: 'start-burst', owner: 'b' },
  { type: 'start-pano', owner: 'b' }
]

test('each start leaves idle for its own phase', () => {
  assert.deepEqual(next(idle, starts[0]!), { kind: 'countdown', left: 3, owner: 'b' })
  assert.deepEqual(next(idle, starts[1]!), { kind: 'recording', since: 5000, clock: '00:00', resume: 'PHOTO' })
  assert.deepEqual(next(idle, starts[2]!), { kind: 'burst', owner: 'b' })
  assert.deepEqual(next(idle, starts[3]!), { kind: 'panorama', progress: 0, owner: 'b' })
})

test('only one capture at a time: every start is ignored while another phase runs', () => {
  for (const running of [countdown(3), recording, burst, pano]) {
    for (const e of starts) assert.equal(next(running, e), running)
  }
})

test('burst and panorama pressed straight after the shutter leave the countdown alone', () => {
  const counting = next(idle, { type: 'start-countdown', secs: 3, owner: 'a' })
  assert.equal(next(counting, { type: 'start-burst', owner: 'a' }), counting)
  assert.equal(next(counting, { type: 'start-pano', owner: 'a' }), counting)
  assert.equal(next(counting, { type: 'start-record', now: 1, resume: null }), counting)
  assert.deepEqual(counting, countdown(3))
})

test('a zero or negative timer starts nothing', () => {
  assert.equal(next(idle, { type: 'start-countdown', secs: 0, owner: 'a' }), idle)
})

test('the countdown ticks down and the last second lands on idle', () => {
  const two = next(countdown(3), { type: 'tick' })
  assert.deepEqual(two, countdown(2))
  assert.deepEqual(next(two, { type: 'tick' }), countdown(1))
  assert.deepEqual(next(countdown(1), { type: 'tick' }), idle)
})

test('a tick outside a countdown does nothing', () => {
  for (const s of [idle, recording, burst, pano]) assert.equal(next(s, { type: 'tick' }), s)
})

test('the shutter cancels a countdown', () => {
  assert.deepEqual(next(countdown(2), { type: 'end', kind: 'countdown' }), idle)
})

test('end only stops the phase it names', () => {
  assert.deepEqual(next(recording, { type: 'end', kind: 'recording' }), idle)
  assert.deepEqual(next(burst, { type: 'end', kind: 'burst' }), idle)
  assert.deepEqual(next(pano, { type: 'end', kind: 'panorama' }), idle)
  // A release from a gesture that lost to another phase must not end the winner.
  assert.equal(next(recording, { type: 'end', kind: 'burst' }), recording)
  const counting = countdown(2)
  assert.equal(next(counting, { type: 'end', kind: 'recording' }), counting)
  assert.equal(next(idle, { type: 'end', kind: 'recording' }), idle)
})

test('the record clock reads from the epoch and keeps it across a fold', () => {
  const at = (ms: number) => next(recording, { type: 'clock', now: 1000 + ms })
  assert.deepEqual(at(61_500), { ...recording, clock: '01:01' })
  // Same second again is the same state, so a 250ms poll does not re-render for nothing.
  const s = at(2000)
  assert.equal(next(s, { type: 'clock', now: 1000 + 2400 }), s)
  assert.equal(clockText(0), '00:00')
  assert.equal(clockText(-5), '00:00')
  assert.equal(clockText(3_599_000), '59:59')
})

test('a clock event outside a recording does nothing', () => {
  for (const s of [idle, countdown(2), burst, pano]) assert.equal(next(s, { type: 'clock', now: 9000 }), s)
})

test('a QuickTake remembers the mode it came from', () => {
  const quick = next(idle, { type: 'start-record', now: 0, resume: 'PHOTO' })
  assert.equal(quick.kind === 'recording' && quick.resume, 'PHOTO')
  // The clock tick keeps it.
  const ticked = next(quick, { type: 'clock', now: 5000 })
  assert.equal(ticked.kind === 'recording' && ticked.resume, 'PHOTO')
})

test('pano progress only lands on a pano', () => {
  assert.deepEqual(next(pano, { type: 'pano-progress', progress: 0.5 }), { ...pano, progress: 0.5 })
  for (const s of [idle, countdown(2), recording, burst]) {
    assert.equal(next(s, { type: 'pano-progress', progress: 0.5 }), s)
  }
})

test('reset drops any phase, and idle stays the same value', () => {
  for (const s of [countdown(2), recording, burst, pano]) assert.deepEqual(next(s, { type: 'reset' }), idle)
  assert.equal(next(idle, { type: 'reset' }), idle)
})
