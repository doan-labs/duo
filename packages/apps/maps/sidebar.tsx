import { Sym } from '@doan-labs/duo-uikit/sym.tsx'
import * as stylex from '@stylexjs/stylex'
import { byId, GLYPH, localMatches, type Place, type Recent, SUGGESTED, samePlace } from './data.ts'
import type { Search } from './search-machine.ts'
import { styles } from './styles.ts'

type Props = {
  sel: Place | null
  onSelect: (p: Place) => void
  query: string
  onQuery: (q: string) => void
  /** The geocoder's phase for this query; its hits, when it has them, follow the local catalogue matches. */
  search: Search
  onRetry: () => void
  recents: Recent[]
  onClear: () => void
  /** Folded, this content is the bottom sheet, which has no collapse control. */
  sheet?: boolean
  onCollapse: () => void
}

export function Sidebar({
  sel,
  onSelect,
  query,
  onQuery,
  search,
  onRetry,
  recents,
  onClear,
  sheet,
  onCollapse
}: Props) {
  const q = query.trim().toLowerCase()
  const local = q ? localMatches(q) : []
  const results = search.phase === 'results' ? search.places : []
  const found = [...local, ...results.filter((r) => !local.some((l) => samePlace(l, r)))]
  const suggestion = byId(SUGGESTED)
  const row = (p: Place, note: string) => (
    <button
      key={p.id}
      type="button"
      onClick={() => onSelect(p)}
      {...stylex.props(styles.row, sel?.id === p.id && styles.rowOn)}
    >
      <span {...stylex.props(styles.badge, styles[p.category])}>
        <Sym name={GLYPH[p.category]} size={12} />
      </span>
      <span {...stylex.props(styles.lines)}>
        <span {...stylex.props(styles.clip)}>{p.name}</span>
        <span {...stylex.props(styles.note, styles.clip)}>{note}</span>
      </span>
    </button>
  )
  return (
    <>
      <div {...stylex.props(styles.top)}>
        <label {...stylex.props(styles.field)}>
          <Sym name="search" size={12} />
          <input
            type="search"
            value={query}
            placeholder="Search Duo Maps"
            aria-label="Search Maps"
            onChange={(e) => onQuery(e.target.value)}
            {...stylex.props(styles.input)}
          />
        </label>
        {!sheet && (
          <button type="button" aria-label="Hide sidebar" onClick={onCollapse} {...stylex.props(styles.ghost)}>
            <Sym name="sidebar" size={15} />
          </button>
        )}
      </div>
      <div {...stylex.props(styles.scroll)}>
        {q ? (
          <>
            {found.map((p) => row(p, p.kind))}
            {search.phase === 'searching' && <div {...stylex.props(styles.note, styles.searching)}>Searching…</div>}
            {search.phase === 'failed' && (
              // The only way out of a dead answer: tapping asks again.
              <button type="button" onClick={onRetry} {...stylex.props(styles.empty)}>
                Search isn’t available right now. Tap to retry.
              </button>
            )}
            {search.phase === 'results' && !found.length && (
              <div {...stylex.props(styles.empty)}>No results for “{query.trim()}”</div>
            )}
          </>
        ) : (
          <>
            {suggestion && (
              <>
                <div {...stylex.props(styles.section)}>Siri Suggestions</div>
                {row(suggestion, 'Recently viewed')}
              </>
            )}
            {recents.length > 0 && <div {...stylex.props(styles.section)}>Recents</div>}
            {recents.map(({ p, note }) => row(p, note))}
            {recents.length > 0 && (
              <button type="button" onClick={onClear} {...stylex.props(styles.link)}>
                Clear Recents
              </button>
            )}
          </>
        )}
      </div>
    </>
  )
}
