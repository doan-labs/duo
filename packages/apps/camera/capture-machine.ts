// What the Camera app is capturing, as one pure state machine. A self-timer
// countdown, a video recording (QuickTake included), a burst and a panorama
// used to be separate refs and flags, so a shutter pressed mid-countdown could
// start a burst on top of it. Now there is one phase and one `next`: a start
// event only works from idle, a stop event only ends the phase it names, and
// anything else returns the same state.
//
// The phase is shared by both displays (it lives on the session in index.tsx),
// so a recording and its clock follow a fold. A phase that runs on timers
// (countdown, burst, panorama) names its `owner`, the copy of the app that
// started it: that copy alone runs the timers, and the other one only reads.
//
// The machine is generic in the mode type so it does not import the app.

export type Capture<M extends string = string> =
  | { kind: 'idle' }
  /** The self-timer (or Night's hold-still wait): `left` whole seconds to go. */
  | { kind: 'countdown'; left: number; owner: string }
  /**
   * Recording keeps only an indicator and a clock. `resume` is the mode a QuickTake
   * started from, restored on stop; null when the mode was already a video one.
   */
  | { kind: 'recording'; since: number; clock: string; resume: M | null }
  | { kind: 'burst'; owner: string }
  /** The pano sweep; `progress` is 0 to 1. */
  | { kind: 'panorama'; progress: number; owner: string }

export type Running = Exclude<Capture['kind'], 'idle'>

export type CaptureEvent<M extends string = string> =
  | { type: 'start-countdown'; secs: number; owner: string }
  /** One second of the countdown passed; the last one lands on idle and the driver takes the shot. */
  | { type: 'tick' }
  | { type: 'start-record'; now: number; resume: M | null }
  | { type: 'clock'; now: number }
  | { type: 'start-burst'; owner: string }
  | { type: 'start-pano'; owner: string }
  | { type: 'pano-progress'; progress: number }
  /** Ends the named phase cleanly: cancel a countdown, stop a recording, release a burst, finish a pano. */
  | { type: 'end'; kind: Running }
  /** Drops whatever is running: a mode switch, or the owning copy going away. */
  | { type: 'reset' }

export const IDLE: Capture<never> = { kind: 'idle' }

const two = (n: number) => String(Math.floor(n)).padStart(2, '0')

/** `mm:ss` for the record pill. */
export const clockText = (ms: number) => {
  const s = Math.max(0, ms) / 1000
  return `${two(s / 60)}:${two(s % 60)}`
}

export function next<M extends string>(s: Capture<M>, e: CaptureEvent<M>): Capture<M> {
  switch (e.type) {
    case 'start-countdown':
      return s.kind === 'idle' && e.secs > 0 ? { kind: 'countdown', left: e.secs, owner: e.owner } : s
    case 'tick':
      if (s.kind !== 'countdown') return s
      return s.left > 1 ? { ...s, left: s.left - 1 } : IDLE
    case 'start-record':
      return s.kind === 'idle' ? { kind: 'recording', since: e.now, clock: clockText(0), resume: e.resume } : s
    case 'clock': {
      if (s.kind !== 'recording') return s
      const clock = clockText(e.now - s.since)
      return clock === s.clock ? s : { ...s, clock }
    }
    case 'start-burst':
      return s.kind === 'idle' ? { kind: 'burst', owner: e.owner } : s
    case 'start-pano':
      return s.kind === 'idle' ? { kind: 'panorama', progress: 0, owner: e.owner } : s
    case 'pano-progress':
      return s.kind === 'panorama' ? { ...s, progress: e.progress } : s
    case 'end':
      return s.kind === e.kind ? IDLE : s
    case 'reset':
      return s.kind === 'idle' ? s : IDLE
  }
}
