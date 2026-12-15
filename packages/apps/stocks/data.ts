// Live market data. The watchlist lives in os.storage so both displays'
// copies and a reload read the same state; the fetch caches stay in the
// document. Sources are the free, CORS-open feeds verified for this app: CNBC
// quotes and RSS, stockanalysis.com daily history and symbol search, Coinbase
// candles for crypto intraday. The parked copy starts nothing: the fetch
// hooks take a `live` flag and the pump only the live copy starts, so the
// second document copy draws the same stores without network or timers.

import { cell } from '@doan-labs/duo-uikit/kv.ts'
import { useEffect, useSyncExternalStore } from 'react'
import { dataOf, type Fetch, type FetchEvent, fetchedAt, idle, next } from './fetch-machine.ts'

export type Kind = 'equity' | 'etf' | 'index' | 'crypto'
export type Item = { sym: string; cnbc: string; kind: Kind; coinbase?: string; name: string }
export type Point = { t: number; c: number }
export type Headline = { title: string; url: string; when: number }
export type Quote = {
  px: number
  chg: number
  chgPct: number
  name: string
  exch: string
  cur: string
  /** REG_MKT, PRE_MKT, POST_MKT or CLOSED, as CNBC reports it. */
  status: string
  /** Pre- or post-market print, present while the main session is closed. */
  ext?: { px: number; chg: number; chgPct: number; when: string }
  stats: Record<StatKey, number | undefined>
}
export type StatKey =
  | 'open'
  | 'high'
  | 'low'
  | 'prev'
  | 'vol'
  | 'avg'
  | 'cap'
  | 'pe'
  | 'eps'
  | 'beta'
  | 'div'
  | 'hi52'
  | 'lo52'

export const RANGES: Record<Kind, string[]> = {
  equity: ['1W', '1M', '3M', '6M', '1Y', '5Y', 'All'],
  etf: ['1W', '1M', '3M', '6M', '1Y', '5Y', 'All'],
  crypto: ['1D', '1W', '1M', '3M', '6M', '1Y'],
  // CNBC carries index quotes but no free history feed does, so index rows are
  // quote only: an honest blank beats a fabricated line.
  index: []
}

const DAYS: Record<string, number> = {
  '1D': 1,
  '1W': 7,
  '1M': 31,
  '3M': 93,
  '6M': 186,
  '1Y': 366,
  '5Y': 1830,
  '10Y': 3660
}
/** Coinbase candle granularity per range, seconds. 300 candles per fetch is the API cap. */
const CANDLES: Record<string, number> = { '1D': 3600, '1W': 3600, '1M': 21600, '3M': 21600, '6M': 86400, '1Y': 86400 }

const QUOTE_TTL = 25_000
const SPARK_TTL = 600_000
const HIST_TTL = 600_000
const NEWS_TTL = 900_000

const item = (sym: string, kind: Kind, name = ''): Item => ({
  sym,
  cnbc: sym,
  kind,
  name,
  ...(kind === 'crypto' ? { cnbc: `${sym.split('-')[0]}.CM=`, coinbase: sym } : {})
})

const DEFAULTS: Item[] = [
  item('AAPL', 'equity'),
  item('MSFT', 'equity'),
  item('NVDA', 'equity'),
  item('GOOGL', 'equity'),
  item('AMZN', 'equity'),
  item('META', 'equity'),
  item('TSLA', 'equity'),
  item('SPY', 'etf'),
  item('QQQ', 'etf'),
  item('BTC-USD', 'crypto'),
  item('ETH-USD', 'crypto'),
  item('.SPX', 'index'),
  item('.DJI', 'index'),
  item('.IXIC', 'index')
]

// -- shared state -------------------------------------------------------------

// `items` is the watchlist; `viewing` is the symbol in the detail pane. The
// real app shows any searched symbol's detail without following it, so the
// pane is not limited to list members.
type Store = { items: Item[]; viewing: Item }
const KEY = 'duo.stocks.v1'
const KINDS: Kind[] = ['equity', 'etf', 'index', 'crypto']

