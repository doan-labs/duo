// What the engine's mic and audio element are doing, as one pure value. engine.ts
// keeps the effects (os.mic, the Audio element, the shared cells) and asks
// `next` whether an event is legal: an illegal one returns the same state
// object, so the caller tests acceptance with `after !== before` and drops the
// work. Nothing in here waits or touches the DOM.
//
// Two tracks sit in one value because both belong to the same owner view and
// one stop must not disturb the other, but they are not exclusive: the edit
// page plays a memo underneath a Replace take, so a take and a player are
// independent halves rather than one flat union.
//
//   take    idle -> starting -> live -> stopping -> idle
//   player  idle | marked (a scrubbed mark, no audio loaded) -> loading -> loaded
//
// The player's token names the play that owns the element. Every play takes a
// new one, so a file load or `audio.play()` that resolves after a stop or a
// newer play finds its token gone and writes nothing.

export type Take =
  | { kind: 'idle' }
  /** os.mic.start() is in flight. */
  | { kind: 'starting' }
  /** The mic is capturing, recording or paused. */
  | { kind: 'live' }
  /** os.mic.stop() and the save (or the replace hand-over) are in flight. One owner of the mic at a time. */
  | { kind: 'stopping' }

export type Player =
  | { kind: 'idle'; token: number }
  /** A scrub set a playhead for `id`, but its audio is not on the element. */
  | { kind: 'marked'; token: number; id: string }
  /** The file is being read for `id`; the previous audio, if any, still plays. */
  | { kind: 'loading'; token: number; id: string }
  /** The element holds `id`'s audio (playing, paused or ended; the cell says which). */
  | { kind: 'loaded'; token: number; id: string }

export type Engine = { take: Take; player: Player }

export const START: Engine = { take: { kind: 'idle' }, player: { kind: 'idle', token: 0 } }

export type EngineEvent =
  /** `held`: the shared cell says a take is live even though this view's machine is idle (the owner moved mid-take). */
  | { type: 'rec-start'; held: boolean }
  | { type: 'rec-started' }
  | { type: 'rec-failed' }
  /** The mic reported denied or unavailable after it had started. */
  | { type: 'rec-lost' }
  | { type: 'rec-stop' }
  | { type: 'rec-discard'; held: boolean }
  | { type: 'rec-done' }
  | { type: 'play'; id: string }
  | { type: 'play-loaded'; token: number }
  | { type: 'play-failed'; token: number }
  | { type: 'play-mark'; id: string }
  /** `id` limits the stop to that memo; a stop for another memo leaves this one alone. */
  | { type: 'play-stop'; id?: string }

const IDLE: Take = { kind: 'idle' }
const STARTING: Take = { kind: 'starting' }
const LIVE: Take = { kind: 'live' }
const STOPPING: Take = { kind: 'stopping' }

function nextTake(t: Take, e: EngineEvent): Take {
  switch (e.type) {
    case 'rec-start':
      return t.kind === 'idle' && !e.held ? STARTING : t
    // A start that resolves after a stop or discard won is still an open mic: it goes live
    // and stays stoppable, as it always did. Stopping it from here instead could reach the
    // wrong owner, or end a newer take started meanwhile.
    case 'rec-started':
      return t.kind === 'starting' || t.kind === 'idle' ? LIVE : t
    case 'rec-failed':
      return t.kind === 'starting' ? IDLE : t
    case 'rec-lost':
      return t.kind === 'live' ? IDLE : t
    // A stop from idle is allowed: after the owner moves mid-take this view's machine is idle
    // while the mic is not, and the stop still has to reach it.
    case 'rec-stop':
      return t.kind === 'stopping' ? t : STOPPING
    case 'rec-discard':
      return t.kind === 'starting' || t.kind === 'live' || (t.kind === 'idle' && e.held) ? STOPPING : t
    case 'rec-done':
      return t.kind === 'stopping' ? IDLE : t
    default:
      return t
  }
}

function nextPlayer(p: Player, e: EngineEvent): Player {
  switch (e.type) {
    case 'play': {
      const token = p.token + 1
      // Resuming the memo already on the element keeps its audio; anything else loads.
      if (p.kind === 'loaded' && p.id === e.id) return { kind: 'loaded', token, id: e.id }
      return { kind: 'loading', token, id: e.id }
    }
    case 'play-loaded':
      return p.kind === 'loading' && p.token === e.token ? { kind: 'loaded', token: p.token, id: p.id } : p
    case 'play-failed':
      return p.kind === 'loading' && p.token === e.token ? { kind: 'idle', token: p.token } : p
    case 'play-mark':
      // Scrubbing the memo that is already marked or loaded is a seek, which the engine does itself.
      // A load in flight wins over a mark: it is about to set the playhead anyway.
      if (p.kind === 'loading' || (p.kind !== 'idle' && p.id === e.id)) return p
      return { kind: 'marked', token: p.token, id: e.id }
    case 'play-stop':
      if (p.kind === 'idle' || (e.id !== undefined && p.id !== e.id)) return p
      return { kind: 'idle', token: p.token }
    default:
      return p
  }
}

export function next(s: Engine, e: EngineEvent): Engine {
  const take = nextTake(s.take, e)
  const player = nextPlayer(s.player, e)
  return take === s.take && player === s.player ? s : { take, player }
}

/** Whether the play that took `token` still owns the element: nothing newer or a stop came since. */
export const owns = (p: Player, token: number) => (p.kind === 'loading' || p.kind === 'loaded') && p.token === token
