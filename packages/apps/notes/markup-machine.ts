// The markup tool as one value instead of a `marking` flag beside an `erase`
// flag (decisions.md 114). Off remembers the tool it left, so reopening markup
// after Done picks up with the eraser if that is what the user had, as the pen's
// colour and width are kept.

export type Tool = 'draw' | 'erase'
export type Markup = { kind: 'off'; last: Tool } | { kind: Tool }

export type MarkupEvent =
  /** The floating pencil button. */
  | 'toggle'
  /** The palette's Done. */
  | 'done'
  /** The eraser button: on and off again. */
  | 'toggle-erase'
  /** A pen colour or stroke width was picked, which leaves the eraser. */
  | 'pick-pen'

export const MARKUP_OFF: Markup = { kind: 'off', last: 'draw' }

export function nextMarkup(s: Markup, e: MarkupEvent): Markup {
  switch (e) {
    case 'toggle':
      return s.kind === 'off' ? { kind: s.last } : { kind: 'off', last: s.kind }
    case 'done':
      return s.kind === 'off' ? s : { kind: 'off', last: s.kind }
    case 'toggle-erase':
      return s.kind === 'off' ? s : { kind: s.kind === 'erase' ? 'draw' : 'erase' }
    case 'pick-pen':
      return s.kind === 'erase' ? { kind: 'draw' } : s
  }
}
