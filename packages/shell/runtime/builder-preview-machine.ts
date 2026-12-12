// The stages of staging one builder build, as a pure state machine. builder-preview.ts
// drives the I/O and interprets the effects; nothing in here touches the DOM, IndexedDB
// or the device, so every transition and every cleanup is testable on its own.
//
//   idle -> staging(verify) -> staging(install) -> waiting(serve) -> waiting(start)
//        -> waiting(commit) -> ready
//   any busy stage -> unwinding -> failed
//
// `gen` counts builds. A newer `begin` supersedes whatever is in flight, and every later
// event from the older build carries the old gen, so it is ignored. What a stage holds
// (object URL, the checkpoint, the development entry to put back) lives inside its variant,
// and leaving the stage hands it to the driver as effects, so cleanup has one home.
import type { Checkpoint, StoredRelease } from './database.ts'

/** A `development` map entry: the verified bytes and the Blob URL they run from. */
export type Entry = { bundle: StoredRelease; src: string }
export type Step = 'verify' | 'install' | 'serve' | 'start' | 'commit'

export type Stage =
  | { kind: 'idle'; gen: number }
  /** Nothing durable is written yet. `install` means the old session is already torn down. */
  | { kind: 'staging'; gen: number; id: string; step: 'verify' }
  | { kind: 'staging'; gen: number; id: string; step: 'install'; previous?: Entry }
  /** The install committed and `src` is minted: everything here must be undone on a failure. */
  | {
      kind: 'waiting'
      gen: number
      id: string
      step: 'serve' | 'start' | 'commit'
      src: string
      checkpoint: Checkpoint
      previous?: Entry
    }
  | { kind: 'ready'; gen: number }
  /** Cleanup is running; still busy, so a new build cannot start under it. */
  | { kind: 'unwinding'; gen: number; step: Step; message: string }
  | { kind: 'failed'; gen: number; step: Step; message: string }

export type Event =
  | { type: 'begin'; id: string }
  /** Verified, and the previous app is closed. */
  | { type: 'verified'; gen: number; previous?: Entry }
  | { type: 'installed'; gen: number; src: string; checkpoint: Checkpoint }
  /** The registry refreshed and the app opened; now waiting for it to report ready. */
  | { type: 'launched'; gen: number }
  | { type: 'app-ready'; gen: number }
  | { type: 'committed'; gen: number }
  | { type: 'fail'; gen: number; message: string }
  | { type: 'unwound'; gen: number }

/** What the driver runs, in order. */
export type Effect =
  /** Stop waiting for the app to become ready. */
  | { type: 'abort' }
  /** Unmount the app and end its session. */
  | { type: 'close'; id: string }
  /** Put the checkpoint's data back and the install mark to what `previous` says. */
  | { type: 'restore-data'; id: string; checkpoint: Checkpoint; previous?: Entry }
  | { type: 'revoke'; src: string }
  /** Put `previous` back in the development map, or drop the entry. */
  | { type: 'restore-development'; id: string; previous?: Entry; reopen: boolean }

export type Transition = { stage: Stage; effects: Effect[] }
const same = (stage: Stage): Transition => ({ stage, effects: [] })

export const isBusy = (stage: Stage) =>
  stage.kind === 'staging' || stage.kind === 'waiting' || stage.kind === 'unwinding'

/** What leaving a busy stage must give back. A newer build recovers the durable data itself. */
function leave(stage: Stage, why: 'fail' | 'supersede'): Effect[] {
  const fail = why === 'fail'
  if (stage.kind === 'staging' && stage.step === 'install')
    return fail
      ? [
          { type: 'close', id: stage.id },
          { type: 'restore-development', id: stage.id, previous: stage.previous, reopen: true }
        ]
      : []
  if (stage.kind !== 'waiting') return []
  const effects: Effect[] = [{ type: 'abort' }]
  if (fail) {
    effects.push({ type: 'close', id: stage.id })
    effects.push({ type: 'restore-data', id: stage.id, checkpoint: stage.checkpoint, previous: stage.previous })
  }
  effects.push({ type: 'revoke', src: stage.src })
  effects.push({ type: 'restore-development', id: stage.id, previous: stage.previous, reopen: fail })
  return effects
}

export function next(stage: Stage, event: Event): Transition {
  if (event.type === 'begin')
    return {
      stage: { kind: 'staging', gen: stage.gen + 1, id: event.id, step: 'verify' },
      effects: leave(stage, 'supersede')
    }
  // Anything from a superseded build lands here: its gen is no longer current.
  if (event.gen !== stage.gen) return same(stage)
  switch (event.type) {
    case 'verified':
      return stage.kind === 'staging' && stage.step === 'verify'
        ? same({ kind: 'staging', gen: stage.gen, id: stage.id, step: 'install', previous: event.previous })
        : same(stage)
    case 'installed':
      return stage.kind === 'staging' && stage.step === 'install'
        ? same({
            kind: 'waiting',
            gen: stage.gen,
            id: stage.id,
            step: 'serve',
            src: event.src,
            checkpoint: event.checkpoint,
            previous: stage.previous
          })
        : same(stage)
    case 'launched':
      return stage.kind === 'waiting' && stage.step === 'serve' ? same({ ...stage, step: 'start' }) : same(stage)
    case 'app-ready':
      return stage.kind === 'waiting' && stage.step === 'start' ? same({ ...stage, step: 'commit' }) : same(stage)
    case 'committed':
      // The replaced build's URL is only safe to free once the new one is committed.
      return stage.kind === 'waiting' && stage.step === 'commit'
        ? {
            stage: { kind: 'ready', gen: stage.gen },
            effects: stage.previous ? [{ type: 'revoke', src: stage.previous.src }] : []
          }
        : same(stage)
    case 'fail':
      if (stage.kind !== 'staging' && stage.kind !== 'waiting') return same(stage)
      return {
        stage: { kind: 'unwinding', gen: stage.gen, step: stage.step, message: event.message },
        effects: leave(stage, 'fail')
      }
    case 'unwound':
      return stage.kind === 'unwinding'
        ? same({ kind: 'failed', gen: stage.gen, step: stage.step, message: stage.message })
        : same(stage)
  }
}

/** The effects that touch the development map, applied to `map`; the driver uses the same code. */
export function applyDevelopment(
  effect: Effect,
  map: Map<string, Entry>,
  revoke: (src: string) => void = (src) => URL.revokeObjectURL(src)
) {
  if (effect.type === 'revoke') revoke(effect.src)
  else if (effect.type === 'restore-development') {
    if (effect.previous) map.set(effect.id, effect.previous)
    else map.delete(effect.id)
  }
}
