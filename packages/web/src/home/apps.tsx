// The apps, from two build-time sources (src/generated/catalog.ts): the curated catalog
// (published releases with icon, version, permissions and dates) and the shell's own
// home screen (every official app, working in the simulator or still a mockup, dated by
// the commits on its package). The home page shows a grid; /apps is the store front:
// a search field, expandable lanes, and every app opening in a sheet with its facts,
// version notes and a way into the simulator.
import * as stylex from '@stylexjs/stylex'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { animate, useReducedMotion } from 'motion/react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Roll } from '../blog/diagram'
import { type Reading, readingOf } from '../blog/reading'
import { known } from '../docs'
import { Collapse, Fold } from '../fold'
import { CATALOG, type CatalogApp, DEVELOPERS, SHELL } from '../generated/catalog'
import { type Block as MdBlock, parse, render } from '../markdown'
import { Segmented } from '../segmented'
import { color, ease, font, radius } from '../tokens.stylex'
import { Block, Cap, Headline, Lede, Reveal } from './parts'

const MID = '@media (max-width: 1068px)'
const SMALL = '@media (max-width: 734px)'

type Lane = CatalogApp['lane']
type Status = 'published' | 'working' | 'mockup'
type Layout = 'grid' | 'list'
type Perm = { name: string; label: string }
type Entry = {
  key: string
  /** Last segment of the app id, lowercase and dashed; unique across the catalog, so it is the /apps/<slug> address. */
  slug: string
  name: string
  icon: string
  author: string
  /** Key into DEVELOPERS, for published apps. */
  developer?: string
  status: Status
  version?: string
  permissions: Perm[]
  created?: string
  updated?: string
  release?: CatalogApp
  /** The home screen name the simulator opens on `/simulator?app=`; absent for apps the shell does not carry. */
  open?: string
  /** Raw CHANGELOG.md text from the app's source folder, when the repo carries one. */
  changelog?: string | null
}

const STATUS: Record<Status, { label: string; text: string }> = {
  published: { label: 'Published', text: 'In the catalog. Installs through the Store on any Duo.' },
  working: {
    label: 'Available',
    text: 'Ready to use in the simulator.'
  },
  mockup: { label: 'In development', text: 'A static screen with invented data while the real app is built.' }
}
const ORDER: Status[] = ['published', 'working', 'mockup']

/** What the simulator-only apps reach for. Baked into the shell, so nothing sandboxes them:
 *  this is what they actually use, not a grant the runtime enforces. */
const USES: Record<string, Perm[]> = {
  Camera: [{ name: 'camera', label: 'Camera' }],
  Safari: [
    { name: 'network', label: 'Network' },
    { name: 'clipboard-write', label: 'Write clipboard' }
  ]
}

const slugOf = (key: string) =>
  key
    .split('.')
    .at(-1)!
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')

const OFFICIAL: Entry[] = [
  ...SHELL.map((s): Entry => {
    const release = CATALOG.find((c) => c.lane === 'official' && c.name === s.name)
    const key = release?.id ?? s.name
    return {
      key,
      slug: slugOf(key),
      name: s.name,
      icon: release?.icon ?? s.icon,
      author: release?.author ?? 'Doan Labs',
      status: release ? 'published' : s.mock ? 'mockup' : 'working',
      version: release?.version,
      permissions: release?.permissions ?? USES[s.name] ?? [],
      created: release?.created ?? s.created,
      updated: release?.updated ?? s.updated,
      release,
      open: s.name,
      changelog: release?.changelog ?? s.changelog
    }
  }),
  ...CATALOG.filter((c) => c.lane === 'official' && !SHELL.some((s) => s.name === c.name)).map(fromRelease)
].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name))
/** Hand-picked: shown first in their lane with a Hot mark. */
const HOT = new Set(['com.mnismt.duo.flappyduo'])
const COMMUNITY: Entry[] = CATALOG.filter((c) => c.lane === 'community')
  .map(fromRelease)
  .sort((a, b) => Number(HOT.has(b.key)) - Number(HOT.has(a.key)))
function fromRelease(c: CatalogApp): Entry {
  return {
    key: c.id,
    slug: slugOf(c.id),
    name: c.name,
    icon: c.icon,
    author: (c.developer && DEVELOPERS[c.developer]?.name) || c.author,
    developer: c.developer ?? undefined,
    status: 'published',
    version: c.version,
    permissions: c.permissions,
    created: c.created,
    updated: c.updated,
    release: c,
    changelog: c.changelog
  }
}

const BY_SLUG = new Map([...OFFICIAL, ...COMMUNITY].map((e) => [e.slug, e]))
export const appForSlug = (slug: string) => BY_SLUG.get(slug)
const BY_NAME = new Map([...OFFICIAL, ...COMMUNITY].map((e) => [e.name, e]))
/** The changelog names apps as people see them; this finds the entry behind the name. */
export const appForName = (name: string) => BY_NAME.get(name)

type LaneInfo = { key: Lane; label: string; apps: Entry[] }
const LANES: LaneInfo[] = [
  {
    key: 'official',
    label: 'Official',
    apps: OFFICIAL
  },
  {
    key: 'community',
    label: 'Community',
    apps: COMMUNITY
  }
]
const date = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })

/** Changelogs name no files, so their links resolve against the repository root. */
const LOG_CTX = { from: 'CHANGELOG.md', known }
const VERSION = /^\d+\.\d+\.\d+/
/** CHANGELOG.md, cut at its version headings into one block list per release. */
function versionsOf(src: string): { version: string; blocks: MdBlock[] }[] {
  const out: { version: string; blocks: MdBlock[] }[] = []
  for (const b of parse(src)) {
    if (b.t === 'h' && VERSION.test(b.text)) out.push({ version: b.text.match(VERSION)![0], blocks: [] })
    else out.at(-1)?.blocks.push(b)
  }
  return out
}

export function Apps() {
  return (
    <Block labelledBy="apps-title">
      <Cap>06 · The apps</Cap>
      <Headline id="apps-title" lines={['Apps that use', 'both displays.']} />
      <Lede>
        Official apps ship in the simulator and publish to the Duo catalog; community apps arrive as pull requests.
        Every one is MIT licensed and installs through the Store.
      </Lede>
      <Shelf apps={OFFICIAL.filter((a) => a.status !== 'mockup').slice(0, 6)} layout="grid" />
    </Block>
  )
}

