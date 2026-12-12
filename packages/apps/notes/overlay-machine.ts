// What is open over a note, as one value changed by a pure transition
// (decisions.md 114). It replaces five booleans (aa, dots, moving, photos,
// finding) that let two menus be open together, such as Aa over More.
//
// Two slots: the menu or sheet (one at a time), and the find bar beside it.
// The find bar stays up while a menu or sheet opens over the note, so closing
// the menu returns to the same search, query and highlighted match intact.

export type Surface = { kind: 'none' } | { kind: 'aa' } | { kind: 'dots' } | { kind: 'moving' } | { kind: 'photos' }

/** `n` matches for `q` in the document; `at` is the highlighted one. */
export type Find = { kind: 'closed' } | { kind: 'open'; q: string; n: number; at: number }

export type Overlay = { surface: Surface; find: Find }

type MenuKind = 'aa' | 'dots'
type SheetKind = 'moving' | 'photos'

export type OverlayEvent =
  /** The toolbar button of a menu: opens it, or closes it when it is the one up. */
  | { type: 'toggle'; kind: MenuKind }
  | { type: 'open'; kind: SheetKind | 'find' }
  /**
   * A surface's own close. Named so a stale one (the More menu closing right
   * after its Move row opened the Move sheet) cannot drop the newer surface.
   */
  | { type: 'close'; kind: Exclude<Surface['kind'], 'none'> | 'find' }
  | { type: 'query'; q: string }
  /** The editor counted `n` matches: the first is highlighted. */
  | { type: 'found'; n: number }
  | { type: 'jump'; at: number }

const NONE: Surface = { kind: 'none' }
const CLOSED: Find = { kind: 'closed' }
export const NO_OVERLAY: Overlay = { surface: NONE, find: CLOSED }

const withFind = (s: Overlay, find: Find): Overlay => (find === s.find ? s : { ...s, find })
const withSurface = (s: Overlay, surface: Surface): Overlay => (surface === s.surface ? s : { ...s, surface })

export function nextOverlay(s: Overlay, e: OverlayEvent): Overlay {
  const { surface, find } = s
  switch (e.type) {
    case 'toggle':
      return withSurface(s, surface.kind === e.kind ? NONE : { kind: e.kind })
    case 'open':
      if (e.kind === 'find') return find.kind === 'open' ? s : withFind(s, { kind: 'open', q: '', n: 0, at: 0 })
      return surface.kind === e.kind ? s : withSurface(s, { kind: e.kind })
    case 'close':
      if (e.kind === 'find') return withFind(s, CLOSED)
      return surface.kind === e.kind ? withSurface(s, NONE) : s
    case 'query':
      return find.kind === 'open' && find.q !== e.q ? withFind(s, { ...find, q: e.q }) : s
    case 'found':
      return find.kind === 'open' && (find.n !== e.n || find.at !== 0) ? withFind(s, { ...find, n: e.n, at: 0 }) : s
    case 'jump':
      return find.kind === 'open' && e.at >= 0 && e.at < find.n && e.at !== find.at
        ? withFind(s, { ...find, at: e.at })
        : s
  }
}
