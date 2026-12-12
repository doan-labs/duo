// The markup tool as one value instead of a `marking` flag beside an `erase`
// flag (decisions.md 114). Erase only exists while markup is on, so leaving
// markup forgets it: the next session starts with the pen, whose colour and
// width are kept separately.

export type Markup = 'off' | 'draw' | 'erase'

export type MarkupEvent =
  /** The floating pencil button. */
  | 'toggle'
  /** The palette's Done. */
  | 'done'
  /** The eraser button: on and off again. */
  | 'toggle-erase'
  /** A pen colour or stroke width was picked, which leaves the eraser. */
  | 'pick-pen'

export function nextMarkup(s: Markup, e: MarkupEvent): Markup {
  switch (e) {
    case 'toggle':
      return s === 'off' ? 'draw' : 'off'
    case 'done':
      return 'off'
    case 'toggle-erase':
      return s === 'erase' ? 'draw' : s === 'draw' ? 'erase' : s
    case 'pick-pen':
      return s === 'erase' ? 'draw' : s
  }
}
