import type { ViewInfo } from '../../sdk/protocol.ts'
import { device, onPower, type Power } from '../device.ts'

type Glass = { visible: boolean; active: boolean; angle: number; clip: number }
// The loop reports what the glass would show; the device's power phase masks
// it at read time, so a parked display reads hidden the moment the device
// sleeps, not a frame later, and there is no second copy of the phase to drift.
const physical: Record<ViewInfo['display'], Glass> = {
  inner: { visible: false, active: true, angle: 180, clip: 0 },
  cover: { visible: false, active: false, angle: 180, clip: 0 }
}
/** Dark while asleep or powered off; a boot logo is lit glass. */
export const litBy = (power: Power) => power.kind !== 'asleep' && power.kind !== 'off'
const glassOf = (display: ViewInfo['display']): Glass => {
  const glass = physical[display]
  return { ...glass, visible: glass.visible && litBy(device.power) }
}
const listeners = new Set<() => void>()
export const observeDisplay = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
const emit = () => {
  for (const fn of listeners) fn()
}
export function updateDisplays(inner: Glass, cover: Glass) {
  physical.inner = inner
  physical.cover = cover
  emit()
}
// A power change pushes the truth at once: a display-state flip cannot wait for
// the next rendered frame. device.ts must not import this file (it would be a cycle).
// Only a flip of the mask emits: asleep to off, or a boot step, shows the same glass.
let lit = litBy(device.power)
onPower((power) => {
  if (litBy(power) === lit) return
  lit = !lit
  emit()
})
/**
 * Drops DOM focus out of a view no person can see - the same truth `viewInfo`
 * reports to the frame, so hidden covers DOM-hidden, sleep-masked,
 * away-facing and fully clipped states alike. A hidden copy that keeps focus
 * still receives real key events; hiding the view must move focus.
 * Returns true when it blurred, so the caller can refresh `focused`.
 */
export function releaseHiddenFocus(element: HTMLElement, info: ViewInfo) {
  const active = document.activeElement
  if (!active || !element.contains(active) || info.visible) return false
  ;(active as HTMLElement).blur()
  return true
}

export function viewInfo(
  element: HTMLElement,
  display: ViewInfo['display'],
  placement: ViewInfo['placement']
): ViewInfo {
  const glass = glassOf(display)
  return {
    display,
    placement,
    width: element.clientWidth,
    height: element.clientHeight,
    angle: glass.angle,
    active: glass.active,
    visible: glass.visible && glass.clip < (placement === 'left' ? 0.5 : 1) && element.checkVisibility(),
    focused: element.contains(document.activeElement)
  }
}
