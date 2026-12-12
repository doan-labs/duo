// Which sheet is up over Contacts. They share one stack of screen, so only one
// can be open: the card editor, the "Add to Lists" picker, or the new-list name
// prompt. The draft exists only while editing, so it lives in that variant.

import type { Contact } from './data.ts'

export type Editor =
  | { kind: 'none' }
  | { kind: 'edit'; draft: Contact; isNew: boolean }
  | { kind: 'lists' }
  | { kind: 'naming' }

export type EditorEvent =
  | { type: 'edit'; draft: Contact; isNew: boolean }
  | { type: 'pick-lists' }
  | { type: 'name-list' }
  | { type: 'close-edit' }
  | { type: 'close-lists' }
  | { type: 'close-naming' }

export const IDLE: Editor = { kind: 'none' }

/** Opening needs a free slot and closing only closes its own sheet, so a late or stray event leaves the sheet in front alone. */
export const nextEditor = (state: Editor, event: EditorEvent): Editor => {
  switch (event.type) {
    case 'edit':
      return state.kind === 'none' ? { kind: 'edit', draft: event.draft, isNew: event.isNew } : state
    case 'pick-lists':
      return state.kind === 'none' ? { kind: 'lists' } : state
    case 'name-list':
      return state.kind === 'none' ? { kind: 'naming' } : state
    case 'close-edit':
      return state.kind === 'edit' ? IDLE : state
    case 'close-lists':
      return state.kind === 'lists' ? IDLE : state
    case 'close-naming':
      return state.kind === 'naming' ? IDLE : state
  }
}
