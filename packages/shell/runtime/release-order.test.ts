import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareReleases } from '../../../scripts/release-order.ts'
import type { Release } from '../../sdk/manifest.ts'
import { laterBuild } from './releases.ts'

// The shell's update guard and the build/publisher ordering must name the same newest release,
// or a tab declines what the index serves as latest (decision 118).
const release = (version: string, at: string, hash: string) =>
  ({ manifest: { id: 'x', version }, build: { at, hash } }) as unknown as Release

const cases: [string, Release, Release][] = [
  ['newer patch', release('1.0.1', '2026-01-01T00:00:00Z', 'aa'), release('1.0.0', '2026-06-01T00:00:00Z', 'bb')],
  [
    'stable after prerelease',
    release('1.0.0', '2026-01-01T00:00:00Z', 'aa'),
    release('1.0.0-beta.1', '2026-06-01T00:00:00Z', 'bb')
  ],
  ['later build time', release('1.0.0', '2026-06-01T00:00:00Z', 'aa'), release('1.0.0', '2026-01-01T00:00:00Z', 'bb')],
  [
    'timed over untimed',
    release('1.0.0', '2026-01-01T00:00:00Z', 'aa'),
    release('1.0.0', '1970-01-01T00:00:00Z', 'bb')
  ],
  [
    'equal time, higher hash',
    release('1.0.0', '2026-01-01T00:00:00Z', 'bb'),
    release('1.0.0', '2026-01-01T00:00:00Z', 'aa')
  ],
  [
    'two untimed, higher hash',
    release('1.0.0', '1970-01-01T00:00:00Z', 'bb'),
    release('1.0.0', '1970-01-01T00:00:00Z', 'aa')
  ],
  [
    'offsets compared parsed',
    release('1.0.0', '2026-01-01T10:00:00+02:00', 'aa'),
    release('1.0.0', '2026-01-01T07:00:00Z', 'bb')
  ]
]

for (const [name, newer, older] of cases)
  test(`release order agrees: ${name}`, () => {
    assert.equal(laterBuild(newer, older), true)
    assert.equal(laterBuild(older, newer), false)
    // compareReleases sorts newest first.
    assert.ok(compareReleases(newer, older) < 0)
    assert.ok(compareReleases(older, newer) > 0)
  })
