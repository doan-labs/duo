import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyDevelopment,
  type Effect,
  type Entry,
  type Event,
  isBusy,
  next,
  type Stage
} from './builder-preview-machine.ts'

const ID = 'dev:builder:p'
const entry = (src: string) => ({ bundle: {}, src }) as unknown as Entry
const saved = { entries: [], widgets: [], takenAt: 1 } as never

const idle: Stage = { kind: 'idle', gen: 0 }
const step = (stage: Stage, ...events: Event[]) => events.reduce((s, e) => next(s, e).stage, stage)
const to = (stage: Stage, event: Event) => next(stage, event)

// What the driver does to the development map and the Blob URLs: revokes are recorded, the map is real.
function run(effects: Effect[], map: Map<string, Entry>) {
  const revoked: string[] = []
  for (const effect of effects) applyDevelopment(effect, map, (src) => revoked.push(src))
  return revoked
}

test('a build walks verify, install, serve, start, commit, ready', () => {
  let s = to(idle, { type: 'begin', id: ID }).stage
  assert.deepEqual(s, { kind: 'staging', gen: 1, id: ID, step: 'verify' })
  s = to(s, { type: 'verified', gen: 1 }).stage
  assert.equal(s.kind === 'staging' && s.step, 'install')
  s = to(s, { type: 'installed', gen: 1, src: 'blob:a', checkpoint: saved }).stage
  assert.equal(s.kind === 'waiting' && s.step, 'serve')
  s = to(s, { type: 'launched', gen: 1 }).stage
  assert.equal(s.kind === 'waiting' && s.step, 'start')
  s = to(s, { type: 'app-ready', gen: 1 }).stage
  assert.equal(s.kind === 'waiting' && s.step, 'commit')
  const done = to(s, { type: 'committed', gen: 1 })
  assert.deepEqual(done.stage, { kind: 'ready', gen: 1 })
  assert.deepEqual(done.effects, [])
})

test('committing frees the replaced build only once the new one is live', () => {
  const previous = entry('blob:old')
  const s = step(
    idle,
    { type: 'begin', id: ID },
    { type: 'verified', gen: 1, previous },
    { type: 'installed', gen: 1, src: 'blob:new', checkpoint: saved },
    { type: 'launched', gen: 1 },
    { type: 'app-ready', gen: 1 }
  )
  assert.deepEqual(to(s, { type: 'committed', gen: 1 }).effects, [{ type: 'revoke', src: 'blob:old' }])
})

test('only busy stages are busy; ready and failed accept a new build', () => {
  const staging = step(idle, { type: 'begin', id: ID })
  assert.equal(isBusy(idle), false)
  assert.equal(isBusy(staging), true)
  const unwinding = to(staging, { type: 'fail', gen: 1, message: 'x' }).stage
  assert.equal(isBusy(unwinding), true)
  const failed = to(unwinding, { type: 'unwound', gen: 1 }).stage
  assert.equal(isBusy(failed), false)
  assert.deepEqual(to(failed, { type: 'begin', id: ID }).stage, { kind: 'staging', gen: 2, id: ID, step: 'verify' })
})

test('events out of order or for another phase change nothing', () => {
  const staging = step(idle, { type: 'begin', id: ID })
  for (const event of [
    { type: 'installed', gen: 1, src: 'blob:a', checkpoint: saved },
    { type: 'launched', gen: 1 },
    { type: 'app-ready', gen: 1 },
    { type: 'committed', gen: 1 },
    { type: 'unwound', gen: 1 }
  ] as Event[]) {
    const result = to(staging, event)
    assert.equal(result.stage, staging, event.type)
    assert.deepEqual(result.effects, [])
  }
  for (const event of [
    { type: 'fail', gen: 1, message: 'x' },
    { type: 'verified', gen: 1 },
    { type: 'committed', gen: 1 }
  ] as Event[])
    assert.equal(to(idle, event).stage, idle, `idle ignores ${event.type}`)
  const ready = step(
    idle,
    { type: 'begin', id: ID },
    { type: 'verified', gen: 1 },
    { type: 'installed', gen: 1, src: 'blob:a', checkpoint: saved },
    { type: 'launched', gen: 1 },
    { type: 'app-ready', gen: 1 },
    { type: 'committed', gen: 1 }
  )
  assert.equal(to(ready, { type: 'fail', gen: 1, message: 'late' }).stage, ready)
})

