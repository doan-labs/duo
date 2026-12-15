import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Entry, entryView, inFlight, nextEntry, persisted } from '../../apps/weather/forecast-machine.ts'

type F = { t: number }
const run = (events: Parameters<typeof nextEntry<F>>[1][], from?: Entry<F>) =>
  events.reduce<Entry<F> | undefined>((s, e) => nextEntry(s, e), from)

test('a place with no entry is waiting on its first answer', () => {
  assert.deepEqual(entryView<F>(undefined), { loading: true })
})

test('start keeps the last good data while loading, and drops a stale error', () => {
  const failed: Entry<F> = { data: { t: 1 }, fetched: 5, status: { kind: 'failed', message: 'offline' } }
  const s = nextEntry(failed, { type: 'start', request: 1, epoch: 1 })
  assert.deepEqual(s, { data: { t: 1 }, fetched: 5, status: { kind: 'loading', request: 1, epoch: 1 } })
  assert.deepEqual(entryView(s), { data: { t: 1 }, fetched: 5, loading: true, error: undefined })
})

test('done settles the matching request', () => {
  const s = run([
    { type: 'start', request: 1, epoch: 1 },
    { type: 'done', request: 1, data: { t: 2 }, at: 9 }
  ])
  assert.deepEqual(s, { data: { t: 2 }, fetched: 9, status: { kind: 'idle' } })
  assert.equal(entryView(s).loading, false)
})

test('two refreshes for one place, the first resolving last: the second wins', () => {
  const s = run([
    { type: 'start', request: 1, epoch: 1 },
    { type: 'start', request: 2, epoch: 2 },
    { type: 'done', request: 2, data: { t: 20 }, at: 200 },
    { type: 'done', request: 1, data: { t: 10 }, at: 100 }
  ])
  assert.deepEqual(s, { data: { t: 20 }, fetched: 200, status: { kind: 'idle' } })
})

test('an older request cannot clear the loading of a newer one, nor fail it', () => {
  const second = run([
    { type: 'start', request: 1, epoch: 1 },
    { type: 'start', request: 2, epoch: 2 }
  ])
  assert.equal(nextEntry(second, { type: 'done', request: 1, data: { t: 10 }, at: 1 }), second)
  assert.equal(nextEntry(second, { type: 'fail', request: 1, message: 'late' }), second)
  assert.equal(nextEntry(second, { type: 'cancel', request: 1 }), second)
  assert.equal(entryView(second).loading, true)
})

test('failure keeps the data and shows the error, then success clears the error', () => {
  const failed = run([
    { type: 'start', request: 1, epoch: 1 },
    { type: 'done', request: 1, data: { t: 1 }, at: 1 },
    { type: 'start', request: 2, epoch: 1 },
    { type: 'fail', request: 2, message: 'offline' }
  ])
  assert.deepEqual(entryView(failed), { data: { t: 1 }, fetched: 1, loading: false, error: 'offline' })
  const retry = nextEntry(failed, { type: 'start', request: 3, epoch: 1 })
  assert.deepEqual(entryView(retry), { data: { t: 1 }, fetched: 1, loading: true, error: undefined })
  const ok = nextEntry(retry, { type: 'done', request: 3, data: { t: 3 }, at: 3 })
  assert.deepEqual(entryView(ok), { data: { t: 3 }, fetched: 3, loading: false, error: undefined })
})

test('results with no request running change nothing', () => {
  const idle: Entry<F> = { data: { t: 1 }, fetched: 1, status: { kind: 'idle' } }
  assert.equal(nextEntry(idle, { type: 'done', request: 7, data: { t: 2 }, at: 2 }), idle)
  assert.equal(nextEntry(idle, { type: 'fail', request: 7, message: 'x' }), idle)
  assert.equal(nextEntry(idle, { type: 'cancel', request: 7 }), idle)
})

test('a result for a place storage dropped mid-request makes no entry', () => {
  assert.equal(nextEntry<F>(undefined, { type: 'done', request: 7, data: { t: 2 }, at: 2 }), undefined)
  assert.equal(nextEntry<F>(undefined, { type: 'fail', request: 7, message: 'x' }), undefined)
  assert.equal(nextEntry<F>(undefined, { type: 'cancel', request: 7 }), undefined)
})

test('cancel returns to idle without an error', () => {
  const s = run([
    { type: 'start', request: 1, epoch: 1 },
    { type: 'cancel', request: 1 }
  ])
  assert.deepEqual(entryView(s), { data: undefined, fetched: undefined, loading: false, error: undefined })
})

test('warn marks a settled place but leaves a running request alone', () => {
  const idle: Entry<F> = { data: { t: 1 }, status: { kind: 'idle' } }
  assert.deepEqual(nextEntry(idle, { type: 'warn', message: 'not saved' }).status, {
    kind: 'failed',
    message: 'not saved'
  })
  const running = nextEntry(idle, { type: 'start', request: 1, epoch: 1 })
  assert.equal(nextEntry(running, { type: 'warn', message: 'not saved' }), running)
})

test('restore from storage keeps a running request and otherwise follows the stored error', () => {
  const running = nextEntry(undefined, { type: 'start', request: 4, epoch: 1 })
  const kept = nextEntry(running, { type: 'restore', data: { t: 5 }, fetched: 5 })
  assert.deepEqual(kept, { data: { t: 5 }, fetched: 5, status: { kind: 'loading', request: 4, epoch: 1 } })
  assert.deepEqual(nextEntry(undefined, { type: 'restore', data: { t: 1 }, error: 'offline' }).status, {
    kind: 'failed',
    message: 'offline'
  })
  assert.deepEqual(nextEntry(undefined, { type: 'restore', data: { t: 1 } }).status, { kind: 'idle' })
})

test('a request from an older owner epoch does not block the new owner', () => {
  const s = nextEntry<F>(undefined, { type: 'start', request: 1, epoch: 1 })
  assert.equal(inFlight(s, 1), true)
  assert.equal(inFlight(s, 2), false)
  assert.equal(inFlight(undefined, 1), false)
})

test('persisted shape never carries a running request', () => {
  const failed = run([
    { type: 'start', request: 1, epoch: 1 },
    { type: 'fail', request: 1, message: 'offline' }
  ])
  assert.deepEqual(persisted(failed), { data: undefined, fetched: undefined, error: 'offline' })
  const running = nextEntry(
    { data: { t: 1 }, fetched: 1, status: { kind: 'idle' } },
    { type: 'start', request: 2, epoch: 1 }
  )
  assert.deepEqual(persisted(running), { data: { t: 1 }, fetched: 1, error: undefined })
})
