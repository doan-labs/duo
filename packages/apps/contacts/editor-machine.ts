// Which sheet is up over Contacts. They share one stack of screen, so only one
// can be open: the card editor, the "Add to Lists" picker, or the new-list name
// prompt. The draft exists only while editing, so it lives in that variant, and
// the picker names its contact, so a selection that moves on does not take it along.

import type { Contact } from './data.ts'

export type Editor =
  | { kind: 'none' }
  | { kind: 'edit'; draft: Contact; isNew: boolean }
  | { kind: 'lists'; id: string }
  | { kind: 'naming' }

export type EditorEvent =
  | { type: 'edit'; draft: Contact; isNew: boolean }
  | { type: 'pick-lists'; id: string }
  | { type: 'name-list' }
  | { type: 'close-edit' }
  | { type: 'close-lists' }
  | { type: 'close-naming' }
  /** The contact is gone from the book (deleted here or on the other display). */
  | { type: 'gone'; id: string }

export const IDLE: Editor = { kind: 'none' }

/** The saved contact a sheet is about, if any: a new contact's draft has nothing to lose. */
export const subject = (state: Editor) =>
  state.kind === 'lists' ? state.id : state.kind === 'edit' && !state.isNew ? state.draft.id : undefined

/** Opening needs a free slot and closing only closes its own sheet, so a late or stray event leaves the sheet in front alone. */
export const nextEditor = (state: Editor, event: EditorEvent): Editor => {
  switch (event.type) {
    case 'edit':
      return state.kind === 'none' ? { kind: 'edit', draft: event.draft, isNew: event.isNew } : state
    case 'pick-lists':
      return state.kind === 'none' ? { kind: 'lists', id: event.id } : state
    case 'name-list':
      return state.kind === 'none' ? { kind: 'naming' } : state
    case 'close-edit':
      return state.kind === 'edit' ? IDLE : state
    case 'close-lists':
      return state.kind === 'lists' ? IDLE : state
    case 'close-naming':
      return state.kind === 'naming' ? IDLE : state
    case 'gone':
      // Saving an edit of a deleted contact would bring it back.
      return subject(state) === event.id ? IDLE : state
  }
}