const isItem = (v: Item) => typeof v?.sym === 'string' && typeof v.cnbc === 'string' && KINDS.includes(v.kind)

function read(raw: string | null): Store {
  try {
    const s = JSON.parse(raw || 'null')
    if (s && Array.isArray(s.items) && s.items.every(isItem)) {
      const viewing = isItem(s.viewing) ? s.viewing : (s.items[0] ?? DEFAULTS[0]!)
      return { items: s.items, viewing }
    }
  } catch {
    /* A blocked storage area still allows a session. */
  }
  return { items: DEFAULTS, viewing: DEFAULTS[0]! }
}

const storeCell = cell<Store>('storage', KEY, read(null))
const getStore = () => {
  const s = storeCell.get()
  return Array.isArray(s?.items) && s.items.every(isItem) ? s : read(null)
}
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const update = (patch: Partial<Store>) => {
  storeCell.set({ ...getStore(), ...patch })
  emit()
}

export const useStore = () => useSyncExternalStore(storeCell.subscribe, getStore)
export function select(v: Item) {
  if (getStore().viewing.sym !== v.sym) {
    update({ viewing: v })
    void refreshQuotes()
  }
}
export function follow(candidate: Item) {
  update({
    items: getStore().items.some((v) => v.sym === candidate.sym) ? getStore().items : [...getStore().items, candidate],
    viewing: candidate
  })
  void spark(candidate)
  void refreshQuotes()
}
export function unfollow(sym: string) {
  update({ items: getStore().items.filter((v) => v.sym !== sym) })
}

// -- caches --------------------------------------------------------------------

// Each entry is a Fetch (fetch-machine.ts): idle | loading | ready | failed.
// An absent key reads as idle, so a first render never sees a missing entry.
const quotes = new Map<string, Fetch<Quote>>()
const sparks = new Map<string, Fetch<Point[]>>()
const hists = new Map<string, Fetch<Point[]>>()
const newsCache = new Map<string, Fetch<Headline[]>>()
const NEWS = 'news'
const stale = (entry: Fetch<unknown>, ttl: number) => {
  const at = fetchedAt(entry)
  return at === undefined || Date.now() - at > ttl
}

let requests = 0
function send<T>(cache: Map<string, Fetch<T>>, key: string, event: FetchEvent<T>) {
  const prior = cache.get(key) ?? idle
  const state = next(prior, event)
  if (state === prior) return
  cache.set(key, state)
  emit()
}

/**
 * Claims the entry for a new request when it is stale and none is in flight,
 * and returns that request's id, or 0 when there is nothing to do. Ids are
 * what lets `send` drop a result that is no longer the one being waited for.
 */
function begin<T>(cache: Map<string, Fetch<T>>, key: string, ttl: number) {
  const prior = cache.get(key) ?? idle
  if (prior.kind === 'loading' || !stale(prior, ttl)) return 0
  const id = ++requests
  send(cache, key, { type: 'start', id })
  return id
}

export const useQuote = (sym: string) => useSyncExternalStore(subscribe, () => quotes.get(sym) ?? idle)
export const useSpark = (v: Item | undefined, live: boolean) => {
  const entry = useSyncExternalStore(subscribe, () => (v ? sparks.get(v.sym) : undefined) ?? idle)
  useEffect(() => {
    if (v && live) void spark(v)
  }, [v, live])
  return entry
}
export const useNews = () => useSyncExternalStore(subscribe, () => newsCache.get(NEWS) ?? idle)

const SUFFIX_SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }

/** CNBC mixes plain numbers and pre-scaled strings ("45.84M", "4.902T"). */
const num = (value: unknown): number | undefined => {
  const text = String(value ?? '').replace(/,/g, '')
  const n = Number.parseFloat(text)
  if (!Number.isFinite(n)) return undefined
  return n * (SUFFIX_SCALE[text.slice(-1).toUpperCase()] ?? 1)
}

