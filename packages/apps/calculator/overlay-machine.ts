// Which surface sits over the calculator, as one value. History, the mode menu,
// the graph sheet and the handwriting pad used to be four booleans, so they
// could stack, and the notes-only ones (graph, ink) outlived a switch to Basic.

export type Overlay = { kind: 'none' } | { kind: 'menu' } | { kind: 'history' } | { kind: 'graph' } | { kind: 'ink' }

export type OverlayKind = Exclude<Overlay['kind'], 'none'>

export type OverlayEvent =
  /** A toolbar button: opens its overlay (replacing any other), or closes it when it is already the one up. */
  | { type: 'toggle'; overlay: OverlayKind }
  | { type: 'open'; overlay: OverlayKind }
  /** An overlay's own close or pick. A stale close for an overlay that is no longer up changes nothing. */
  | { type: 'close'; overlay: OverlayKind }
  /** The mode changed, here or on the other display: overlays that belong to the other mode go. */
  | { type: 'mode'; notes: boolean }

export const NO_OVERLAY: Overlay = { kind: 'none' }

export function nextOverlay(s: Overlay, e: OverlayEvent): Overlay {
  switch (e.type) {
    case 'toggle':
      return s.kind === e.overlay ? NO_OVERLAY : { kind: e.overlay }
    case 'open':
      return s.kind === e.overlay ? s : { kind: e.overlay }
    case 'close':
      return s.kind === e.overlay ? NO_OVERLAY : s
    case 'mode':
      // History's button only exists outside Math Notes; graph and ink only inside it.
      if (e.notes) return s.kind === 'history' ? NO_OVERLAY : s
      return s.kind === 'graph' || s.kind === 'ink' ? NO_OVERLAY : s
  }
}
