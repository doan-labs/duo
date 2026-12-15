// The search field's phase, as one value instead of a cached record plus
// booleans read off it. `key` is the request that asked: the trimmed query plus
// the camera bucket, since Photon's bias follows the map. Every request carries
// an id, so an answer that lands after a newer ask (or after the field was
// cleared) finds a state that no longer wants it and changes nothing. The state
// is shared between the two displays and persisted, so a `searching` read back
// after a reload has no request behind it: whichever copy may fetch re-asks
// from the phase alone, and nobody has to remember an in-flight id.

import type { Place } from './data.ts'

/** A transient failure asks again on its own this many times, then waits for a tap. */
export const MAX_TRIES = 2

export type Search =
  | { phase: 'idle' }
  | { phase: 'searching'; key: string; id: number; tries: number }
  | { phase: 'results'; key: string; places: Place[] }
  | { phase: 'failed'; key: string }

export type SearchEvent =
  /** The wanted key changed: '' is a cleared field, otherwise a new request. */
  | { type: 'ask'; key: string; id: number }
  /** Tap to retry a failed search with the same key. */
  | { type: 'retry'; id: number }
  | { type: 'resolved'; id: number; key: string; places: Place[] }
  /** `retryId` names the automatic second attempt, used only while tries remain. */
  | { type: 'rejected'; id: number; key: string; retryId: number }

export const IDLE: Search = { phase: 'idle' }

let seq = 0
/**
 * Ids only grow, so no answer from before a clear can match a later request.
 * Each display's copy counts on its own, so answers carry their key as well:
 * the other copy's request may hold the same number.
 */
export const nextId = () => ++seq

const answers = (state: Search, event: { id: number; key: string }) =>
  state.phase === 'searching' && state.id === event.id && state.key === event.key

export function next(state: Search, event: SearchEvent): Search {
  switch (event.type) {
    case 'ask': {
      if (!event.key) return state.phase === 'idle' ? state : IDLE
      // The same key is already asked or answered; a failed one is retried by the tap, not by a re-render.
      if (state.phase !== 'idle' && state.key === event.key) return state
      return { phase: 'searching', key: event.key, id: event.id, tries: 1 }
    }
    case 'retry':
      return state.phase === 'failed' ? { phase: 'searching', key: state.key, id: event.id, tries: 1 } : state
    case 'resolved':
      if (state.phase !== 'searching' || !answers(state, event)) return state
      return { phase: 'results', key: state.key, places: event.places }
    case 'rejected': {
      if (state.phase !== 'searching' || !answers(state, event)) return state
      if (state.tries >= MAX_TRIES) return { phase: 'failed', key: state.key }
      return { ...state, id: event.retryId, tries: state.tries + 1 }
    }
  }
}

/** What to draw for `key`: a state that belongs to another key is a request not yet made. */
export function view(state: Search, key: string): Search {
  if (!key) return IDLE
  return state.phase !== 'idle' && state.key === key ? state : { phase: 'searching', key, id: 0, tries: 1 }
}
