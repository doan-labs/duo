// Which overlay the recording page shows, as one value (decisions.md 114).
// The menu, the rename prompt and the move sheet used to be three booleans, so
// choosing Rename or Move from the menu could leave the menu up underneath.

export type DetailSheet = { kind: 'none' } | { kind: 'menu' } | { kind: 'rename' } | { kind: 'move' }

export type DetailEvent =
  | 'open-menu'
  /** The menu's own close. Menu fires it after every pick, so it must not touch a sheet the pick opened. */
  | 'close-menu'
  /** Rename… was picked from the menu. */
  | 'rename'
  /** Move to Folder… was picked from the menu. */
  | 'move'
  /** A sheet's own cancel or save. */
  | 'close'

export function nextDetailSheet(s: DetailSheet, e: DetailEvent): DetailSheet {
  switch (e) {
    case 'open-menu':
      return s.kind === 'none' ? { kind: 'menu' } : s
    case 'close-menu':
      return s.kind === 'menu' ? { kind: 'none' } : s
    case 'rename':
      return s.kind === 'menu' ? { kind: 'rename' } : s
    case 'move':
      return s.kind === 'menu' ? { kind: 'move' } : s
    case 'close':
      return s.kind === 'rename' || s.kind === 'move' ? { kind: 'none' } : s
  }
}
