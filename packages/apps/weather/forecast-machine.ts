// The fetch status of one place's forecast as one discriminated value with one
// transition (decisions.md 114). It replaces a `loading` flag stored beside
// `error`: a refresh that failed after an older one succeeded could leave
// loading and an error set together, and a slow older request could overwrite
// the result of a newer one.
//
// Every request carries an id. A result is applied only while that same
// request is the one in flight, so a late answer from a superseded request
// (or from a previous owner epoch) changes nothing.

export type FetchStatus =
  | { kind: 'idle' }
  /** `epoch` is the owner epoch that started it; a newer owner may supersede it. */
  | { kind: 'loading'; request: number; epoch: number }
  | { kind: 'failed'; message: string }

/** Data outlives the status: the last good forecast stays on screen while a refresh runs or fails. */
export type Entry<T> = { data?: T; fetched?: number; status: FetchStatus }

/** What a view shows, derived from the entry and never stored. */
export type EntryView<T> = { data?: T; fetched?: number; loading: boolean; error?: string }

export type EntryEvent<T> =
  | { type: 'start'; request: number; epoch: number }
  | { type: 'done'; request: number; data: T; at: number }
  | { type: 'fail'; request: number; message: string }
  /** The request's owner went away; nothing is wrong with the place. */
  | { type: 'cancel'; request: number }
  /** A problem that is not a fetch result (a save that did not land). A running request keeps the status. */
  | { type: 'warn'; message: string }
  /** What storage holds: the persisted shape has no `loading`. A running request keeps the status. */
  | { type: 'restore'; data?: T; fetched?: number; error?: string }

/**
 * A result for a place with no entry (storage dropped it mid-request) returns
 * `undefined` unchanged: no request of its can be running, and a made-up entry
 * would be persisted over storage as an empty forecast.
 */
export function nextEntry<T>(s: Entry<T> | undefined, e: EntryEvent<T>): Entry<T> | undefined {
  const entry: Entry<T> = s ?? { status: { kind: 'idle' } }
  const running = entry.status.kind === 'loading' ? entry.status : null
  switch (e.type) {
    case 'start':
      return { ...entry, status: { kind: 'loading', request: e.request, epoch: e.epoch } }
    case 'done':
      return running?.request === e.request ? { data: e.data, fetched: e.at, status: { kind: 'idle' } } : s
    case 'fail':
      return running?.request === e.request ? { ...entry, status: { kind: 'failed', message: e.message } } : s
    case 'cancel':
      return running?.request === e.request ? { ...entry, status: { kind: 'idle' } } : s
    case 'warn':
      return running ? entry : { ...entry, status: { kind: 'failed', message: e.message } }
    case 'restore':
      return {
        data: e.data,
        fetched: e.fetched,
        status: running ?? (e.error ? { kind: 'failed', message: e.error } : { kind: 'idle' })
      }
  }
}

/** A place nobody has an entry for yet is waiting on its first answer. */
export function entryView<T>(entry: Entry<T> | undefined): EntryView<T> {
  if (!entry) return { loading: true }
  const { data, fetched, status } = entry
  return {
    data,
    fetched,
    loading: status.kind === 'loading',
    error: status.kind === 'failed' ? status.message : undefined
  }
}

/** Another request for the same place may not start while this owner epoch already has one running. */
export function inFlight<T>(entry: Entry<T> | undefined, epoch: number): boolean {
  return entry?.status.kind === 'loading' && entry.status.epoch === epoch
}

/** The shape written to storage; it never carries a running request. */
export function persisted<T>(entry: Entry<T> | undefined) {
  return {
    data: entry?.data,
    fetched: entry?.fetched,
    error: entry?.status.kind === 'failed' ? entry.status.message : undefined
  }
}
