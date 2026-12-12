import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Engine, type EngineEvent, next, owns, START } from './engine-machine.ts'

const run = (events: EngineEvent[], from: Engine = START) => events.reduce(next, from)
const live = () => run([{ type: 'rec-start', held: false }, { type: 'rec-started' }])
const loading = (id: string) => run([{ type: 'play', id }])

test('a take walks idle, starting, live, stopping, idle', () => {
  const starting = next(START, { type: 'rec-start', held: false })
  assert.equal(starting.take.kind, 'starting')
  const recording = next(starting, { type: 'rec-started' })
  assert.equal(recording.take.kind, 'live')
  const stopping = next(recording, { type: 'rec-stop' })
  assert.equal(stopping.take.kind, 'stopping')
  assert.equal(next(stopping, { type: 'rec-done' }).take.kind, 'idle')
})

test('a start that fails goes back to idle, and a late started is ignored while stopping', () => {
  const starting = next(START, { type: 'rec-start', held: false })
  assert.equal(next(starting, { type: 'rec-failed' }).take.kind, 'idle')
  // Stopped while the mic was opening: the started that lands mid-stop adds nothing.
  const stopped = next(starting, { type: 'rec-stop' })
  assert.equal(next(stopped, { type: 'rec-started' }), stopped)
  assert.equal(next(stopped, { type: 'rec-failed' }), stopped)
})

test('a start that resolves after the stop finished is an open mic, so it goes live', () => {
  const after = run([{ type: 'rec-start', held: false }, { type: 'rec-stop' }, { type: 'rec-done' }])
  assert.equal(after.take.kind, 'idle')
  assert.equal(next(after, { type: 'rec-started' }).take.kind, 'live')
  // A second start's late answer finds the first take live and leaves it be.
  const rec = live()
  assert.equal(next(rec, { type: 'rec-started' }), rec)
})

test('a second start is refused while a take exists or the shared cell shows one', () => {
  const rec = live()
  assert.equal(next(rec, { type: 'rec-start', held: false }), rec)
  assert.equal(next(START, { type: 'rec-start', held: true }), START)
  const stopping = next(rec, { type: 'rec-stop' })
  assert.equal(next(stopping, { type: 'rec-start', held: false }), stopping)
})

test('a second stop is a no-op', () => {
  const stopping = next(live(), { type: 'rec-stop' })
  assert.equal(next(stopping, { type: 'rec-stop' }), stopping)
  // rec-done releases it exactly once.
  const idle = next(stopping, { type: 'rec-done' })
  assert.equal(next(idle, { type: 'rec-done' }), idle)
})

test('a stop from idle still goes through: the owner may have moved mid-take', () => {
  assert.equal(next(START, { type: 'rec-stop' }).take.kind, 'stopping')
})

test('discard during stopping is refused, so it cannot clear the save in flight', () => {
  const stopping = next(live(), { type: 'rec-stop' })
  assert.equal(next(stopping, { type: 'rec-discard', held: true }), stopping)
  // Stop while discarding is a no-op too.
  const discarding = next(live(), { type: 'rec-discard', held: true })
  assert.equal(discarding.take.kind, 'stopping')
  assert.equal(next(discarding, { type: 'rec-stop' }), discarding)
  assert.equal(next(discarding, { type: 'rec-discard', held: true }), discarding)
})

test('discard needs a take: live, starting, or one the shared cell shows', () => {
  assert.equal(next(START, { type: 'rec-discard', held: false }), START)
  assert.equal(next(START, { type: 'rec-discard', held: true }).take.kind, 'stopping')
  const starting = next(START, { type: 'rec-start', held: false })
  assert.equal(next(starting, { type: 'rec-discard', held: true }).take.kind, 'stopping')
  assert.equal(next(live(), { type: 'rec-discard', held: false }).take.kind, 'stopping')
})

test('the mic reporting denied ends a live take but not a save in flight', () => {
  assert.equal(next(live(), { type: 'rec-lost' }).take.kind, 'idle')
  const stopping = next(live(), { type: 'rec-stop' })
  assert.equal(next(stopping, { type: 'rec-lost' }), stopping)
})

test('play loads, then the element holds the memo', () => {
  const a = loading('a')
  assert.deepEqual(a.player, { kind: 'loading', token: 1, id: 'a' })
  const ready = next(a, { type: 'play-loaded', token: 1 })
  assert.deepEqual(ready.player, { kind: 'loaded', token: 1, id: 'a' })
  // Pressing play on the loaded memo resumes it under a fresh token.
  assert.deepEqual(next(ready, { type: 'play', id: 'a' }).player, { kind: 'loaded', token: 2, id: 'a' })
  // Another memo loads, and the element keeps the old one until it lands.
  assert.deepEqual(next(ready, { type: 'play', id: 'b' }).player, { kind: 'loading', token: 2, id: 'b' })
})