// -- CNBC quotes ---------------------------------------------------------------

type Raw = Record<string, string | undefined> & { code: number; ExtendedMktQuote?: Record<string, string> }

const parseQuote = (q: Raw): Quote | null => {
  const px = num(q.last)
  if (px == null) return null
  const ext = q.ExtendedMktQuote
  return {
    px,
    chg: num(q.change) ?? 0,
    chgPct: num(q.change_pct) ?? 0,
    name: q.name || '',
    exch: q.exchange || '',
    cur: q.currencyCode || 'USD',
    status: q.curmktstatus || 'REG_MKT',
    ext: ext
      ? {
          px: num(ext.last) ?? px,
          chg: num(ext.change) ?? 0,
          chgPct: num(ext.change_pct) ?? 0,
          when: ext.last_timedate || ''
        }
      : undefined,
    stats: {
      open: num(q.open),
      high: num(q.high),
      low: num(q.low),
      prev: num(q.previous_day_closing),
      vol: num(q.volume),
      avg: num(q.tendayavgvol),
      // `mktcap` is often null; the scaled string lives in `mktcapView`.
      cap: num(q.mktcap) ?? num(q.mktcapView),
      pe: num(q.pe),
      eps: num(q.eps),
      beta: num(q.beta),
      div: num(q.dividendyield),
      hi52: num(q.yrhiprice),
      lo52: num(q.yrloprice)
    }
  }
}

const QUOTE_URL = (list: string[]) =>
  `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(list.join('|'))}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`

async function refreshQuotes() {
  const seen = new Map<string, Item>()
  for (const v of [...getStore().items, getStore().viewing]) if (!seen.has(v.sym)) seen.set(v.sym, v)
  // Each symbol is claimed on its own, so a symbol picked while a batch is in
  // flight starts its own request now instead of waiting for the next poll.
  const ids = new Map<string, number>()
  for (const v of seen.values()) {
    const id = begin(quotes, v.sym, QUOTE_TTL)
    if (id) ids.set(v.sym, id)
  }
  const due = [...seen.values()].filter((v) => ids.has(v.sym))
  if (!due.length) return
  try {
    for (let i = 0; i < due.length; i += 20) {
      const chunk = due.slice(i, i + 20)
      const response = await fetch(QUOTE_URL(chunk.map((v) => v.cnbc)), {
        credentials: 'omit',
        signal: AbortSignal.timeout(15000)
      })
      if (!response.ok) throw new Error('Quote service unavailable')
      const body = await response.json()
      const rows: Raw[] = body?.FormattedQuoteResult?.FormattedQuote ?? []
      for (const v of chunk) {
        const row = rows.find((r) => r.symbol === v.cnbc)
        const quote = row && row.code === 0 ? parseQuote(row) : null
        const id = ids.get(v.sym)!
        if (quote) {
          if (!v.name && quote.name) updateItem(v.sym, { name: quote.name })
          send(quotes, v.sym, { type: 'done', id, data: quote, at: Date.now() })
        } else {
          send(quotes, v.sym, { type: 'fail', id, error: 'Symbol not found' })
        }
      }
    }
  } catch {
    // Symbols a finished chunk already settled ignore this: their id is spent.
    for (const v of due)
      send(quotes, v.sym, {
        type: 'fail',
        id: ids.get(v.sym)!,
        error: 'Unable to update quotes. Check your connection.'
      })
  }
}

function updateItem(sym: string, patch: Partial<Item>) {
  update({ items: getStore().items.map((v) => (v.sym === sym ? { ...v, ...patch } : v)) })
}

// -- history -------------------------------------------------------------------

const SA_BASE = 'https://api.stockanalysis.com/api/symbol'
const saKind = (kind: Kind) => (kind === 'etf' ? 'e' : 's')

