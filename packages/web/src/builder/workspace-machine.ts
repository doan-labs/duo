/**
 * Which part of the workspace is showing, as one value changed only through
 * `nextView` (decisions.md 114). It replaces `mode`, `tab` and the Connection
 * panel's `settings` boolean: the tab and the panel exist only while the chat
 * side does, so leaving Build for Simulator drops both instead of leaving an
 * open Connection panel hidden behind the phone, still fetching the model list.
 *
 * The Source overlay and the narrow-screen flag stay separate booleans in the
 * component: Source also covers the Simulator, and the media query is not a
 * transition of this machine.
 */
export type Tab = 'chat' | 'preview'

export type View =
  | { mode: 'simulator' }
  /** `tab` picks the visible side on a narrow screen; wide screens show both. */
  | { mode: 'build'; tab: Tab; connection: boolean }

export type ViewEvent =
  | { type: 'set-mode'; mode: View['mode'] }
  | { type: 'set-tab'; tab: Tab }
  | { type: 'open-connection' }
  | { type: 'close-connection' }

export const initialView = (upcoming: boolean): View =>
  upcoming ? { mode: 'simulator' } : { mode: 'build', tab: 'chat', connection: false }

export const nextView = (view: View, event: ViewEvent): View => {
  switch (event.type) {
    case 'set-mode':
      if (event.mode === view.mode) return view
      return event.mode === 'simulator' ? { mode: 'simulator' } : { mode: 'build', tab: 'chat', connection: false }
    case 'set-tab':
      return view.mode === 'build' && view.tab !== event.tab ? { ...view, tab: event.tab } : view
    case 'open-connection':
      return view.mode === 'build' && !view.connection ? { ...view, connection: true } : view
    case 'close-connection':
      return view.mode === 'build' && view.connection ? { ...view, connection: false } : view
  }
}

/** The Chat tab is the selected one; the chat side is absent altogether in Simulator. */
export const chatShowing = (view: View) => view.mode === 'build' && view.tab === 'chat'

/** The phone side is selected everywhere except the Chat tab of Build. */
export const previewShowing = (view: View) => view.mode === 'simulator' || view.tab === 'preview'

export const connectionOpen = (view: View) => view.mode === 'build' && view.connection
