// What one list row is showing: nothing, its action menu, or the single sheet
// a menu action raises (Rename's field for a folder, Move to for a note). Each
// used to be two booleans, `menu` and the sheet's own, so a choice that opened
// the sheet relied on Menu's trailing close to clear the other; a stale close
// or a second open could leave both up at once (decisions.md 114).

export type RowPhase<Sheet extends string> = { kind: 'none' } | { kind: 'menu' } | { kind: Sheet }

export type RowEvent<Sheet extends string> =
  | 'open-menu'
  /** Menu's own onClose, which also runs right after an action was chosen. */
  | 'close-menu'
  /** The sheet's own cancel or finish. */
  | 'close'
  /** A menu action picked: the menu hands over to this sheet. */
  | { choose: Sheet }

export function nextRow<Sheet extends string>(s: RowPhase<Sheet>, e: RowEvent<Sheet>): RowPhase<Sheet> {
  if (typeof e === 'object') {
    // A sheet is only reachable through the menu; anywhere else it is stale.
    return s.kind === 'menu' ? { kind: e.choose } : s
  }
  switch (e) {
    case 'open-menu':
      // A sheet owns the row until it finishes: a stray right-click must not stack a menu on it.
      return s.kind === 'none' ? { kind: 'menu' } : s
    case 'close-menu':
      // Menu closes itself after onSelect, by which point the sheet has taken over.
      return s.kind === 'menu' ? { kind: 'none' } : s
    case 'close':
      return { kind: 'none' }
  }
}