/** The closing series a sparkline draws: three months of daily closes. */
async function spark(v: Item) {
  // Index rows are quote only (see RANGES), so they never fetch a series.
  if (v.kind === 'index') return
  const id = begin(sparks, v.sym, SPARK_TTL)
  if (!id) return
  try {
    const pts = v.kind === 'crypto' ? await candlePoints(v, 86400, 90) : await dailyPoints(v, '3M')
    send(sparks, v.sym, { type: 'done', id, data: pts, at: Date.now() })
  } catch {
    send(sparks, v.sym, { type: 'fail', id, error: 'Chart unavailable' })
  }
}

async function dailyPoints(v: Item, range: string): Promise<Point[]> {
  const response = await fetch(`${SA_BASE}/${saKind(v.kind)}/${v.sym}/history?range=${range}&period=Daily`, {
    credentials: 'omit',
    signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) throw new Error('History unavailable')
  const body = await response.json()
  const rows = body?.data
  if (!Array.isArray(rows)) throw new Error('History unavailable')
  return rows.map((r: { t: string; c: number }) => ({ t: Date.parse(r.t), c: r.c })).filter((p) => Number.isFinite(p.c))
}

async function fullSeries(v: Item): Promise<Point[]> {
  const response = await fetch(`${SA_BASE}/${saKind(v.kind)}/${v.sym}/history?type=chart`, {
    credentials: 'omit',
    signal: AbortSignal.timeout(20000)
  })
  if (!response.ok) throw new Error('History unavailable')
  const body = await response.json()
  const rows = body?.data
  if (!Array.isArray(rows) || !rows.length) throw new Error('History unavailable')
  return (rows as [number, number][]).map(([t, c]) => ({ t, c })).filter((p) => Number.isFinite(p.c))
}

/** Coinbase candles come newest-first, 300 per fetch; page back over the range. */
async function candlePoints(v: Item, granularity: number, days?: number): Promise<Point[]> {
  const pair = v.coinbase ?? `${v.sym}-USD`
  const end = Math.floor(Date.now() / 1000)
  const begin = days ? end - days * 86400 : end - granularity * 300
  const candles = new Map<number, number>()
  for (let to = end; to > begin; to -= granularity * 300) {
    const from = Math.max(begin, to - granularity * 300)
    const response = await fetch(
      `https://api.exchange.coinbase.com/products/${encodeURIComponent(pair)}/candles?granularity=${granularity}&start=${from}&end=${to}`,
      {
        credentials: 'omit',
        signal: AbortSignal.timeout(15000)
      }
    )
    if (!response.ok) throw new Error('History unavailable')
    const rows = await response.json()
    if (!Array.isArray(rows) || !rows.length) break
    for (const [t, , , , c] of rows as [number, number, number, number, number, number][]) candles.set(t, c)
    if (from <= begin || rows.length < 300) break
  }
  if (!candles.size) throw new Error('History unavailable')
  const pts = [...candles.entries()].map(([t, c]) => ({ t: t * 1000, c })).sort((a, b) => a.t - b.t)
  return days ? slice(pts, days) : pts
}

const slice = (pts: Point[], days: number) => {
  const cut = (pts[pts.length - 1]?.t ?? 0) - days * 86_400_000
  const i = pts.findIndex((p) => p.t >= cut)
  return i < 0 ? pts : pts.slice(i)
}

function historyKey(v: Item, range: string) {
  return v.kind === 'crypto' ? `${v.sym}|${range}` : `${v.sym}|full`
}

async function history(v: Item, range: string) {
  const key = historyKey(v, range)
  const id = begin(hists, key, HIST_TTL)
  if (!id) return
  try {
    const pts = v.kind === 'crypto' ? await candlePoints(v, CANDLES[range] ?? 86400, DAYS[range]) : await fullSeries(v)
    send(hists, key, { type: 'done', id, data: pts, at: Date.now() })
  } catch {
    send(hists, key, { type: 'fail', id, error: 'Chart unavailable' })
  }
}

export function useHistory(v: Item | undefined, range: string, live: boolean): { entry: Fetch<Point[]>; pts: Point[] } {
  const entry = useSyncExternalStore(subscribe, () => (v ? hists.get(historyKey(v, range)) : undefined) ?? idle)
  useEffect(() => {
    if (v && live && RANGES[v.kind].includes(range)) void history(v, range)
  }, [v, range, live])
  const data = dataOf(entry) ?? []
  const pts = !v ? [] : v.kind === 'crypto' || range === 'All' ? data : slice(data, DAYS[range] ?? 366)
  return { entry, pts }
}

// -- news ----------------------------------------------------------------------

async function refreshNews() {
  const id = begin(newsCache, NEWS, NEWS_TTL)
  if (!id) return
  try {
    const response = await fetch('https://www.cnbc.com/id/10000664/device/rss/rss.html', {
      credentials: 'omit',
      signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) throw new Error('News unavailable')
    const doc = new DOMParser().parseFromString(await response.text(), 'text/xml')
    const items = [...doc.querySelectorAll('item')]
      .map((el) => ({
        title: el.querySelector('title')?.textContent?.trim() || '',
        url: el.querySelector('link')?.textContent?.trim() || '',
        when: Date.parse(el.querySelector('pubDate')?.textContent || '')
      }))
      .filter((h) => h.title && h.url)
      .slice(0, 12)
    if (!items.length) throw new Error('News unavailable')
    send(newsCache, NEWS, { type: 'done', id, data: items, at: Date.now() })
  } catch {
    send(newsCache, NEWS, { type: 'fail', id, error: 'Unable to update headlines.' })
  }
}

// -- search --------------------------------------------------------------------

export async function searchSymbols(query: string, signal: AbortSignal): Promise<Item[]> {
  const response = await fetch(`https://api.stockanalysis.com/api/search?q=${encodeURIComponent(query)}`, {
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  })
  if (!response.ok) throw new Error('Search unavailable')
  const body = await response.json()
  const rows = Array.isArray(body?.data) ? body.data : []
  return rows
    .filter(
      (r: { s?: string; t?: string; n?: string }) =>
        (r.t === 's' || r.t === 'e') && typeof r.s === 'string' && !r.s.includes('/') && r.s.length < 12
    )
    .slice(0, 12)
    .map((r: { s: string; t: string; n: string }) => item(r.s, r.t === 'e' ? 'etf' : 'equity', r.n || ''))
}

/** CNBC spells some tickers differently from the listing (BRK.B vs BRKB). */
async function resolveCnbc(v: Item): Promise<Item> {
  const check = async (cnbc: string) => {
    try {
      const response = await fetch(QUOTE_URL([cnbc]), { credentials: 'omit', signal: AbortSignal.timeout(12000) })
      if (!response.ok) return false
      const rows: Raw[] = (await response.json())?.FormattedQuoteResult?.FormattedQuote ?? []
      return rows.some((r) => r.code === 0)
    } catch {
      return false
    }
  }
  if (await check(v.cnbc)) return v
  const stripped = v.cnbc.replace(/[^A-Z0-9]/g, '')
  if (stripped !== v.cnbc && (await check(stripped))) return { ...v, cnbc: stripped }
  return v
}

export async function followSearch(candidate: Item) {
  const v = await resolveCnbc(candidate)
  follow(v)
}

// -- pump ----------------------------------------------------------------------

let started = false
export function start() {
  if (started) return
  started = true
  const tick = () => {
    if (document.visibilityState === 'hidden') return
    void refreshQuotes()
    const seen = new Set<string>()
    for (const v of [...getStore().items, getStore().viewing]) {
      if (seen.has(v.sym)) continue
      seen.add(v.sym)
      void spark(v)
    }
    void refreshNews()
  }
  document.addEventListener('visibilitychange', tick)
  setInterval(tick, 30_000)
  tick()
}