/** The /apps store front: a search field, a lane filter, a layout switch, and one expandable section per lane. */
export function Browser() {
  const [lane, setLane] = useState<Lane | 'all'>('all')
  const [layout, setLayout] = useState<Layout>('grid')
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const lanes = LANES.map((l) => ({
    ...l,
    apps: l.apps.filter(
      (a) =>
        !q || a.name.toLowerCase().includes(q) || a.author.toLowerCase().includes(q) || (a.version ?? '').includes(q)
    )
  }))
  const shown = lanes.filter((l) => lane === 'all' || l.key === lane)
  const total = LANES.reduce((n, l) => n + l.apps.length, 0)
  const found = shown.reduce((n, l) => n + l.apps.length, 0)
  return (
    <>
      <div {...stylex.props(styles.bar)}>
        <div {...stylex.props(styles.search)}>
          <Glyph name="search" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps"
            aria-label="Search apps"
            {...stylex.props(styles.field)}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              {...stylex.props(styles.clear)}
            >
              <Glyph name="x" />
            </button>
          )}
        </div>
        <div {...stylex.props(styles.controls)}>
          <Segmented
            id="apps-lane"
            label="Lane"
            value={lane}
            onChange={(l) => setLane(l)}
            options={[
              { value: 'all' as const, label: 'All', count: total },
              ...LANES.map((l) => ({ value: l.key, label: l.label, count: l.apps.length }))
            ]}
          />
          <Segmented
            id="apps-layout"
            label="Layout"
            value={layout}
            onChange={(l) => setLayout(l)}
            options={[
              { value: 'grid' as const, label: 'Grid', icon: <Glyph name="grid" /> },
              { value: 'list' as const, label: 'List', icon: <Glyph name="list" /> }
            ]}
          />
        </div>
      </div>
      {q ? (
        <section aria-label="Search results" {...stylex.props(styles.results)}>
          <p {...stylex.props(styles.resultMeta)}>
            {found} {found === 1 ? 'result' : 'results'} for “{query.trim()}”
          </p>
          {found === 0 ? (
            <p {...stylex.props(styles.empty)}>No app matches that name. Try the developer, or a version.</p>
          ) : (
            <Shelf apps={shown.flatMap((l) => l.apps)} layout={layout} />
          )}
        </section>
      ) : (
        shown.map((l) => <LaneSection key={l.key} lane={l} layout={layout} />)
      )}
    </>
  )
}

/**
 * The chevron and label that fold a section. A button with `aria-expanded` inside the
 * heading rather than `<details>`: a closing `<details>` hides its content at once, so
 * it could only ever animate open.
 */
function Toggle({
  open,
  onToggle,
  center = false,
  children
}: {
  open: boolean
  onToggle: () => void
  /** Centre the row instead of sharing a baseline: an icon in it has no text baseline. */
  center?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      {...stylex.props(styles.toggle, center && styles.toggleCenter)}
    >
      <span {...stylex.props(styles.chevron, open && styles.chevronOpen)}>
        <Glyph name="chevron" />
      </span>
      {children}
    </button>
  )
}

/** One lane, folded away only when the visitor folds it. */
function LaneSection({ lane, layout }: { lane: LaneInfo; layout: Layout }) {
  const [open, setOpen] = useState(true)
  return (
    <section aria-label={lane.label} {...stylex.props(styles.lane)}>
      <div {...stylex.props(styles.laneTitle)}>
        <h2 {...stylex.props(styles.heading)}>
          <Toggle open={open} onToggle={() => setOpen((o) => !o)}>
            <span {...stylex.props(styles.laneLabel)}>{lane.label}</span>
            <span {...stylex.props(styles.count)}>{lane.apps.length}</span>
          </Toggle>
        </h2>
      </div>
      <Collapse open={open}>
        <LaneBody lane={lane} layout={layout} />
      </Collapse>
    </section>
  )
}

function LaneBody({ lane, layout }: { lane: LaneInfo; layout: Layout }) {
  return lane.apps.length === 0 ? (
    <p {...stylex.props(styles.empty)}>No {lane.label.toLowerCase()} apps are published yet.</p>
  ) : lane.key === 'community' ? (
    <Developers apps={lane.apps} layout={layout} />
  ) : layout === 'list' ? (
    <Shelf apps={lane.apps} layout="list" />
  ) : (
    <>
      <Shelf apps={lane.apps.filter((a) => a.status !== 'mockup')} layout="grid" />
      {lane.apps.some((a) => a.status === 'mockup') && (
        <Group status="mockup" apps={lane.apps.filter((a) => a.status === 'mockup')} />
      )}
    </>
  )
}

/** Community apps by developer, the most prolific first; each keeps the lane's Hot-first order. */
function byDeveloper(apps: readonly Entry[]): [string, Entry[]][] {
  const groups = Map.groupBy(apps, (a) => a.developer ?? a.author)
  return [...groups].sort((a, b) => b[1].length - a[1].length)
}

