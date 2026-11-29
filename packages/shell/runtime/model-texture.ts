/** What a refused texture loads instead: no request, an untextured material. */
export const REFUSED = 'data:,'

/**
 * The URL a texture named by the mirror's model document may load from. The document is not
 * digest-checked, and USDLoader passes an absolute texture path through unchanged, so every image
 * request is pinned to the origin's /model/: anything else becomes an empty `data:` URL and the
 * material renders untextured. Images embedded in the document (blob: or data: URLs) are refused
 * too: their bytes would come from the unverified mirror, and the shipped model embeds none.
 *
 * Applied as a LoadingManager URL modifier: in three 0.187 every USD texture loads through
 * ImageLoader, which calls `manager.resolveURL` first.
 */
export function pinnedTexture(url: string, origin: string) {
  try {
    const resolved = new URL(url, origin)
    if (resolved.origin === origin && resolved.pathname.startsWith('/model/')) return url
  } catch {
    /* A malformed path is refused like a foreign one. */
  }
  return REFUSED
}
