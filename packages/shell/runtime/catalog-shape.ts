import { type Catalog, record } from '../../sdk/manifest.ts'

/** Whether a fetched catalog index has the shape the Store and the bundled installer read. */
export function validCatalog(value: unknown): value is Catalog {
  return (
    record(value) &&
    record(value.apps) &&
    Object.entries(value.apps).every(
      ([id, row]) =>
        /^[a-z0-9.-]{1,64}$/.test(id) &&
        record(row) &&
        typeof row.name === 'string' &&
        typeof row.author === 'string' &&
        ['official', 'community'].includes(String(row.lane)) &&
        Array.isArray(row.releases) &&
        row.releases.every(
          (r) =>
            record(r) &&
            typeof r.release === 'string' &&
            /^[\dA-Za-z.-]+\+[a-f\d]{8}$/.test(r.release) &&
            typeof r.sdk === 'string' &&
            typeof r.sha256 === 'string' &&
            /^[a-f\d]{64}$/.test(r.sha256) &&
            typeof r.bytes === 'number' &&
            r.bytes > 0 &&
            (r.icon === undefined || (typeof r.icon === 'string' && /^icon-[a-z0-9-]+\.(?:png|webp)$/.test(r.icon)))
        )
    )
  )
}