/** The community lane as one tab per developer, their icon, name and count on the tab and their apps below. */
function Developers({ apps, layout }: { apps: readonly Entry[]; layout: Layout }) {
  const groups = byDeveloper(apps)
  const [picked, setPicked] = useState(groups[0]![0])
  const [handle, mine] = groups.find(([h]) => h === picked) ?? groups[0]!
  const nameOf = (h: string, list: Entry[]) => DEVELOPERS[h]?.name ?? list[0]!.author
  const profile = DEVELOPERS[handle]
  const name = nameOf(handle, mine)
  // One way out: the website, else the GitHub profile, shown as the address it opens.
  const href = profile?.website ?? (profile?.github && `https://github.com/${profile.github}`)
  const where = href && `${new URL(href).host.replace(/^www\./, '')}${new URL(href).pathname.replace(/\/$/, '')}`
  return (
    <>
      <div {...stylex.props(styles.developerBar)}>
        <Segmented
          id="apps-developer"
          label="Developer"
          semantics="tablist"
          value={handle}
          onChange={setPicked}
          options={groups.map(([h, list]) => ({
            value: h,
            label: nameOf(h, list),
            icon: (
              <span {...stylex.props(styles.developerTab)}>
                {DEVELOPERS[h] && (
                  <img
                    src={DEVELOPERS[h].imageUrl}
                    alt=""
                    width={256}
                    height={256}
                    {...stylex.props(styles.developerIcon)}
                  />
                )}
                {nameOf(h, list)}
              </span>
            ),
            count: list.length
          }))}
        />
      </div>
      {/* Keyed by developer so the profile and the cards play their entrance again on every switch. */}
      <div key={handle} role="tabpanel" aria-labelledby={`apps-developer-${handle}`}>
        <div {...stylex.props(styles.profile)}>
          {profile && (
            <>
              {/* The avatar again, blurred to a wash of its own colours: every profile gets a tint without a colour field to maintain. */}
              <img src={profile.imageUrl} alt="" aria-hidden="true" {...stylex.props(styles.profileGlow)} />
              <img src={profile.imageUrl} alt="" width={256} height={256} {...stylex.props(styles.profileAvatar)} />
            </>
          )}
          <div {...stylex.props(styles.profileBody)}>
            <h3 {...stylex.props(styles.profileName)}>{name}</h3>
            {profile?.description && <p {...stylex.props(styles.profileText)}>{profile.description}</p>}
            <div {...stylex.props(styles.profileMeta)}>
              {href && (
                <a href={href} target="_blank" rel="noreferrer" {...stylex.props(styles.profileLink)}>
                  <Glyph name="network" />
                  {where}
                  <span {...stylex.props(styles.profileArrow)}>
                    <Glyph name="external" />
                  </span>
                </a>
              )}
              <span {...stylex.props(styles.count)}>
                {mine.length} {mine.length === 1 ? 'app' : 'apps'}
              </span>
            </div>
          </div>
        </div>
        <Shelf apps={mine} layout={layout} byline={false} />
      </div>
    </>
  )
}

/** One status group, folded away unless it is the published one. */
function Group({ status, apps }: { status: Status; apps: Entry[] }) {
  const [open, setOpen] = useState(status === 'published')
  return (
    <section aria-label={STATUS[status].label} {...stylex.props(styles.group)}>
      <div {...stylex.props(styles.groupTitle)}>
        <Toggle open={open} onToggle={() => setOpen((o) => !o)} center>
          <StatusChip status={status} />
          <span {...stylex.props(styles.groupText)}>{STATUS[status].text}</span>
          <span {...stylex.props(styles.count)}>{apps.length}</span>
        </Toggle>
      </div>
      <Collapse open={open}>
        <Shelf apps={apps} layout="grid" />
      </Collapse>
    </section>
  )
}

type ShelfProps = {
  apps: readonly Entry[]
  /** False under a developer's heading, where each card repeating the name is noise. */
  byline?: boolean
}

/** A shelf of apps; each card or row links to the app's /apps/<slug> sheet. */
export function Shelf({ apps, layout, byline = true }: ShelfProps & { layout: Layout }) {
  return layout === 'list' ? <List apps={apps} byline={byline} /> : <Grid apps={apps} byline={byline} />
}

