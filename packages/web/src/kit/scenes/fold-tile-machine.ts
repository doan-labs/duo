// Who is driving the fold tile. The width control flips on its own until the
// visitor reaches into the tile, and stops for good once they pick a width.
// Two booleans used to say this and allowed "picked" together with "hovering",
// which means the same thing as "picked": the hover then has nothing to decide.

export type FoldTile =
  /** Nobody is here: the width flips on a timer. */
  | { kind: 'playing' }
  /** The pointer is over the tile: the timer waits and resumes when it leaves. */
  | { kind: 'hovering' }
  /** The visitor picked a width: they hold the controls, the timer never returns. */
  | { kind: 'taken' }

export type FoldTileEvent = 'enter' | 'leave' | 'pick'

export function nextFoldTile(state: FoldTile, event: FoldTileEvent): FoldTile {
  switch (event) {
    case 'enter':
      return state.kind === 'playing' ? { kind: 'hovering' } : state
    case 'leave':
      return state.kind === 'hovering' ? { kind: 'playing' } : state
    case 'pick':
      return state.kind === 'taken' ? state : { kind: 'taken' }
  }
}
