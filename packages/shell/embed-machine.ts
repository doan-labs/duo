// The embed bridge's state as one value, so main.ts holds no loose flags. An embedding page may
// message the frame long before the model has loaded and the scene exists: the pose has nowhere to
// land yet, so it waits in `loading` and the driver replays it on the `ready` event. The flags
// that need no scene (`paused`, the spots subscription) apply at once in either phase.
import type { Cue } from './cues.ts'

/** The message protocol with the embedding page (packages/web/src/simulator.tsx). Do not change a field. */
export type Pose = {
  deg?: number
  yaw?: number
  bg?: string
  paused?: boolean
  app?: string
  arg?: string
  cue?: Cue
  hello?: boolean
  hear?: unknown[]
  spots?: boolean
}

/** The part of a message that needs the scene: the pose and what the phone is doing. */
export type Command = Pick<Pose, 'deg' | 'yaw' | 'app' | 'arg' | 'cue'>

/** The page that asked where the buttons are, and what it was last told. */
export type Spots = { to: string; sent: string } | null

export type Embed =
  /** Messages are arriving but there is no scene: later keys win over earlier ones, as a spread does. */
  | { phase: 'loading'; queued: Command; paused: boolean; spots: Spots }
  /** An embedding page parks the frame while it is off screen: `paused` means no render, no GPU time. */
  | { phase: 'ready'; paused: boolean; spots: Spots }

export type EmbedEvent =
  | { type: 'message'; data: Pose; origin: string }
  /** The scene exists: the driver applies `queued` from the state it leaves. */
  | { type: 'ready' }
  /** The frame posted these button positions to the page. */
  | { type: 'spots-sent'; json: string }

export const embedStart: Embed = { phase: 'loading', queued: {}, paused: false, spots: null }

export function nextEmbed(state: Embed, event: EmbedEvent): Embed {
  switch (event.type) {
    case 'message': {
      const { data, origin } = event
      // The rest is what `pose()` reads: the others are handled by the driver or below.
      const { hello: _hello, bg: _bg, paused: _paused, hear: _hear, spots: _spots, ...command } = data
      const paused = typeof data.paused === 'boolean' ? data.paused : state.paused
      // A fresh subscription is owed the current positions, so `sent` starts empty.
      const spots = typeof data.spots === 'boolean' ? (data.spots ? { to: origin, sent: '' } : null) : state.spots
      if (state.phase === 'ready') return { phase: 'ready', paused, spots }
      return { phase: 'loading', queued: { ...state.queued, ...command }, paused, spots }
    }
    case 'ready':
      return state.phase === 'loading' ? { phase: 'ready', paused: state.paused, spots: state.spots } : state
    case 'spots-sent':
      if (state.phase !== 'ready' || !state.spots || state.spots.sent === event.json) return state
      return { ...state, spots: { ...state.spots, sent: event.json } }
  }
}
