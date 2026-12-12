import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Contact } from './data.ts'
import { type Editor, IDLE, nextEditor, subject } from './editor-machine.ts'

const card = (id: string): Contact => ({
  id,
  first: id,
  last: '',
  company: '',
  phone: '',
  email: '',
  notes: '',
  favorite: false,
  blocked: false,
  lists: []
})

test('each sheet opens from idle and closes back to idle', () => {
  const draft = card('a')
  const edit = nextEditor(IDLE, { type: 'edit', draft, isNew: true })
  assert.deepEqual(edit, { kind: 'edit', draft, isNew: true })
  assert.deepEqual(nextEditor(edit, { type: 'close-edit' }), IDLE)

  const lists = nextEditor(IDLE, { type: 'pick-lists', id: 'a' })
  assert.deepEqual(lists, { kind: 'lists', id: 'a' })
  assert.deepEqual(nextEditor(lists, { type: 'close-lists' }), IDLE)

  const naming = nextEditor(IDLE, { type: 'name-list' })
  assert.deepEqual(naming, { kind: 'naming' })
  assert.deepEqual(nextEditor(naming, { type: 'close-naming' }), IDLE)
})

test('an edit of an existing card keeps isNew false', () => {
  const draft = card('a')
  assert.deepEqual(nextEditor(IDLE, { type: 'edit', draft, isNew: false }), { kind: 'edit', draft, isNew: false })
})

test('closing the picker or the name prompt while creating leaves the new card open', () => {
  const creating = nextEditor(IDLE, { type: 'edit', draft: card('a'), isNew: true })
  assert.equal(nextEditor(creating, { type: 'close-lists' }), creating)
  assert.equal(nextEditor(creating, { type: 'close-naming' }), creating)
})

test('a second sheet cannot open over the one in front', () => {
  const creating = nextEditor(IDLE, { type: 'edit', draft: card('a'), isNew: true })
  assert.equal(nextEditor(creating, { type: 'pick-lists', id: 'a' }), creating)
  assert.equal(nextEditor(creating, { type: 'name-list' }), creating)
  assert.equal(nextEditor(creating, { type: 'edit', draft: card('b'), isNew: false }), creating)

  const lists: Editor = { kind: 'lists', id: 'a' }
  assert.equal(nextEditor(lists, { type: 'edit', draft: card('a'), isNew: false }), lists)
  assert.equal(nextEditor(lists, { type: 'name-list' }), lists)

  const naming: Editor = { kind: 'naming' }
  assert.equal(nextEditor(naming, { type: 'pick-lists', id: 'a' }), naming)
  assert.equal(nextEditor(naming, { type: 'edit', draft: card('a'), isNew: true }), naming)
})

test('a close from idle changes nothing', () => {
  assert.equal(nextEditor(IDLE, { type: 'close-edit' }), IDLE)
  assert.equal(nextEditor(IDLE, { type: 'close-lists' }), IDLE)
  assert.equal(nextEditor(IDLE, { type: 'close-naming' }), IDLE)
})

test('a sheet about a contact that left the book closes, and only that one', () => {
  const editing = nextEditor(IDLE, { type: 'edit', draft: card('a'), isNew: false })
  assert.equal(subject(editing), 'a')
  assert.deepEqual(nextEditor(editing, { type: 'gone', id: 'a' }), IDLE)
  assert.equal(nextEditor(editing, { type: 'gone', id: 'b' }), editing)
  const lists: Editor = { kind: 'lists', id: 'a' }
  assert.deepEqual(nextEditor(lists, { type: 'gone', id: 'a' }), IDLE)
  // A new contact's draft is in no book yet, so it is never gone.
  const creating = nextEditor(IDLE, { type: 'edit', draft: card('a'), isNew: true })
  assert.equal(subject(creating), undefined)
  assert.equal(nextEditor(creating, { type: 'gone', id: 'a' }), creating)
  assert.equal(nextEditor(IDLE, { type: 'gone', id: 'a' }), IDLE)
})
