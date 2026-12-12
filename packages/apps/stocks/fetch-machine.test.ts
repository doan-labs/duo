import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dataOf, errorOf, type Fetch, fetchedAt, idle, isLoading, next } from './fetch-machine.ts'

const ready = (data: number[], fetched = 1): Fetch<number[]> => ({ kind: 'ready', data, fetched })

test('idle starts a request; the first result makes it ready', () => {
  const loading = next<number[]>(idle, { type: 'start', id: 1 })
  assert.deepEqual(loading, { kind: 'loading', id: 1, last: undefined })
  assert.equal(isLoading(loading), true)
  assert.deepEqual(next(loading, { type: 'done', id: 1, data: [1], at: 5 }), ready([1], 5))
})

test('idle reads as loading, ready does not', () => {
  assert.equal(isLoading(idle), true)
  assert.equal(isLoading(ready([1])), false)
})

test('a refresh keeps the last good data visible and drops any old error', () => {
  const failed: Fetch<number[]> = { kind: 'failed', error: 'boom', last: { data: [1], fetched: 2 } }
  const loading = next(failed, { type: 'start', id: 2 })
  assert.deepEqual(dataOf(loading), [1])
  assert.equal(errorOf(loading), undefined)
  assert.equal(fetchedAt(loading), 2)
  assert.deepEqual(dataOf(next(ready([9], 7), { type: 'start', id: 3 })), [9])
})

test('a failure after success keeps the data, the fetch time and adds the error', () => {
  const loading = next(ready([1], 4), { type: 'start', id: 2 })
  const failed = next(loading, { type: 'fail', id: 2, error: 'Chart unavailable' })
  assert.deepEqual(failed, { kind: 'failed', error: 'Chart unavailable', last: { data: [1], fetched: 4 } })
  assert.deepEqual(dataOf(failed), [1])
  assert.equal(errorOf(failed), 'Chart unavailable')
  assert.equal(fetchedAt(failed), 4)
  assert.equal(isLoading(failed), false)
})

test('a failure with nothing before it has no data and no fetch time', () => {
  const failed = next(next<number[]>(idle, { type: 'start', id: 1 }), { type: 'fail', id: 1, error: 'x' })
  assert.equal(dataOf(failed), undefined)
  assert.equal(fetchedAt(failed), undefined)
})

test('a second start while loading changes nothing: one request at a time', () => {
  const loading = next<number[]>(idle, { type: 'start', id: 1 })
  assert.equal(next(loading, { type: 'start', id: 2 }), loading)
})

test('a result for another request, or after settling, is dropped', () => {
  const loading = next<number[]>(idle, { type: 'start', id: 2 })
  assert.equal(next(loading, { type: 'done', id: 1, data: [0], at: 9 }), loading)
  assert.equal(next(loading, { type: 'fail', id: 1, error: 'late' }), loading)
  const settled = next(loading, { type: 'done', id: 2, data: [2], at: 9 })
  assert.equal(next(settled, { type: 'done', id: 1, data: [0], at: 10 }), settled)
  assert.equal(next(settled, { type: 'fail', id: 2, error: 'dup' }), settled)
  assert.equal(next<number[]>(idle, { type: 'done', id: 1, data: [0], at: 1 }), idle)
})

// Each chart range is its own cache entry (crypto) so two quick range taps run
// two requests; the older, slower one finishing last must not touch the newer.
test('1D then 1Y quickly: the slow 1D response leaves 1Y alone', () => {
  const entries = new Map<string, Fetch<number[]>>()
  const send = (key: string, event: Parameters<typeof next<number[]>>[1]) =>
    entries.set(key, next(entries.get(key) ?? idle, event))
  send('BTC|1D', { type: 'start', id: 1 })
  send('BTC|1Y', { type: 'start', id: 2 })
  send('BTC|1Y', { type: 'done', id: 2, data: [365], at: 2 })
  send('BTC|1D', { type: 'done', id: 1, data: [24], at: 3 })
  assert.deepEqual(dataOf(entries.get('BTC|1Y')!), [365])
  assert.deepEqual(dataOf(entries.get('BTC|1D')!), [24])
  // A stray 1D result carrying the 1Y request's id is not accepted either.
  send('BTC|1D', { type: 'done', id: 2, data: [999], at: 4 })
  assert.deepEqual(dataOf(entries.get('BTC|1D')!), [24])
})

test('the same entry refreshed twice: only the newer response wins', () => {
  let state = ready([1], 1)
  state = next(state, { type: 'start', id: 5 })
  state = next(state, { type: 'done', id: 5, data: [5], at: 5 })
  state = next(state, { type: 'start', id: 6 })
  state = next(state, { type: 'done', id: 5, data: [50], at: 50 })
  assert.deepEqual(dataOf(state), [5])
  assert.equal(isLoading(state), true)
  state = next(state, { type: 'done', id: 6, data: [6], at: 6 })
  assert.deepEqual(state, ready([6], 6))
})
