import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Place } from './data.ts'
import { IDLE, MAX_TRIES, next, type Search, type SearchEvent, view } from './search-machine.ts'

const place = (id: string) => ({ id, name: id }) as unknown as Place
const run = (from: Search, ...events: SearchEvent[]) => events.reduce(next, from)

test('ask from idle starts a search, resolved lands the results', () => {
  const s = next(IDLE, { type: 'ask', key: 'cafe|1,1', id: 1 })
  assert.deepEqual(s, { phase: 'searching', key: 'cafe|1,1', id: 1, tries: 1 })
  const places = [place('a')]
  assert.deepEqual(next(s, { type: 'resolved', id: 1, key: 'cafe|1,1', places }), {
    phase: 'results',
    key: 'cafe|1,1',
    places
  })
})

test('a stale answer after a newer query is ignored', () => {
  const old = next(IDLE, { type: 'ask', key: 'ca|1,1', id: 1 })
  const newer = next(old, { type: 'ask', key: 'cafe|1,1', id: 2 })
  assert.deepEqual(newer, { phase: 'searching', key: 'cafe|1,1', id: 2, tries: 1 })
  assert.equal(next(newer, { type: 'resolved', id: 1, key: 'ca|1,1', places: [place('old')] }), newer)
  assert.equal(next(newer, { type: 'rejected', id: 1, key: 'ca|1,1', retryId: 3 }), newer)
  assert.equal(next(newer, { type: 'resolved', id: 2, key: 'cafe|1,1', places: [] }).phase, 'results')
})

test("the other display's request with the same id but another key is not this one's answer", () => {
  const s = next(IDLE, { type: 'ask', key: 'cafe|1,1', id: 11 })
  assert.equal(next(s, { type: 'resolved', id: 11, key: 'bar|1,1', places: [place('bar')] }), s)
  assert.equal(next(s, { type: 'rejected', id: 11, key: 'bar|1,1', retryId: 12 }), s)
})

test('a stale answer cannot overwrite results or a failure', () => {
  const done = run(IDLE, { type: 'ask', key: 'k', id: 1 }, { type: 'resolved', id: 1, key: 'k', places: [place('a')] })
  assert.equal(next(done, { type: 'resolved', id: 1, key: 'k', places: [place('b')] }), done)
  assert.equal(next(done, { type: 'rejected', id: 1, key: 'k', retryId: 2 }), done)
})

test('a failure retries once by itself, then fails and waits for a tap', () => {
  const first = next(IDLE, { type: 'ask', key: 'k', id: 1 })
  const again = next(first, { type: 'rejected', id: 1, key: 'k', retryId: 2 })
  assert.deepEqual(again, { phase: 'searching', key: 'k', id: 2, tries: 2 })
  assert.equal(MAX_TRIES, 2)
  assert.deepEqual(next(again, { type: 'rejected', id: 2, key: 'k', retryId: 3 }), { phase: 'failed', key: 'k' })
})

test('failure then retry goes searching then results, with no failure left', () => {
  const failed = run(
    IDLE,
    { type: 'ask', key: 'k', id: 1 },
    { type: 'rejected', id: 1, key: 'k', retryId: 2 },
    { type: 'rejected', id: 2, key: 'k', retryId: 3 }
  )
  assert.equal(failed.phase, 'failed')
  const retrying = next(failed, { type: 'retry', id: 4 })
  assert.deepEqual(retrying, { phase: 'searching', key: 'k', id: 4, tries: 1 })
  const places = [place('a')]
  assert.deepEqual(next(retrying, { type: 'resolved', id: 4, key: 'k', places }), {
    phase: 'results',
    key: 'k',
    places
  })
})

test('a new query after a failure searches fresh and never shows failed and searching together', () => {
  const failed: Search = { phase: 'failed', key: 'xyz|1,1' }
  const s = next(failed, { type: 'ask', key: 'cafe|1,1', id: 5 })
  assert.deepEqual(s, { phase: 'searching', key: 'cafe|1,1', id: 5, tries: 1 })
  // A late failure of the dead request does not bring the failure back.
  assert.equal(next(s, { type: 'rejected', id: 1, key: 'xyz|1,1', retryId: 6 }), s)
})

test('clearing the field returns to idle and drops the in-flight result', () => {
  const s = next(IDLE, { type: 'ask', key: 'cafe|1,1', id: 1 })
  const cleared = next(s, { type: 'ask', key: '', id: 2 })
  assert.equal(cleared, IDLE)
  assert.equal(next(cleared, { type: 'resolved', id: 1, key: 'cafe|1,1', places: [place('late')] }), IDLE)
  assert.equal(next(cleared, { type: 'rejected', id: 1, key: 'cafe|1,1', retryId: 3 }), IDLE)
  const results: Search = { phase: 'results', key: 'k', places: [] }
  assert.equal(next(results, { type: 'ask', key: '', id: 3 }), IDLE)
  assert.equal(next({ phase: 'failed', key: 'k' }, { type: 'ask', key: '', id: 4 }), IDLE)
})

test('illegal events return the same state', () => {
  assert.equal(next(IDLE, { type: 'retry', id: 1 }), IDLE)
  assert.equal(next(IDLE, { type: 'ask', key: '', id: 1 }), IDLE)
  assert.equal(next(IDLE, { type: 'resolved', id: 1, key: 'k', places: [] }), IDLE)
  assert.equal(next(IDLE, { type: 'rejected', id: 1, key: 'k', retryId: 2 }), IDLE)
  const searching = next(IDLE, { type: 'ask', key: 'k', id: 1 })
  assert.equal(next(searching, { type: 'retry', id: 2 }), searching)
  assert.equal(next(searching, { type: 'ask', key: 'k', id: 2 }), searching)
  const results: Search = { phase: 'results', key: 'k', places: [] }
  assert.equal(next(results, { type: 'retry', id: 2 }), results)
  assert.equal(next(results, { type: 'ask', key: 'k', id: 2 }), results)
  const failed: Search = { phase: 'failed', key: 'k' }
  // Re-rendering with the same key must not retry; only the tap does.
  assert.equal(next(failed, { type: 'ask', key: 'k', id: 2 }), failed)
})

test('a moved camera bucket is a new key and asks again', () => {
  const results: Search = { phase: 'results', key: 'cafe|1,1', places: [place('a')] }
  assert.deepEqual(next(results, { type: 'ask', key: 'cafe|2,1', id: 2 }), {
    phase: 'searching',
    key: 'cafe|2,1',
    id: 2,
    tries: 1
  })
})

test('view shows only a state that belongs to the key', () => {
  const results: Search = { phase: 'results', key: 'cafe|1,1', places: [] }
  assert.equal(view(results, 'cafe|1,1'), results)
  assert.equal(view(results, ''), IDLE)
  assert.equal(view(results, 'cafes|1,1').phase, 'searching')
  assert.equal(view(IDLE, 'cafe|1,1').phase, 'searching')
  assert.equal(view({ phase: 'failed', key: 'x|1,1' }, 'cafe|1,1').phase, 'searching')
})