test('a newer build while an older one waits drops the older result and revokes its URL', () => {
  const previous = entry('blob:live')
  const waiting = step(
    idle,
    { type: 'begin', id: ID },
    { type: 'verified', gen: 1, previous },
    { type: 'installed', gen: 1, src: 'blob:older', checkpoint: saved },
    { type: 'launched', gen: 1 }
  )
  const map = new Map<string, Entry>([[ID, entry('blob:older')]])
  const newer = to(waiting, { type: 'begin', id: ID })
  assert.deepEqual(newer.stage, { kind: 'staging', gen: 2, id: ID, step: 'verify' })
  // It does not close the app or roll back data: the newer build tears down and recovers the pending checkpoint itself.
  assert.deepEqual(newer.effects, [
    { type: 'abort' },
    { type: 'revoke', src: 'blob:older' },
    { type: 'restore-development', id: ID, previous, reopen: false }
  ])
  assert.deepEqual(run(newer.effects, map), ['blob:older'])
  assert.equal(map.get(ID), previous)
  // The older build's late results carry gen 1 and are dropped, however far along it was.
  for (const event of [
    { type: 'app-ready', gen: 1 },
    { type: 'committed', gen: 1 },
    { type: 'fail', gen: 1, message: 'cancelled' },
    { type: 'unwound', gen: 1 }
  ] as Event[]) {
    const result = to(newer.stage, event)
    assert.equal(result.stage, newer.stage, event.type)
    assert.deepEqual(result.effects, [])
  }
})

test('a newer build over an older one still installing has nothing to release', () => {
  const installing = step(idle, { type: 'begin', id: ID }, { type: 'verified', gen: 1 })
  assert.deepEqual(to(installing, { type: 'begin', id: ID }).effects, [])
  // The older install finishing later is refused, so it mints no URL the stage knows about.
  const newer = to(installing, { type: 'begin', id: ID }).stage
  assert.equal(to(newer, { type: 'installed', gen: 1, src: 'blob:late', checkpoint: saved }).stage, newer)
})

test('failure in the install transaction lands on failed(install) and leaves no development entry', () => {
  const map = new Map<string, Entry>()
  const installing = step(idle, { type: 'begin', id: ID }, { type: 'verified', gen: 1 })
  const failing = to(installing, { type: 'fail', gen: 1, message: 'E_STORAGE' })
  assert.deepEqual(failing.stage, { kind: 'unwinding', gen: 1, step: 'install', message: 'E_STORAGE' })
  assert.deepEqual(failing.effects, [
    { type: 'close', id: ID },
    { type: 'restore-development', id: ID, previous: undefined, reopen: true }
  ])
  assert.deepEqual(run(failing.effects, map), [])
  assert.equal(map.has(ID), false)
  assert.deepEqual(to(failing.stage, { type: 'unwound', gen: 1 }).stage, {
    kind: 'failed',
    gen: 1,
    step: 'install',
    message: 'E_STORAGE'
  })
})

test('failure in the install transaction puts the previous app back', () => {
  const previous = entry('blob:live')
  const map = new Map<string, Entry>([[ID, previous]])
  const failing = to(step(idle, { type: 'begin', id: ID }, { type: 'verified', gen: 1, previous }), {
    type: 'fail',
    gen: 1,
    message: 'E_STORAGE'
  })
  assert.deepEqual(run(failing.effects, map), [])
  assert.equal(map.get(ID), previous)
  assert.deepEqual(failing.effects.at(-1), { type: 'restore-development', id: ID, previous, reopen: true })
})

test('failure before the old app is torn down needs no cleanup', () => {
  const failing = to(step(idle, { type: 'begin', id: ID }), { type: 'fail', gen: 1, message: 'bad document' })
  assert.deepEqual(failing.effects, [])
  assert.equal(failing.stage.kind === 'unwinding' && failing.stage.step, 'verify')
})

test('failure while waiting undoes everything in order and names the step', () => {
  const steps = ['serve', 'start', 'commit'] as const
  const events: Event[][] = [
    [],
    [{ type: 'launched', gen: 1 }],
    [
      { type: 'launched', gen: 1 },
      { type: 'app-ready', gen: 1 }
    ]
  ]
  for (const [i, name] of steps.entries()) {
    const previous = i === 1 ? entry('blob:live') : undefined
    const map = new Map<string, Entry>(previous ? [[ID, previous]] : [])
    map.set(ID, entry('blob:new'))
    const waiting = step(
      idle,
      { type: 'begin', id: ID },
      { type: 'verified', gen: 1, previous },
      { type: 'installed', gen: 1, src: 'blob:new', checkpoint: saved },
      ...events[i]!
    )
    const failing = to(waiting, { type: 'fail', gen: 1, message: `broke at ${name}` })
    assert.deepEqual(failing.effects, [
      { type: 'abort' },
      { type: 'close', id: ID },
      { type: 'restore-data', id: ID, checkpoint: saved, previous },
      { type: 'revoke', src: 'blob:new' },
      { type: 'restore-development', id: ID, previous, reopen: true }
    ])
    assert.deepEqual(run(failing.effects, map), ['blob:new'])
    assert.equal(map.get(ID), previous, name)
    assert.deepEqual(to(failing.stage, { type: 'unwound', gen: 1 }).stage, {
      kind: 'failed',
      gen: 1,
      step: name,
      message: `broke at ${name}`
    })
  }
})

test('a second failure while unwinding is ignored', () => {
  const failing = to(step(idle, { type: 'begin', id: ID }, { type: 'verified', gen: 1 }), {
    type: 'fail',
    gen: 1,
    message: 'first'
  })
  const again = to(failing.stage, { type: 'fail', gen: 1, message: 'second' })
  assert.equal(again.stage, failing.stage)
  assert.deepEqual(again.effects, [])
})
