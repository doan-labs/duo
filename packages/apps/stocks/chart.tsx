// Price charts: the detail page's live LiveLine canvas, its static SVG fallback
// for the mirror copy, and each row's sparkline. All draw real closes only - the
// SVG path is a Catmull-Rom curve through them, so nothing is invented, and
// non-scaling strokes hold weight at any aspect ratio.

import { colors, fonts } from '@doan-labs/duo-uikit/tokens.stylex.ts'
import * as stylex from '@stylexjs/stylex'
import { Liveline } from 'liveline'
import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import type { Point } from './data.ts'
import { type Fetch, isLoading } from './fetch-machine.ts'
import { styles } from './styles.ts'

/** The canvas itself, for the site's blog post that plays this chart live. */
export { Liveline }

const W = 720
const H = 220
const PAD = 8
const DAY_MS = 86_400_000

const clock = { hour: 'numeric', minute: '2-digit' } as const
const dayClock = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } as const
const day = { month: 'short', day: 'numeric', year: 'numeric' } as const

/**
 * Label ticks by the series' own granularity: hourly closes read as times,
 * six-hour candles as date plus time, daily closes as dates. Takes and returns
 * milliseconds; LiveLine's own seconds get multiplied in at the boundary.
 */
export const tickFmt = (pts: Point[]) => {
  let step = Number.POSITIVE_INFINITY
  for (let i = 1; i < pts.length; i++) step = Math.min(step, pts[i]!.t - pts[i - 1]!.t)
  const intraday = step < DAY_MS
  const timeOnly = intraday && pts.length > 1 && pts[pts.length - 1]!.t - pts[0]!.t <= DAY_MS
  return (t: number) => new Date(t).toLocaleString('en', timeOnly ? clock : intraday ? dayClock : day)
}

const fmtVal = (v: number) => v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * StyleX tokens arrive as `var(--x)` strings, which canvas strokeStyle and font
 * cannot parse; the charts would fall back to grey. Read the token off :root.
 */
