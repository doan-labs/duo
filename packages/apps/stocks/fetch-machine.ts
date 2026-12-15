// One cache entry's fetch status as a pure state machine. Every request carries
// an id, and a result only lands while that same request is the one loading, so
// a slow older response can never overwrite a newer one or a settled entry.
// Nothing in here fetches, times or touches the DOM; data.ts owns the requests.

export type Good<T> = { data: T; fetched: number }

export type Fetch<T> =
  | { kind: 'idle' }
  /** One request in flight. The last good result stays visible while it refreshes. */
  | { kind: 'loading'; id: number; last?: Good<T> }
  | { kind: 'ready'; data: T; fetched: number }
  /** The last request failed. Whatever was good before it stays. */
  | { kind: 'failed'; error: string; last?: Good<T> }

export type FetchEvent<T> =
  | { type: 'start'; id: number }
  | { type: 'done'; id: number; data: T; at: number }
  | { type: 'fail'; id: number; error: string }

export const idle: Fetch<never> = { kind: 'idle' }

const good = <T>(state: Fetch<T>): Good<T> | undefined =>
  state.kind === 'ready' ? { data: state.data, fetched: state.fetched } : state.kind === 'idle' ? undefined : state.last

/** Illegal events (a second start, a result for another request) return the same state. */
export function next<T>(state: Fetch<T>, event: FetchEvent<T>): Fetch<T> {
  if (event.type === 'start') {
    if (state.kind === 'loading') return state
    return { kind: 'loading', id: event.id, last: good(state) }
  }
  if (state.kind !== 'loading' || state.id !== event.id) return state
  if (event.type === 'done') return { kind: 'ready', data: event.data, fetched: event.at }
  return { kind: 'failed', error: event.error, last: state.last }
}

export const dataOf = <T>(state: Fetch<T>): T | undefined => good(state)?.data
export const errorOf = (state: Fetch<unknown>): string | undefined =>
  state.kind === 'failed' ? state.error : undefined
export const fetchedAt = (state: Fetch<unknown>): number | undefined => good(state)?.fetched

/**
 * Idle reads as loading: the first request starts in an effect after the first
 * paint, and "Chart unavailable" must not flash in that gap.
 */
export const isLoading = (state: Fetch<unknown>): boolean => state.kind === 'idle' || state.kind === 'loading'
