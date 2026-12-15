import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Embed, type EmbedEvent, embedStart, nextEmbed, type Pose } from './embed-machine.ts'

const ORIGIN = 'http://localhost:3001'
const message = (data: Pose, origin = ORIGIN): EmbedEvent => ({ type: 'message', data, origin })

test('a pose before the model loads waits, and is handed over on ready', () => {
  const waiting = nextEmbed(embedStart, message({ deg: 90, yaw: 0.5 }))
  assert.deepEqual(waiting, { phase: 'loading', queued: { deg: 90, yaw: 0.5 }, paused: false, spots: null })
  const ready = nextEmbed(waiting, { type: 'ready' })
  assert.deepEqual(ready, { phase: 'ready', paused: false, spots: null })
})

test('early poses merge key by key, the later one winning', () => {
  let s: Embed = embedStart
  s = nextEmbed(s, message({ deg: 180, yaw: 1, app: 'Notes' }))
  s = nextEmbed(s, message({ deg: 0 }))
  s = nextEmbed(s, message({ cue: { switcher: true }, arg: 'x' }))
  assert.deepEqual(s.phase === 'loading' && s.queued, {
    deg: 0,
    yaw: 1,
    app: 'Notes',
    cue: { switcher: true },
    arg: 'x'
  })
})

test('only what needs the scene is queued, the rest applies at once', () => {
  const s = nextEmbed(embedStart, message({ bg: 'transparent', hello: true, hear: ['volume'], paused: true, deg: 40 }))
  assert.deepEqual(s, { phase: 'loading', queued: { deg: 40 }, paused: true, spots: null })
})

test('once ready a message changes no queue and a stale ready changes nothing', () => {
  const ready = nextEmbed(embedStart, { type: 'ready' })
  assert.deepEqual(nextEmbed(ready, message({ deg: 10 })), { phase: 'ready', paused: false, spots: null })
  assert.equal(nextEmbed(ready, { type: 'ready' }), ready)
})

test('paused stops the render and unpause resumes it, before or after ready', () => {
  const early = nextEmbed(embedStart, message({ paused: true }))
  assert.equal(early.paused, true)
  const ready = nextEmbed(early, { type: 'ready' })
  assert.equal(ready.paused, true)
  const resumed = nextEmbed(ready, message({ paused: false }))
  assert.equal(resumed.paused, false)
  assert.equal(nextEmbed(resumed, message({ paused: true })).paused, true)
  // A message that does not mention it leaves it alone, and a non-boolean is ignored.
  assert.equal(nextEmbed(ready, message({ deg: 1 })).paused, true)
  assert.equal(nextEmbed(ready, message({ paused: 'no' as unknown as boolean })).paused, true)
})

test('a spots subscription is the page that asked, and is owed the positions again on each ask', () => {
  const early = nextEmbed(embedStart, message({ spots: true }, 'http://localhost:3001'))
  assert.deepEqual(early.spots, { to: 'http://localhost:3001', sent: '' })
  const ready = nextEmbed(early, { type: 'ready' })
  assert.deepEqual(ready.spots, { to: 'http://localhost:3001', sent: '' })
  const told = nextEmbed(ready, { type: 'spots-sent', json: '[1]' })
  assert.deepEqual(told.spots, { to: 'http://localhost:3001', sent: '[1]' })
  // The same positions again are not a transition.
  assert.equal(nextEmbed(told, { type: 'spots-sent', json: '[1]' }), told)
  assert.deepEqual(nextEmbed(told, message({ spots: true })).spots, { to: ORIGIN, sent: '' })
  assert.equal(nextEmbed(told, message({ spots: false })).spots, null)
  assert.equal(nextEmbed(told, message({ deg: 5 })).spots, told.spots)
})

test('spots-sent with no subscription, or before ready, is ignored', () => {
  const ready = nextEmbed(embedStart, { type: 'ready' })
  assert.equal(nextEmbed(ready, { type: 'spots-sent', json: '[]' }), ready)
  const early = nextEmbed(embedStart, message({ spots: true }))
  assert.equal(nextEmbed(early, { type: 'spots-sent', json: '[]' }), early)
})
