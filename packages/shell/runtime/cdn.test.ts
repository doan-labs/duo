import { expect, test } from 'bun:test'
import * as site from '../../web/src/builder/cdn.ts'
import { CDN_ORIGIN, STALL_MS } from './cdn.ts'

// The site's builder cannot import the shell runtime, so each keeps its own copy.
test('the builder and the shell agree on the mirror origin and stall limit', () => {
  expect(site.CDN_ORIGIN).toBe(CDN_ORIGIN)
  expect(site.STALL_MS).toBe(STALL_MS)
})
