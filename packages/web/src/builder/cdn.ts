/** Large compiler artifacts are public immutable bytes, so production reads them from R2 instead of the static origin. */
export function builderAsset(path: string) {
  return globalThis.location?.hostname === 'duo.doan-labs.com' ? `https://cdn.duo.doan-labs.com${path}` : path
}