const canvasToken = (token: string) => {
  const name = token.match(/var\((--[\w-]+)/)?.[1]
  if (!name) return token
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || token
}

const MONO = /"SF Mono".*monospace/

/**
 * LiveLine hardcodes SF Mono for its axis, crosshair and badge; Apple sets them
 * in SF. Re-point this chart's own canvas context and badge span only, so SF
 * Mono elsewhere in the document is untouched. Canvas has no tabular-nums, so
 * only the badge, the number that ticks live, gets tabular figures.
 */
function systemLabels(box: HTMLElement) {
  const sys = canvasToken(fonts.system)
  const ctx = box.querySelector('canvas')?.getContext('2d')
  const font = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font')
  if (ctx && font?.get && font.set) {
    const { get, set } = font
    Object.defineProperty(ctx, 'font', {
      configurable: true,
      get: () => get.call(ctx),
      set: (v: string) => set.call(ctx, v.replace(MONO, sys))
    })
  }
  const badge = box.querySelector('span')?.style
  if (badge)
    Object.defineProperty(badge, 'font', {
      configurable: true,
      set: (v: string) => {
        badge.setProperty('font', v.replace(MONO, sys))
        badge.fontVariantNumeric = 'tabular-nums'
      }
    })
}

/**
 * The detail chart on the driving copy: LiveLine's canvas - the live dot lerps
 * into each fresh quote, the badge rides the tip, scrub shows a crosshair.
 * LiveLine runs a rAF loop, so the mirror copy gets Chart instead: the mirror
 * starts no timers.
 */
export function Live({
  pts,
  px,
  prev,
  status,
  onHover
}: {
  pts: Point[]
  px?: number
  prev?: number
  /** The series' fetch phase; the skeleton look follows from it, with no second flag. */
  status: Fetch<Point[]>
  onHover: (p: Point | null) => void
}) {
  const data = useMemo(() => pts.map((p) => ({ time: p.t / 1000, value: p.c })), [pts])
  const fmt = useMemo(() => tickFmt(pts), [pts])
  const first = data[0]
  const last = data[data.length - 1]
  const up = (last?.value ?? 0) >= (first?.value ?? 0)
  const tone = useMemo(() => canvasToken(up ? colors.greenDark : colors.redDark), [up])
  const box = useRef<HTMLDivElement>(null)
  // Runs after LiveLine's own mount effect has created the badge span.
  useEffect(() => {
    if (box.current) systemLabels(box.current)
  }, [])
  const wrap = (chart: ReactNode) => (
    <div ref={box} {...stylex.props(styles.chartFill)}>
      {chart}
    </div>
  )
  if (isLoading(status) && !last) return wrap(<Liveline data={[]} value={0} theme="dark" loading emptyText="" />)
  if (!first || !last) return wrap(<Liveline data={[]} value={0} theme="dark" emptyText="Chart unavailable" />)
  const lo = Math.min(...pts.map((p) => p.c))
  const hi = Math.max(...pts.map((p) => p.c))
  return wrap(
    <Liveline
      data={data}
      value={px ?? last.value}
      window={Math.max(Date.now() / 1000 - first.time, 1)}
      color={tone}
      theme="dark"
      grid={false}
      badgeVariant="minimal"
      momentum
      formatValue={fmtVal}
      // The axis runs past the live dot; a tick there would print a date that has not happened.
      formatTime={(t) => (t * 1000 > Date.now() ? '' : fmt(t * 1000))}
      referenceLine={prev != null && prev >= lo && prev <= hi ? { value: prev } : undefined}
      onHover={(p) => onHover(p ? { t: p.time * 1000, c: p.value } : null)}
      emptyText="Chart unavailable"
    />
  )
}

/** Catmull-Rom through every point, so the curve passes through real closes. */
const line = (pts: Point[], w: number, h: number, pad = PAD) => {
  if (pts.length < 2) return null
  const xs = pts.map((_, i) => pad + (i / (pts.length - 1)) * (w - pad * 2))
  const lo = Math.min(...pts.map((p) => p.c))
  const hi = Math.max(...pts.map((p) => p.c))
  const span = hi - lo || 1
  const ys = pts.map((p) => pad + (1 - (p.c - lo) / span) * (h - pad * 2))
  let d = `M ${xs[0]} ${ys[0]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = Math.max(0, i - 1)
    const p2 = i + 1
    const p3 = Math.min(pts.length - 1, i + 2)
    const c1x = xs[i]! + (xs[p2]! - xs[p0]!) / 6
    const c1y = ys[i]! + (ys[p2]! - ys[p0]!) / 6
    const c2x = xs[p2]! - (xs[p3]! - xs[i]!) / 6
    const c2y = ys[p2]! - (ys[p3]! - ys[i]!) / 6
    d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${xs[p2]} ${ys[p2]}`
  }
  return { d, x0: xs[0]!, x1: xs[xs.length - 1]!, up: pts[pts.length - 1]!.c >= pts[0]!.c }
}

/** The row's small preview: a bare stroke, toned by the day's change like the badge beside it. */
export function Spark({ pts, dn, w = 64, ht = 30 }: { pts: Point[]; dn: boolean; w?: number; ht?: number }) {
  const shape = line(pts, w, ht, 2)
  if (!shape)
    return (
      <svg viewBox={`0 0 ${w} ${ht}`} {...stylex.props(styles.spark, styles.size(w, ht))}>
        <title>Price history</title>
      </svg>
    )
  return (
    <svg viewBox={`0 0 ${w} ${ht}`} {...stylex.props(styles.spark, styles.size(w, ht))}>
      <title>Price history</title>
      <path
        d={shape.d}
        fill="none"
        strokeWidth={1.8}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        stroke={dn ? colors.redDark : colors.greenDark}
      />
    </svg>
  )
}

/** The detail chart: smoothed line over a fading area fill in the trend colour. */
export function Chart({ pts }: { pts: Point[] }) {
  const shape = line(pts, W, H)
  if (!shape) return null
  const tone = shape.up ? colors.greenDark : colors.redDark
  const id = `fill-${tone === colors.greenDark ? 'up' : 'down'}`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" {...stylex.props(styles.chartFill)}>
      <title>Price chart</title>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={tone} stopOpacity={0.3} />
          <stop offset="1" stopColor={tone} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${shape.d} L ${shape.x1} ${H - PAD} L ${shape.x0} ${H - PAD} Z`} fill={`url(#${id})`} stroke="none" />
      <path
        d={shape.d}
        fill="none"
        stroke={tone}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
