// The public R2 hostname mirrors immutable first-party release bytes for production.
// It is an optimization only: callers keep the same-origin URL as the authenticated fallback.
export const CDN_ORIGIN = 'https://cdn.duo.doan-labs.com'

export function cdnMirror(path: string) {
  return globalThis.location?.hostname === 'duo.doan-labs.com' && path.startsWith('/') ? `${CDN_ORIGIN}${path}` : path
}

export function firstPartyMirror(url: string) {
  return globalThis.location?.hostname === 'duo.doan-labs.com' && new URL(url, location.href).origin === CDN_ORIGIN
}
