import { expect, test } from 'bun:test'
import { pinnedTexture } from './model-texture.ts'

const origin = 'https://duo.doan-labs.com'

test('textures under the origin model folder load', () => {
  expect(pinnedTexture('/model/textures/a.webp', origin)).toBe('/model/textures/a.webp')
  expect(pinnedTexture(`${origin}/model/textures/a.webp`, origin)).toBe(`${origin}/model/textures/a.webp`)
  expect(pinnedTexture('blob:https://duo.doan-labs.com/1', origin)).toBe('blob:https://duo.doan-labs.com/1')
  expect(pinnedTexture('data:image/png;base64,AAAA', origin)).toBe('data:image/png;base64,AAAA')
})

test('a texture path a swapped document could aim elsewhere is refused', () => {
  for (const url of [
    'https://evil.example/x.png',
    '//evil.example/x.png',
    '/api/track.png',
    '/model/../api/track.png',
    'http://[bad'
  ])
    expect(pinnedTexture(url, origin)).toBe('data:,')
})
