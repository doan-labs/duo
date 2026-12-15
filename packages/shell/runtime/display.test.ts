import assert from 'node:assert/strict'
import { test } from 'node:test'
import { device } from '../device.ts'
import { litBy, observeDisplay, releaseHiddenFocus, updateDisplays, viewInfo } from './display.ts'

// viewInfo reads document.activeElement for `focused`; there is no DOM here.
Object.assign(globalThis, { document: { activeElement: null } })
const element = {
  clientWidth: 320,
  clientHeight: 640,
  contains: () => false,
  checkVisibility: () => true
} as unknown as HTMLElement
const live = { visible: true, active: true, angle: 180, clip: 0 }
const parked = { visible: true, active: false, angle: 180, clip: 0 }

test('a live display reports visible, and sleeping masks it before the next frame', () => {
  updateDisplays({ ...live }, { ...parked })
  assert.equal(viewInfo(element, 'inner', 'full').visible, true)
  assert.equal(viewInfo(element, 'cover', 'full').visible, true)
  const seen: boolean[] = []
  const unwatch = observeDisplay(() => seen.push(viewInfo(element, 'inner', 'full').visible))
  device.sleep()
  unwatch()
  // The observer ran once, synchronously, with the display already hidden.
  assert.deepEqual(seen, [false])
  assert.equal(viewInfo(element, 'inner', 'full').visible, false)
  assert.equal(viewInfo(element, 'cover', 'full').visible, false)
  device.wake()
})

test('waking lifts the mask at once, and frames keep the mask honest while asleep', () => {
  updateDisplays({ ...live }, { ...parked })
  device.sleep()
  // The render loop keeps reporting the physical glass; the mask holds.
  updateDisplays({ ...live }, { ...parked })
  assert.equal(viewInfo(element, 'inner', 'full').visible, false)
  const seen: boolean[] = []
  const unwatch = observeDisplay(() => seen.push(viewInfo(element, 'inner', 'full').visible))
  device.wake()
  unwatch()
  assert.deepEqual(seen, [true])
  assert.equal(viewInfo(element, 'inner', 'full').visible, true)
})

test('the glass is lit by every power phase except asleep and off', () => {
  assert.equal(litBy({ kind: 'awake' }), true)
  assert.equal(litBy({ kind: 'booting', leaving: false }), true)
  assert.equal(litBy({ kind: 'booting', leaving: true }), true)
  assert.equal(litBy({ kind: 'asleep' }), false)
  assert.equal(litBy({ kind: 'off' }), false)
})

test('both displays follow device power through off, boot, sleep and wake', () => {
  device.wake()
  updateDisplays({ ...live }, { ...parked })
  const both = () => [viewInfo(element, 'inner', 'full').visible, viewInfo(element, 'cover', 'full').visible]
  assert.deepEqual(both(), [true, true])
  device.powerOff()
  assert.deepEqual(both(), [false, false])
  // The boot logo is lit glass: today's behavior, kept.
  device.boot()
  assert.equal(device.power.kind, 'booting')
  assert.deepEqual(both(), [true, true])
  // Sleep during a boot cancels it; the mask follows the phase, not a stored flag.
  device.sleep()
  assert.equal(device.power.kind, 'asleep')
  assert.deepEqual(both(), [false, false])
  device.wake()
  assert.deepEqual(both(), [true, true])
})

test('a mounted but display:none scene reads hidden like a person sees it', () => {
  updateDisplays({ ...live }, { ...parked })
  const parkedEl = {
    clientWidth: 0,
    clientHeight: 0,
    contains: () => false,
    checkVisibility: () => false
  } as unknown as HTMLElement
  // The glass faces you and the device is awake, but the view's own box is hidden.
  assert.equal(viewInfo(parkedEl, 'inner', 'full').visible, false)
  assert.equal(viewInfo(element, 'inner', 'full').visible, true)
})

test('focus release follows the same visibility the frame is sent', () => {
  const cases: {
    name: string
    rendered: boolean
    shown: boolean
    clip: number
    placement: 'full' | 'left'
    asleep: boolean
  }[] = [
    { name: 'shown_control', rendered: true, shown: true, clip: 0, placement: 'full', asleep: false },
    { name: 'dom_parked_control', rendered: false, shown: true, clip: 0, placement: 'full', asleep: false },
    { name: 'sleep_control', rendered: true, shown: true, clip: 0, placement: 'full', asleep: true },
    { name: 'physically_hidden_glass', rendered: true, shown: false, clip: 0, placement: 'full', asleep: false },
    { name: 'fully_clipped_inner', rendered: true, shown: true, clip: 1, placement: 'full', asleep: false },
    { name: 'fully_clipped_left_split', rendered: true, shown: true, clip: 0.5, placement: 'left', asleep: false }
  ]
  for (const c of cases) {
    device.wake()
    updateDisplays(
      { visible: c.shown, active: true, angle: 0, clip: c.clip },
      { visible: !c.shown, active: false, angle: 0, clip: 0 }
    )
    if (c.asleep) device.sleep()
    let blurs = 0
    const focused = { blur: () => blurs++ } as unknown as HTMLElement
    const el = {
      clientWidth: 320,
      clientHeight: 640,
      contains: (x: unknown) => x === focused,
      checkVisibility: () => c.rendered
    } as unknown as HTMLElement
    Object.assign(globalThis, { document: { activeElement: focused, body: {} } })
    const info = viewInfo(el, 'inner', c.placement)
    const blurred = releaseHiddenFocus(el, info)
    if (info.visible) {
      assert.equal(blurred, false, `${c.name}: a shown view must keep focus`)
      assert.equal(blurs, 0, c.name)
    } else {
      assert.equal(blurred, true, `${c.name}: a hidden view must lose focus`)
      assert.equal(blurs, 1, c.name)
    }
  }
  device.wake()
})

test('the mask emits only on a real transition', () => {
  device.wake()
  let emits = 0
  const unwatch = observeDisplay(() => emits++)
  device.sleep()
  device.sleep()
  assert.equal(emits, 1)
  device.wake()
  device.wake()
  assert.equal(emits, 2)
  unwatch()
})

test('power changes that keep the glass dark or lit do not emit', () => {
  device.wake()
  device.sleep()
  let emits = 0
  const unwatch = observeDisplay(() => emits++)
  // Asleep to off: dark both ways.
  device.powerOff()
  assert.equal(emits, 0)
  // Off to booting lights the logo: one emit, however many boot steps follow.
  device.boot()
  assert.equal(emits, 1)
  device.wake()
  assert.equal(emits, 1)
  unwatch()
})