test('stop then play quickly ends playing the new memo', () => {
  const s = run([{ type: 'play', id: 'a' }, { type: 'play-stop' }, { type: 'play', id: 'a' }])
  assert.deepEqual(s.player, { kind: 'loading', token: 2, id: 'a' })
  // The first play's load lands late and is dropped; the second's lands.
  assert.equal(next(s, { type: 'play-loaded', token: 1 }), s)
  assert.deepEqual(next(s, { type: 'play-loaded', token: 2 }).player, { kind: 'loaded', token: 2, id: 'a' })
})

test('a late play resolution after stop does not write audio.src', () => {
  const stopped = run([
    { type: 'play', id: 'a' },
    { type: 'play-stop', id: 'a' }
  ])
  assert.equal(stopped.player.kind, 'idle')
  // engine.ts assigns the src only when play-loaded is accepted.
  assert.equal(next(stopped, { type: 'play-loaded', token: 1 }), stopped)
  assert.equal(owns(stopped.player, 1), false)
})

test('a stop while the play is resuming wins over the resume', () => {
  const ready = next(loading('a'), { type: 'play-loaded', token: 1 })
  const resuming = next(ready, { type: 'play', id: 'a' })
  assert.equal(owns(resuming.player, 2), true)
  const stopped = next(resuming, { type: 'play-stop' })
  assert.equal(owns(stopped.player, 2), false)
})

test('a newer play supersedes an older load of another memo', () => {
  const s = run([
    { type: 'play', id: 'a' },
    { type: 'play', id: 'b' }
  ])
  assert.equal(owns(s.player, 1), false)
  assert.equal(next(s, { type: 'play-loaded', token: 1 }), s)
  assert.equal(next(s, { type: 'play-failed', token: 1 }), s)
})

test('a stop for another memo leaves the load alone', () => {
  const a = loading('a')
  assert.equal(next(a, { type: 'play-stop', id: 'other' }), a)
  assert.equal(next(a, { type: 'play-stop', id: 'a' }).player.kind, 'idle')
})

test('a failed load returns to idle so scrubs are not blocked', () => {
  const a = loading('a')
  assert.equal(next(a, { type: 'play-mark', id: 'b' }), a)
  const failed = next(a, { type: 'play-failed', token: 1 })
  assert.deepEqual(failed.player, { kind: 'idle', token: 1 })
  assert.deepEqual(next(failed, { type: 'play-mark', id: 'b' }).player, { kind: 'marked', token: 1, id: 'b' })
})

test('a scrub marks a memo without loading it, and play then loads it', () => {
  const marked = next(START, { type: 'play-mark', id: 'a' })
  assert.deepEqual(marked.player, { kind: 'marked', token: 0, id: 'a' })
  // Scrubbing the same memo again is a seek, not a transition.
  assert.equal(next(marked, { type: 'play-mark', id: 'a' }), marked)
  assert.deepEqual(next(marked, { type: 'play', id: 'a' }).player, { kind: 'loading', token: 1, id: 'a' })
  assert.equal(next(marked, { type: 'play-stop', id: 'a' }).player.kind, 'idle')
})

test('scrubbing another memo drops the loaded one and retires its pending resume', () => {
  const ready = next(loading('a'), { type: 'play-loaded', token: 1 })
  const resuming = next(ready, { type: 'play', id: 'a' })
  const marked = next(resuming, { type: 'play-mark', id: 'b' })
  assert.equal(marked.player.kind, 'marked')
  assert.equal(owns(marked.player, 2), false)
})

test('the take and the player are independent halves', () => {
  const both = run(
    [
      { type: 'play', id: 'a' },
      { type: 'play-loaded', token: 1 }
    ],
    live()
  )
  assert.equal(both.take.kind, 'live')
  assert.equal(both.player.kind, 'loaded')
  // Stopping playback leaves the take alone, and stopping the take leaves playback alone.
  assert.equal(next(both, { type: 'play-stop' }).take.kind, 'live')
  assert.equal(next(both, { type: 'rec-stop' }).player.kind, 'loaded')
  // Playing while a save is in flight is allowed: a fresh memo is playable the moment it lands.
  const saving = next(live(), { type: 'rec-stop' })
  assert.equal(next(saving, { type: 'play', id: 'new' }).player.kind, 'loading')
  assert.equal(next(saving, { type: 'play', id: 'new' }).take.kind, 'stopping')
})

test('events that do not apply return the same state object', () => {
  assert.equal(next(START, { type: 'rec-done' }), START)
  assert.equal(next(START, { type: 'play-loaded', token: 0 }), START)
  assert.equal(next(START, { type: 'play-stop' }), START)
})