function Grid({ apps, byline }: ShelfProps) {
  return (
    <ul {...stylex.props(styles.grid)}>
      {apps.map((a, i) => (
        <li key={a.key} {...stylex.props(styles.item)}>
          <Reveal delay={(i % 3) * 0.06}>
            <Link to="/apps/$slug" params={{ slug: a.slug }} resetScroll={false} {...stylex.props(styles.card)}>
              <img
                src={a.icon}
                alt=""
                width={256}
                height={256}
                loading="lazy"
                decoding="async"
                {...stylex.props(styles.icon)}
              />
              <span {...stylex.props(styles.cardBody)}>
                <span {...stylex.props(styles.name)}>
                  {a.name}
                  {HOT.has(a.key) && <span {...stylex.props(styles.hot)}>Hot</span>}
                </span>
                <span {...stylex.props(styles.meta)}>
                  {[
                    byline && a.author,
                    a.version && `v${a.version}`,
                    a.release && a.release.releases > 1 && `${a.release.releases} releases`,
                    a.status === 'mockup' && STATUS[a.status].label.toLowerCase()
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <StatusChip status={a.status} />
              </span>
            </Link>
          </Reveal>
        </li>
      ))}
    </ul>
  )
}

function List({ apps, byline }: ShelfProps) {
  return (
    <table {...stylex.props(styles.table)}>
      <thead>
        <tr>
          <th {...stylex.props(styles.th)}>App</th>
          <th {...stylex.props(styles.th)}>Status</th>
          <th {...stylex.props(styles.th)}>Version</th>
          <th {...stylex.props(styles.th)}>Permissions</th>
          <th {...stylex.props(styles.th)}>Created</th>
          <th {...stylex.props(styles.th)}>Updated</th>
        </tr>
      </thead>
      <tbody>
        {apps.map((a) => (
          <tr key={a.key} {...stylex.props(styles.tr)}>
            <td {...stylex.props(styles.td)}>
              <Link to="/apps/$slug" params={{ slug: a.slug }} resetScroll={false} {...stylex.props(styles.rowApp)}>
                <img
                  src={a.icon}
                  alt=""
                  width={256}
                  height={256}
                  loading="lazy"
                  decoding="async"
                  {...stylex.props(styles.iconSm)}
                />
                <span>
                  <span {...stylex.props(styles.rowName)}>
                    {a.name}
                    {HOT.has(a.key) && <span {...stylex.props(styles.hot)}>Hot</span>}
                  </span>
                  {byline && <span {...stylex.props(styles.rowMeta)}>{a.author}</span>}
                </span>
              </Link>
            </td>
            <td {...stylex.props(styles.td)}>
              <StatusChip status={a.status} />
            </td>
            <td {...stylex.props(styles.td, styles.mono)}>{a.version ?? '-'}</td>
            <td {...stylex.props(styles.td)}>
              <Permissions perms={a.permissions} />
            </td>
            <td {...stylex.props(styles.td, styles.mono)}>{a.created ? date(a.created) : '-'}</td>
            <td {...stylex.props(styles.td, styles.mono)}>{a.updated ? date(a.updated) : '-'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One app as a sheet, laid out the way the App Store lays one out: the icon and the
 *  Open capsule over a row of facts, the version-by-version notes out of its own
 *  CHANGELOG.md, the privacy card, and the source link at the bottom.
 *  A native dialog: Escape closes it, the backdrop is a click away, and the
 *  browser owns the scroll lock and the focus return. */
function Sheet({ entry, onClose, back }: { entry: Entry; onClose: () => void; back?: string }) {
  const ref = useRef<HTMLDialogElement | null>(null)
  // `close()` removes a dialog at once, so every way out plays the exit first and
  // closes on its `animationend`. Reduced motion shortens it to nothing in reset.css.
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    d.showModal()
    const root = document.documentElement.style
    const overflow = root.overflow
    root.overflow = 'hidden'
    // Escape would close natively; hold it for the exit like the other two ways out.
    const cancel = (e: Event) => {
      e.preventDefault()
      setLeaving(true)
    }
    d.addEventListener('cancel', cancel)
    d.addEventListener('close', onClose)
    return () => {
      root.overflow = overflow
      d.removeEventListener('cancel', cancel)
      d.removeEventListener('close', onClose)
    }
  }, [onClose])
  // From a post, the tab's reading record names it and says how far in the reader is; read after mount, since the server has no sessionStorage.
  const [read, setRead] = useState<Reading | null>(null)
  useEffect(() => setRead(back ? readingOf(back) : null), [back])
  const backdrop = (e: React.MouseEvent<HTMLDialogElement>) => {
    const d = ref.current
    if (!d) return
    // Framed, the dialog is a transparent column: a click on its own gaps is a click on the scrim.
    if (back && e.target === e.currentTarget) return setLeaving(true)
    const r = d.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) setLeaving(true)
  }
  const done = (e: React.AnimationEvent<HTMLDialogElement>) => {
    if (leaving && e.target === e.currentTarget && e.animationName === sheetOut) ref.current?.close()
  }
  // Every entry is either on the home screen or a catalog release.
  const search = entry.open ? { app: entry.open } : { app: 'App Store', arg: entry.release?.id }
  const log = entry.changelog ? versionsOf(entry.changelog) : []
  const facts: [string, string, string?][] = [
    [
      'Version',
      entry.version ? `v${entry.version}` : STATUS[entry.status].label,
      entry.release ? `${entry.release.releases} release${entry.release.releases === 1 ? '' : 's'}` : undefined
    ],
    ['Lane', entry.release ? (entry.release.lane === 'official' ? 'Official' : 'Community') : 'Official', entry.author],
    ['Licence', 'MIT', 'Open source'],
    [
      'Access',
      entry.permissions.length ? String(entry.permissions.length) : 'None',
      entry.permissions.length ? 'permissions' : 'Sandboxed'
    ],
    ['Updated', entry.updated ? date(entry.updated) : '-', entry.created ? `Created ${date(entry.created)}` : undefined]
  ]
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a native dialog already closes on Escape; this handler only measures whether the click landed on the backdrop.
    <dialog
      ref={ref}
      aria-labelledby="app-sheet-name"
      onClick={backdrop}
      onAnimationEnd={done}
      {...stylex.props(styles.dialog, !!back && styles.framed, leaving && styles.dialogOut)}
    >
      {back && (
        <button type="button" onClick={() => setLeaving(true)} {...stylex.props(styles.float, styles.back)}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M13 8H3.5M7.5 4l-4 4 4 4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Back to {read?.title ? <span {...stylex.props(styles.backTitle)}>{read.title}</span> : 'the blog'}
        </button>
      )}
      <div {...stylex.props(styles.sheet, !!back && styles.panel)}>
        <button type="button" aria-label="Close" onClick={() => setLeaving(true)} {...stylex.props(styles.close)}>
          <Glyph name="x" />
        </button>
        <div {...stylex.props(styles.sheetHead)}>
          <img src={entry.icon} alt="" width={1024} height={1024} {...stylex.props(styles.sheetIcon)} />
          <span {...stylex.props(styles.sheetInfo)}>
            <span id="app-sheet-name" {...stylex.props(styles.sheetName)}>
              {entry.name}
              {HOT.has(entry.key) && <span {...stylex.props(styles.hot)}>Hot</span>}
            </span>
            <span {...stylex.props(styles.sheetMeta)}>
              {entry.author} · <StatusChip status={entry.status} />
            </span>
          </span>
          <Link to="/simulator" search={search} {...stylex.props(styles.open)}>
            {entry.open ? 'Open' : 'Open in Store'}
          </Link>
        </div>
        <ul {...stylex.props(styles.facts)}>
          {facts.map(([k, v, s]) => (
            <li key={k} {...stylex.props(styles.fact)}>
              <span {...stylex.props(styles.factK)}>{k}</span>
              <span {...stylex.props(styles.factV)}>{v}</span>
              {s && <span {...stylex.props(styles.factS)}>{s}</span>}
            </li>
          ))}
        </ul>
        {log.length > 0 && (
          <section aria-label="Version history" {...stylex.props(styles.logs)}>
            <h4 {...stylex.props(styles.sheetTitle)}>Version history</h4>
            {log.map((v, i) => (
              <Release key={v.version} version={v.version} blocks={v.blocks} latest={i === 0} />
            ))}
          </section>
        )}
        <h4 {...stylex.props(styles.sheetTitle)}>App privacy</h4>
        <div {...stylex.props(styles.privacy)}>
          <span {...stylex.props(styles.privacyGlyph)}>
            <Glyph name="lock" />
          </span>
          <p {...stylex.props(styles.privacyText)}>
            <strong {...stylex.props(styles.privacyTitle)}>
              {entry.permissions.length ? 'Device access' : 'No device access'}
            </strong>
            {entry.permissions.length
              ? 'This app asks for the following. Nothing leaves the device with it.'
              : 'This app runs in its own sandbox: no camera, microphone or embedded pages. Storage stays on this device.'}
          </p>
          <Permissions perms={entry.permissions} />
        </div>
        <p {...stylex.props(styles.sheetFoot)}>
          {entry.release && (
            <>
              <a href={entry.release.repo} {...stylex.props(styles.metaLink)}>
                Source
              </a>
              {' · '}
              <span {...stylex.props(styles.mono)}>{entry.release.id}</span>
            </>
          )}
        </p>
      </div>
      {back && read && read.ms > 0 && <Receipt read={read} onBack={() => setLeaving(true)} />}
    </dialog>
  )
}

const clock = (sec: number) => {
  const s = Math.round(sec)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

const QUIPS: [number, string][] = [
  [0.15, 'Barely started. The good part is further down.'],
  [0.5, 'A fair way in. Plenty left to play with.'],
  [0.9, 'Past halfway. The dock is still waiting for you.'],
  [1.01, 'Read to the end. Thank you for that.']
]

/** The reader's place in the post they came from: a ring for how far, the time spent, and the way back. */
function Receipt({ read, onBack }: { read: Reading; onBack: () => void }) {
  const still = useReducedMotion()
  const target = Math.round(read.pct * 100)
  // The ring and its number fill up from zero as the card lands; the time here then ticks on.
  const [pct, setPct] = useState(still ? target : 0)
  const [here, setHere] = useState(0)
  useEffect(() => {
    if (still) return
    const run = animate(0, target, {
      duration: 0.9,
      delay: 0.25,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setPct(Math.round(v))
    })
    return () => run.stop()
  }, [target, still])
  useEffect(() => {
    const id = window.setInterval(() => setHere((h) => h + 1), 1000)
    return () => window.clearInterval(id)
  }, [])
  const C = 2 * Math.PI * 15
  return (
    <div {...stylex.props(styles.float, styles.receipt)}>
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" {...stylex.props(styles.ring)}>
        <circle cx="20" cy="20" r="15" fill="none" strokeWidth="4" {...stylex.props(styles.ringTrack)} />
        <circle
          cx="20"
          cy="20"
          r="15"
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${(C * pct) / 100} ${C}`}
          transform="rotate(-90 20 20)"
          {...stylex.props(styles.ringFill)}
        />
      </svg>
      <span {...stylex.props(styles.receiptText)}>
        <strong {...stylex.props(styles.receiptHead)}>
          {pct}% read · {clock(read.ms / 1000)} on the post · <Roll text={clock(here)} /> here
        </strong>
        <span>{QUIPS.find(([at]) => read.pct < at)?.[1]}</span>
      </span>
      <button type="button" onClick={onBack} {...stylex.props(styles.keep)}>
        Keep reading
      </button>
    </div>
  )
}

/** One changelog entry, folded so the sheet stays short; the latest release starts open. */
function Release({ version, blocks, latest }: { version: string; blocks: MdBlock[]; latest: boolean }) {
  return (
    <Fold
      head={
        <>
          <span {...stylex.props(styles.releaseVersion)}>{version}</span>
          {latest && <span {...stylex.props(styles.latest)}>Latest</span>}
        </>
      }
    >
      {render(blocks, LOG_CTX)}
    </Fold>
  )
}

/** The sheet behind /apps/<slug>: the route names the app, the dialog closes by navigating back to the catalog. */
export function AppSheet({ slug, from }: { slug: string; from?: string }) {
  const navigate = useNavigate()
  const { history } = useRouter()
  const entry = appForSlug(slug)
  // From a post, closing goes back to it: through history when it is there, so
  // the post keeps its scroll; by address when the link was opened cold.
  const close = useCallback(() => {
    if (!from) navigate({ to: '/apps', resetScroll: false })
    else if (history.canGoBack()) history.back()
    else navigate({ to: '/blog/$slug', params: { slug: from } })
  }, [navigate, history, from])
  useEffect(() => {
    if (!entry) navigate({ to: '/apps', replace: true })
  }, [entry, navigate])
  return entry ? <Sheet entry={entry} onClose={close} back={from} /> : null
}

function StatusChip({ status }: { status: Status }) {
  return (
    <span {...stylex.props(styles.chip, styles[status])}>
      <Glyph name={status} />
      {STATUS[status].label}
    </span>
  )
}

function Permissions({ perms }: { perms: readonly Perm[] }) {
  return (
    <ul {...stylex.props(styles.chips)} aria-label="Permissions">
      {perms.length === 0 ? (
        <li {...stylex.props(styles.chip, styles.chipNone)}>
          <Glyph name="none" />
          No permissions
        </li>
      ) : (
        perms.map((p) => (
          <li key={p.name} {...stylex.props(styles.chip)} title={p.name}>
            <Glyph name={p.name} />
            {p.label}
          </li>
        ))
      )}
    </ul>
  )
}

/** 14 px line glyphs: the permission set from packages/sdk/permissions.ts, the statuses and the store's controls. */
function Glyph({ name }: { name: string }) {
  const d = GLYPHS[name] ?? GLYPHS.none!
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" {...stylex.props(styles.glyph)}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
const GLYPHS: Record<string, string> = {
  geolocation:
    'M8 14.5s-4.5-4.2-4.5-8A4.5 4.5 0 0 1 12.5 6.5c0 3.8-4.5 8-4.5 8zM8 8.2a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z',
  'clipboard-read':
    'M5.5 3H4a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-1.5M5.5 2h5v2h-5zM5.5 8h5M5.5 10.5h3',
  'clipboard-write':
    'M5.5 3H4a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-1.5M5.5 2h5v2h-5zM6 11l4.5-4.5 1 1L7 12H6z',
  photos:
    'M2.5 4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1zM3 11l3-3 2 2 2-2 3 3M10.5 6.5a.7.7 0 1 0 0-1.4.7.7 0 0 0 0 1.4z',
  camera:
    'M2.5 5.8a1 1 0 0 1 1-1h1.6l1-1.6h3.8l1 1.6h1.6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1zM8 11.2a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  microphone:
    'M8 2.2a1.8 1.8 0 0 1 1.8 1.8v3.6a1.8 1.8 0 0 1-3.6 0V4A1.8 1.8 0 0 1 8 2.2zM4.2 7.6a3.8 3.8 0 0 0 7.6 0M8 11.4v2.2M6 13.6h4',
  network:
    'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM2.3 8h11.4M8 2c1.5 1.7 2.3 3.7 2.3 6S9.5 12.3 8 14C6.5 12.3 5.7 10.3 5.7 8S6.5 3.7 8 2z',
  none: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM3.8 3.8l8.4 8.4',
  published: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM5.2 8.2l1.9 1.9 3.7-3.9',
  working: 'M3 4.5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM6 13.5h4M8 11.5v2',
  mockup: 'M3.5 3.5h9v9h-9zM3.5 6.5h9M6.5 6.5v6',
  lock: 'M4 7.2h8V13H4zM5.7 7.2V5.4a2.3 2.3 0 0 1 4.6 0v1.8',
  search: 'M7 12.3A5.3 5.3 0 1 0 7 1.7a5.3 5.3 0 0 0 0 10.6zM11.2 11.2L15 15',
  x: 'M4 4l8 8M12 4l-8 8',
  grid: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5V7H9zM2.5 9H7v4.5H2.5zM9 9h4.5v4.5H9z',
  list: 'M5 3.5h8.5M5 8h8.5M5 12.5h8.5M2.5 3.5h.01M2.5 8h.01M2.5 12.5h.01',
  chevron: 'M6 4l4 4-4 4',
  external: 'M9.5 2.5h4v4M13.5 2.5L7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3'
}

const sheetIn = stylex.keyframes({
  from: { opacity: 0, transform: 'translateY(16px) scale(0.97)' },
  to: { opacity: 1, transform: 'translateY(0) scale(1)' }
})
const fadeIn = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } })
/** The way in, reversed and quicker: leaving should never hold the page up. */
const sheetOut = stylex.keyframes({
  from: { opacity: 1, transform: 'translateY(0) scale(1)' },
  to: { opacity: 0, transform: 'translateY(12px) scale(0.97)' }
})
const fadeOut = stylex.keyframes({ from: { opacity: 1 }, to: { opacity: 0 } })
const rise = stylex.keyframes({
  from: { opacity: 0, transform: 'translateY(6px)' },
  to: { opacity: 1, transform: 'translateY(0)' }
})

const styles = stylex.create({
  bar: {
    marginTop: '48px',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '12px'
  },
  search: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexGrow: 1,
    minWidth: '220px',
    height: '38px',
    paddingLeft: '14px',
    paddingRight: '8px',
    borderRadius: radius.pill,
    backgroundColor: color.well,
    color: color.text3,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: { default: 'transparent', ':focus-within': color.borderStrong }
  },
  field: {
    flexGrow: 1,
    minWidth: 0,
    height: '100%',
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: color.text,
    fontFamily: font.sans,
    fontSize: '15px',
    outlineStyle: 'none',
    '::placeholder': { color: color.text3 },
    '::-webkit-search-cancel-button': { display: 'none' }
  },
  clear: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 0,
    borderWidth: 0,
    borderRadius: radius.pill,
    backgroundColor: { default: 'transparent', ':hover': color.grayBg },
    color: color.text3,
    cursor: 'pointer'
  },
  controls: { display: 'flex', flexWrap: 'wrap', gap: '12px' },
  results: { marginTop: '32px' },
  resultMeta: { margin: 0, fontFamily: font.mono, fontSize: '13px', color: color.text3 },
  count: { fontFamily: font.mono, fontSize: '12px', color: color.text3 },
  lane: { marginTop: '56px' },
  laneTitle: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '10px' },
  heading: { margin: 0, fontSize: 'inherit', fontWeight: 'inherit' },
  toggle: {
    margin: 0,
    padding: 0,
    display: 'inline-flex',
    alignItems: 'baseline',
    gap: '10px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'inherit',
    font: 'inherit',
    textAlign: 'start',
    cursor: 'pointer',
    borderRadius: radius.sm,
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '4px'
  },
  toggleCenter: { alignItems: 'center' },
  laneLabel: {
    margin: 0,
    fontFamily: font.display,
    fontSize: '28px',
    fontWeight: 600,
    letterSpacing: '-0.02em',
    color: color.text
  },
  group: { marginTop: '32px' },
  groupTitle: {
    margin: 0,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '10px',
    fontFamily: font.sans,
    fontSize: '14px',
    fontWeight: 400
  },
  developerBar: { marginTop: '20px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' },
  developerTab: { display: 'inline-flex', alignItems: 'center', gap: '8px' },
  developerIcon: { width: '20px', height: '20px', flexShrink: 0, borderRadius: radius.pill },
  // The tab's header card. Isolated so the glow's negative z-index sorts inside the card, not under the page.
  profile: {
    position: 'relative',
    isolation: 'isolate',
    overflow: 'hidden',
    marginTop: '20px',
    display: 'flex',
    flexDirection: { default: 'row', [SMALL]: 'column' },
    alignItems: { default: 'center', [SMALL]: 'flex-start' },
    gap: '22px',
    paddingTop: '26px',
    paddingBottom: '26px',
    paddingLeft: { default: '28px', [SMALL]: '20px' },
    paddingRight: { default: '28px', [SMALL]: '20px' },
    borderRadius: '20px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: color.border,
    backgroundColor: color.surface,
    animationName: rise,
    animationDuration: '0.4s',
    animationTimingFunction: ease.out
  },
  profileGlow: {
    position: 'absolute',
    zIndex: -1,
    top: '-60%',
    left: '-12%',
    width: '80%',
    height: '220%',
    objectFit: 'cover',
    filter: 'blur(72px) saturate(1.5)',
    // The blur alone stops at the image's edge in a visible wall; the mask lets it thin out to nothing.
    maskImage: 'linear-gradient(to right, black 20%, transparent 90%)',
    WebkitMaskImage: 'linear-gradient(to right, black 20%, transparent 90%)',
    opacity: 0.3,
    pointerEvents: 'none'
  },
  profileAvatar: {
    width: '72px',
    height: '72px',
    flexShrink: 0,
    borderRadius: radius.pill,
    backgroundColor: color.well,
    boxShadow: color.shadow,
    outlineWidth: '1px',
    outlineStyle: 'solid',
    outlineColor: color.border,
    outlineOffset: '-1px'
  },
  profileBody: { display: 'flex', minWidth: 0, flexDirection: 'column', alignItems: 'flex-start' },
  profileName: {
    margin: 0,
    fontFamily: font.display,
    fontSize: '24px',
    fontWeight: 600,
    letterSpacing: '-0.02em',
    lineHeight: 1.15,
    color: color.text
  },
  profileText: {
    marginTop: '6px',
    marginBottom: 0,
    maxWidth: '60ch',
    fontSize: '15px',
    lineHeight: 1.5,
    color: color.text2
  },
  profileMeta: { marginTop: '14px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' },
  profileLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '7px',
    height: '30px',
    paddingLeft: '11px',
    paddingRight: '11px',
    borderRadius: radius.pill,
    backgroundColor: { default: color.well, ':hover': color.grayBg },
    color: color.text,
    fontFamily: font.sans,
    fontSize: '13px',
    fontWeight: 500,
    textDecorationLine: 'none',
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '2px',
    transitionProperty: 'background-color',
    transitionDuration: '0.18s',
    transitionTimingFunction: ease.out
  },
  profileArrow: { display: 'inline-flex', color: color.text3 },
  chevron: {
    display: 'inline-flex',
    alignSelf: 'center',
    color: color.text3,
    transitionProperty: 'transform',
    transitionDuration: '0.25s',
    transitionTimingFunction: ease.out
  },
  chevronOpen: { transform: 'rotate(90deg)' },
  groupText: { color: color.text2 },
  empty: {
    marginTop: '20px',
    marginBottom: 0,
    padding: '24px',
    borderRadius: '16px',
    borderWidth: '1px',
    borderStyle: 'dashed',
    borderColor: color.border,
    fontSize: '15px',
    color: color.text3
  },
  grid: {
    listStyleType: 'none',
    margin: 0,
    marginTop: '16px',
    padding: 0,
    display: 'grid',
    gridTemplateColumns: {
      default: 'repeat(3, minmax(0, 1fr))',
      [MID]: 'repeat(2, minmax(0, 1fr))',
      [SMALL]: 'minmax(0, 1fr)'
    },
    gap: '16px'
  },
  item: { display: 'block' },
  card: {
    display: 'flex',
    width: '100%',
    alignItems: 'flex-start',
    gap: '16px',
    padding: '18px',
    borderRadius: '20px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: { default: color.border, ':hover': color.borderStrong },
    backgroundColor: color.surface,
    minHeight: '100%',
    fontFamily: font.sans,
    textAlign: 'left',
    color: color.text,
    textDecorationLine: 'none',
    cursor: 'pointer',
    // The card lifts under the pointer rather than only changing colour on contact.
    transform: { default: 'translateY(0)', ':hover': 'translateY(-2px)' },
    transitionProperty: 'transform, border-color, outline-color',
    transitionDuration: '0.25s',
    transitionTimingFunction: ease.out,
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '2px'
  },
  cardBody: { display: 'flex', minWidth: 0, flexGrow: 1, flexDirection: 'column', alignItems: 'flex-start' },
  icon: { width: '56px', height: '56px', flexShrink: 0, borderRadius: '13px' },
  iconSm: { width: '36px', height: '36px', flexShrink: 0, borderRadius: '8px' },
  name: {
    fontFamily: font.display,
    fontSize: '19px',
    fontWeight: 600,
    letterSpacing: '-0.02em',
    lineHeight: 1.2,
    color: color.text
  },
  hot: {
    marginLeft: '8px',
    verticalAlign: 'middle',
    paddingTop: '3px',
    paddingBottom: '3px',
    paddingLeft: '7px',
    paddingRight: '7px',
    borderRadius: '999px',
    backgroundColor: color.redBg,
    color: color.red,
    fontFamily: font.sans,
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase'
  },
  meta: { marginTop: '3px', fontSize: '14px', lineHeight: 1.5, color: color.text2 },
  metaLink: { color: 'inherit', textDecorationLine: 'underline', textUnderlineOffset: '3px' },
  chips: {
    listStyleType: 'none',
    margin: 0,
    marginTop: '10px',
    padding: 0,
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px'
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontFamily: font.sans,
    fontSize: '13px',
    lineHeight: 1,
    marginTop: '8px',
    paddingTop: '6px',
    paddingBottom: '6px',
    paddingLeft: '9px',
    paddingRight: '11px',
    borderRadius: '999px',
    backgroundColor: color.well,
    color: color.text,
    whiteSpace: 'nowrap'
  },
  chipNone: { color: color.text3 },
  published: { color: color.green },
  working: { color: color.text },
  mockup: { color: color.orange },
  glyph: { flexShrink: 0 },
  table: { width: '100%', marginTop: '20px', borderCollapse: 'collapse', fontSize: '15px' },
  th: {
    textAlign: 'left',
    paddingTop: '10px',
    paddingBottom: '10px',
    paddingLeft: '12px',
    paddingRight: '12px',
    fontFamily: font.mono,
    fontSize: '12px',
    fontWeight: 500,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: color.text3,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: color.border
  },
  tr: {
    backgroundColor: { default: 'transparent', ':hover': color.well },
    transitionProperty: 'background-color',
    transitionDuration: '0.15s',
    transitionTimingFunction: ease.out
  },
  td: {
    paddingTop: '12px',
    paddingBottom: '12px',
    paddingLeft: '12px',
    paddingRight: '12px',
    verticalAlign: 'middle',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: color.border,
    color: color.text
  },
  mono: { fontFamily: font.mono, fontSize: '13px', color: color.text2, whiteSpace: 'nowrap' },
  rowApp: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    fontFamily: font.sans,
    textAlign: 'left',
    color: color.text,
    textDecorationLine: 'none',
    cursor: 'pointer',
    borderRadius: radius.sm,
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '2px'
  },
  rowName: { display: 'block', color: color.text, fontWeight: 600, fontSize: '15px' },
  rowMeta: { display: 'block', marginTop: '2px', fontSize: '13px', color: color.text3 },
  // The sheet: a native dialog, so the browser owns the top layer, the scroll
  // lock, the Escape key and the focus return. The backdrop click is handled
  // with a rect check in the component.
  dialog: {
    margin: 'auto',
    width: 'min(680px, calc(100vw - 40px))',
    maxHeight: 'calc(100dvh - 80px)',
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.lg,
    backgroundColor: color.surface,
    color: color.text,
    boxShadow: color.shadow,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    animationName: sheetIn,
    animationDuration: '0.32s',
    animationTimingFunction: ease.out,
    '::backdrop': {
      backgroundColor: color.scrim,
      animationName: fadeIn,
      animationDuration: '0.25s',
      animationTimingFunction: ease.out
    }
  },
  // `forwards` holds the last frame until `close()` lands, so nothing flashes back in between.
  dialogOut: {
    animationName: sheetOut,
    animationDuration: '0.2s',
    animationTimingFunction: ease.inOut,
    animationFillMode: 'forwards',
    pointerEvents: 'none',
    '::backdrop': {
      animationName: fadeOut,
      animationDuration: '0.2s',
      animationTimingFunction: ease.inOut,
      animationFillMode: 'forwards'
    }
  },
  sheet: {
    position: 'relative',
    paddingTop: '28px',
    paddingBottom: '28px',
    paddingLeft: { default: '32px', [SMALL]: '20px' },
    paddingRight: { default: '32px', [SMALL]: '20px' },
    fontFamily: font.sans
  },
  close: {
    position: 'absolute',
    top: '16px',
    right: '16px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '32px',
    height: '32px',
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.pill,
    backgroundColor: { default: color.well, ':hover': color.grayBg },
    color: color.text2,
    cursor: 'pointer',
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '2px',
    transitionProperty: 'background-color',
    transitionDuration: '0.18s',
    transitionTimingFunction: ease.out
  },
  // Opened from a post, the dialog is a transparent column: the way back above
  // the sheet, the reader's place below it, both floating on the scrim.
  framed: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '12px',
    maxHeight: '100dvh',
    paddingTop: '20px',
    paddingBottom: '20px',
    backgroundColor: 'transparent',
    borderRadius: 0,
    boxShadow: 'none',
    overflowY: 'hidden'
  },
  panel: {
    alignSelf: 'stretch',
    flexShrink: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    backgroundColor: color.surface,
    borderRadius: radius.lg,
    boxShadow: color.shadow
  },
  float: {
    flexShrink: 0,
    backgroundColor: color.navBg,
    backdropFilter: 'blur(18px) saturate(1.6)',
    WebkitBackdropFilter: 'blur(18px) saturate(1.6)',
    boxShadow: color.thumbShadow,
    borderRadius: radius.pill
  },
  backTitle: { fontWeight: 600, color: color.text },
  receipt: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    maxWidth: '100%',
    paddingTop: '8px',
    paddingBottom: '8px',
    paddingLeft: '8px',
    paddingRight: '8px',
    fontFamily: font.sans,
    fontSize: '13px',
    color: color.text2
  },
  ring: { flexShrink: 0 },
  ringTrack: { stroke: color.grayBg },
  ringFill: { stroke: color.accent },
  receiptText: { display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.35 },
  receiptHead: { fontWeight: 600, color: color.text, fontVariantNumeric: 'tabular-nums' },
  keep: {
    flexShrink: 0,
    marginLeft: '4px',
    paddingTop: '8px',
    paddingBottom: '8px',
    paddingLeft: '14px',
    paddingRight: '14px',
    borderWidth: 0,
    borderRadius: radius.pill,
    backgroundColor: { default: color.accent, ':hover': color.accentHover },
    color: color.onAccent,
    fontFamily: font.sans,
    fontSize: '13px',
    fontWeight: 500,
    cursor: 'pointer',
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '2px'
  },
  back: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    paddingTop: '9px',
    paddingBottom: '9px',
    paddingLeft: '14px',
    paddingRight: '16px',
    borderWidth: 0,
    color: { default: color.text2, ':hover': color.text },
    fontFamily: font.sans,
    fontSize: '13px',
    fontWeight: 500,
    cursor: 'pointer',
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '2px',
    transitionProperty: 'background-color',
    transitionDuration: '0.18s',
    transitionTimingFunction: ease.out
  },
  sheetHead: { display: 'flex', alignItems: 'center', gap: '18px', flexWrap: 'wrap' },
  sheetIcon: { width: '88px', height: '88px', flexShrink: 0, borderRadius: '20px' },
  sheetInfo: { display: 'flex', minWidth: 0, flexGrow: 1, flexDirection: 'column', alignItems: 'flex-start' },
  sheetName: {
    fontFamily: font.display,
    fontSize: { default: '28px', [SMALL]: '24px' },
    fontWeight: 600,
    letterSpacing: '-0.02em',
    lineHeight: 1.15,
    color: color.text
  },
  sheetMeta: { marginTop: '4px', fontSize: '15px', color: color.text2 },
  open: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '40px',
    paddingLeft: '26px',
    paddingRight: '26px',
    borderRadius: radius.pill,
    backgroundColor: { default: color.accent, ':hover': color.accentHover },
    color: color.onAccent,
    fontFamily: font.sans,
    fontSize: '15px',
    fontWeight: 600,
    textDecoration: 'none',
    outlineColor: { default: 'transparent', ':focus-visible': color.ring },
    outlineStyle: 'solid',
    outlineWidth: '2px',
    outlineOffset: '3px',
    transitionProperty: 'background-color',
    transitionDuration: '0.18s',
    transitionTimingFunction: ease.out
  },
  facts: {
    listStyleType: 'none',
    margin: 0,
    marginTop: '24px',
    padding: 0,
    display: 'grid',
    gridTemplateColumns: { default: 'repeat(5, minmax(0, 1fr))', [SMALL]: 'repeat(2, minmax(0, 1fr))' },
    gap: '16px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: color.border,
    paddingTop: '18px'
  },
  fact: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 },
  factK: {
    fontFamily: font.mono,
    fontSize: '11px',
    fontWeight: 500,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    color: color.text3
  },
  factV: { fontSize: '15px', fontWeight: 600, color: color.text },
  factS: { fontSize: '12px', color: color.text3 },
  sheetTitle: {
    margin: 0,
    marginTop: '32px',
    fontFamily: font.display,
    fontSize: '19px',
    fontWeight: 600,
    letterSpacing: '-0.02em',
    color: color.text
  },
  logs: { marginTop: '4px' },
  releaseVersion: { fontFamily: font.mono, fontSize: '13px', fontWeight: 600, color: color.text },
  latest: {
    paddingTop: '2px',
    paddingBottom: '2px',
    paddingLeft: '7px',
    paddingRight: '7px',
    borderRadius: '999px',
    backgroundColor: color.accentSoft,
    color: color.accent,
    fontFamily: font.sans,
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase'
  },
  privacy: {
    marginTop: '16px',
    padding: '18px',
    borderRadius: radius.md,
    backgroundColor: color.well,
    display: 'flex',
    alignItems: 'flex-start',
    gap: '14px',
    flexWrap: 'wrap'
  },
  privacyGlyph: { display: 'inline-flex', color: color.text2 },
  privacyText: { margin: 0, flexGrow: 1, minWidth: '220px', fontSize: '14px', lineHeight: 1.5, color: color.text2 },
  privacyTitle: { display: 'block', fontSize: '15px', fontWeight: 600, color: color.text },
  sheetFoot: { marginTop: '24px', marginBottom: 0, fontSize: '13px', color: color.text3 }
})
