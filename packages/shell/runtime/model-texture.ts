/**
 * The URL a texture named by the mirror's model document may load from. The document is not
 * digest-checked, and USDLoader passes an absolute texture path through unchanged, so every image
 * request is pinned to the origin's /model/: anything else becomes an empty `data:` URL and the
 * material renders untextured. Images the document embeds arrive as local blob: URLs and stay.
 *
 * Applied as a LoadingManager URL modifier: in three 0.187 every USD texture loads through
 * ImageLoader, which calls `manager.resolveURL` first.
 */
export function pinnedTexture(url: string, origin: string) {
  if (url.startsWith('blob:')) return url
  try {
    const resolved = new URL(url, origin)
    if (resolved.origin === origin && resolved.pathname.startsWith('/model/')) return url
  } catch {
    /* A malformed path is refused like a foreign one. */
  }
  // Loud, since the material then renders untextured.
  console.warn(`Model texture ${url} is outside /model/; not loaded`)
  return 'data:,'
}
