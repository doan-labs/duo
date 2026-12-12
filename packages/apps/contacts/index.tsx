// Contacts. The iPadOS shape: a Lists page with the A-Z directory pushed over
// it, and the card beside it when the box is wide, pushed over it when it is
// not. The book and every selection live in the SDK's storage and session,
// so both displays agree on them.

import type { Os } from '@doan-labs/duo-sdk'
import { Push, useWide } from '@doan-labs/duo-uikit'
import * as stylex from '@stylexjs/stylex'
import { type ReactNode, useEffect, useReducer, useState } from 'react'
import type { Contact } from './data.ts'
import { Blank, Detail } from './detail.tsx'
import { IDLE, nextEditor, subject } from './editor-machine.ts'
import { ContactForm, ListPicker, NewList } from './form.tsx'
import { ALL, Directory, inList, Lists, listTitle } from './list.tsx'
import { blank, useBook, useShared } from './store.ts'
import { styles } from './styles.ts'

export const Contacts = ({ os }: { os: Os }) => {
  const [root, wide] = useWide()
  const { book, contacts, me, save, remove, toggle, addList, removeList } = useBook()
  const [list, setList] = useShared('list')
  const [lists, setLists] = useShared('lists')
  const [selected, setSelected] = useShared('selected')
  const [pushed, setPushed] = useShared('pushed')
  const [query, setQuery] = useShared('q')
  const [editor, dispatch] = useReducer(nextEditor, IDLE)

  const shown = contacts.filter((c) => c.id !== me?.id && inList(c, list))
  const sel = contacts.find((c) => c.id === selected)
  const pick = (c: Contact) => {
    setSelected(c.id)
    setPushed('true')
  }
  const edit = (c: Contact, fresh: boolean) => dispatch({ type: 'edit', draft: c, isNew: fresh })
  const onSave = (c: Contact) => {
    save(c)
    dispatch({ type: 'close-edit' })
    pick(c)
  }
  const onDelete = (c: Contact) => {
    remove(c.id)
    setSelected('')
    setPushed('')
  }
  const chooseList = (id: string) => {
    setList(id)
    setLists('')
    setQuery('')
  }
  const find = (id: string) => (id === me?.id ? me : contacts.find((c) => c.id === id))
  const picking = editor.kind === 'lists' ? find(editor.id) : undefined
  // A sheet about a contact that left the book closes, wherever it was deleted.
  const about = subject(editor)
  const gone = about !== undefined && !find(about)
  useEffect(() => {
    if (gone && about) dispatch({ type: 'gone', id: about })
  }, [gone, about])
  // The rows of another list may not hold the card that was open; the pane clears rather than keeping a stranger.
  useEffect(() => {
    if (sel && !inList(sel, list) && sel.id !== me?.id) setSelected('')
  }, [list, sel, me?.id, setSelected])

  const directory = (
    <Directory
      title={listTitle(list, book.lists)}
      contacts={shown}
      me={list === ALL ? me : undefined}
      sel={sel?.id}
      query={query}
      onQuery={setQuery}
      onPick={pick}
      onAdd={() => edit(blank(), true)}
      onBack={() => setLists('true')}
      wide={wide}
    />
  )
  const page = (
    <Lists
      contacts={contacts}
      lists={book.lists}
      current={list}
      onPick={chooseList}
      onAdd={() => dispatch({ type: 'name-list' })}
      onRemove={(id) => {
        removeList(id)
        if (list === id) chooseList(ALL)
      }}
      wide={wide}
    />
  )
  const column = (
    <Push open={lists !== 'true'} sheet={directory}>
      {page}
    </Push>
  )
  const card = (c: Contact) => (
    <Detail
      contact={c}
      lists={book.lists}
      isMe={c.id === me?.id}
      wide={wide}
      onBack={() => setPushed('')}
      onEdit={() => edit(c, false)}
      onToggle={(key) => toggle(c.id, key)}
      onLists={() => dispatch({ type: 'pick-lists', id: c.id })}
      onDelete={() => onDelete(c)}
      open={os.open}
    />
  )
  return (
    <div ref={root} {...stylex.props(styles.root)}>
      {wide ? (
        <div {...stylex.props(styles.split)}>
          <div {...stylex.props(styles.side)}>{column}</div>
          <div {...stylex.props(styles.pane, styles.paneWide)}>{sel ? card(sel) : <Blank />}</div>
        </div>
      ) : (
        <Phone open={pushed === 'true' && !!sel} sel={sel} card={card}>
          {column}
        </Phone>
      )}
      <ContactForm
        draft={editor.kind === 'edit' ? editor.draft : null}
        isNew={editor.kind === 'edit' && editor.isNew}
        onSave={onSave}
        onClose={() => dispatch({ type: 'close-edit' })}
      />
      <ListPicker
        contact={picking ?? null}
        lists={book.lists}
        onChange={save}
        onAdd={(name) => addList(name, picking?.id)}
        onClose={() => dispatch({ type: 'close-lists' })}
      />
      <NewList
        open={editor.kind === 'naming'}
        onAdd={(name) => chooseList(addList(name).id)}
        onClose={() => dispatch({ type: 'close-naming' })}
      />
    </div>
  )
}

// ---------- folded: the card pushed over the list like a nav stack ----------

type PhoneProps = { open: boolean; sel?: Contact; card: (c: Contact) => ReactNode; children: ReactNode }
const Phone = ({ open, sel, card, children }: PhoneProps) => {
  // The sheet keeps the card it was opened with so it can slide out after the selection clears.
  const [held, setHeld] = useState<Contact | undefined>(sel)
  useEffect(() => {
    if (sel) setHeld(sel)
  }, [sel])
  return (
    <Push open={open} sheet={held && <div {...stylex.props(styles.pane)}>{card(held)}</div>}>
      {children}
    </Push>
  )
}
