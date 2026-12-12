// The orbit camera is free, or easing back to the front view. Reset and a page turning the phone
// start the ease; the finger taking the camera ends it, and so does arriving.
export type Homing = { kind: 'free' } | { kind: 'homing' }

export type HomingEvent =
  /** The HUD's Reset button. */
  | 'reset'
  /** An embedding page asked for a different yaw: the phone faces its reader, which only holds from the front. */
  | 'turn'
  /** A drag or wheel started (OrbitControls' `start`). */
  | 'drag'
  /** The camera has reached the eye. */
  | 'arrived'

export const free: Homing = { kind: 'free' }
const homing: Homing = { kind: 'homing' }

export function nextHoming(state: Homing, event: HomingEvent): Homing {
  switch (event) {
    case 'reset':
    case 'turn':
      return state.kind === 'homing' ? state : homing
    case 'drag':
    case 'arrived':
      return state.kind === 'free' ? state : free
  }
}
