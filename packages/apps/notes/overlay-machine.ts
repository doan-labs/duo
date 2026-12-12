// The one surface open over a note: the Aa or More menu, the Move or Photos
// sheet, or the find bar, as a single value changed by a pure transition
// (decisions.md 114). It replaces five booleans (aa, dots, moving, photos,
// finding) that let two overlays be open together, such as Aa over More.
//
// Find is a variant, not a sibling flag: iOS ends Find when a sheet or menu
// opens, so opening anything else drops it, query and matches with it.

export type Overlay =
  | { kind: 'none' }
  | { kind: 'aa' }
  | { kind: 'dots' }
  | { kind: 'moving' }
  | { kind: 'photos' }
  /** `n` matches for `q` in the document; `at` is the highlighted one. */
  | { kind: 'find'; q: string; n: number; at: number }

type MenuKind = 'aa' | 'dots'
type SheetKind = 'moving' | 'photos'

export type OverlayEvent =
  /** The toolbar button of a menu: opens it, or closes it when it is the one up. */
  | { type: 'toggle'; kind: MenuKind }
  | { type: 'open'; kind: SheetKind | 'find' }
  /**
   * A surface's own close. Named so a stale one (the More menu closing right
   * after its Find in Note row opened the find bar) cannot drop the newer overlay.
   */
  | { type: 'close'; kind: Exclude<Overlay['kind'], 'none'> }
  | { type: 'query'; q: string }
  /** The editor counted `n` matches: the first is highlighted. */
  | { type: 'found'; n: number }
  | { type: 'jump'; at: number }

export const NO_OVERLAY: Overlay = { kind: 'none' }

export function nextOverlay(s: Overlay, e: OverlayEvent): Overlay {
  switch (e.type) {
    case 'toggle':
      return s.kind === e.kind ? NO_OVERLAY : { kind: e.kind }
    case 'open':
      if (e.kind === 'find') return s.kind === 'find' ? s : { kind: 'find', q: '', n: 0, at: 0 }
      return { kind: e.kind }
    case 'close':
      return s.kind === e.kind ? NO_OVERLAY : s
    case 'query':
      return s.kind === 'find' && s.q !== e.q ? { ...s, q: e.q } : s
    case 'found':
      return s.kind === 'find' ? { ...s, n: e.n, at: 0 } : s
    case 'jump':
      return s.kind === 'find' && e.at >= 0 && e.at < s.n ? { ...s, at: e.at } : s
  }
}
