import { createHash } from 'node:crypto'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { documentPolicy } from '../packages/sdk/document-policy.ts'
import { type Catalog, manifestValid, type Release, releaseId } from '../packages/sdk/manifest.ts'
import { stylexPlugin } from '../stylex-plugin.ts'
import { displayIcon } from './display-icon.ts'
import { compareReleases } from './release-order.ts'

const root = resolve(import.meta.dir, '..')
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const base64Hash = (data: string) => createHash('sha256').update(data).digest('base64')

/**
 * release.json lives under an immutable `version+hash` URL, but its time, commit and toolchain
 * fields can change while the payload does not (no Git history, an unrelated commit, a kit bump).
 * When the deploy names the origin its previous build is served from (DUO_PUBLISHED_ORIGIN), a
 * published release with this identity and these files keeps its metadata verbatim; only a new
 * version or new bytes take new metadata.
 */
const publishedOrigin = () => process.env.DUO_PUBLISHED_ORIGIN?.replace(/\/+$/, '')

/**
 * A file of the published site, or undefined when it answers 404. Only a 404 proves nothing is
 * published there; any other outcome, after three tries, fails the build, since stamping afresh
 * could publish new metadata (even new permissions) or a re-encoded icon under an identity the
 * catalog already holds. An empty DUO_PUBLISHED_ORIGIN skips the check on purpose, for a deploy
 * that must go out while the live site is down.
 */
async function published(path: string, origin = publishedOrigin()) {
  const url = `${origin}/preinstalled/${path}`
  let failure: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
      if (response.status === 404) return undefined
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      failure = error
      if (attempt < 2) await Bun.sleep(1000 * 2 ** attempt)
    }
  }
  throw new Error(`cannot check ${url}: ${failure}; set DUO_PUBLISHED_ORIGIN= to build without reuse`)
}

/** Parsed published JSON, refusing a body whose shape the reuse checks cannot read. */
function publishedShape<T>(
  path: string,
  bytes: Uint8Array,
  ok: (value: Record<string, unknown>) => boolean,
  origin = publishedOrigin()
): T {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    value = undefined
  }
  if (!value || typeof value !== 'object' || !ok(value as Record<string, unknown>)) {
    // A host that answers a missing path with its HTML fallback page shows up here, not as a 404.
    const html = /^\s*</.test(new TextDecoder().decode(bytes.subarray(0, 64)))
    throw new Error(
      `cannot check ${origin}/preinstalled/${path}: ${html ? 'got an HTML page' : 'not the expected JSON'}`
    )
  }
  return value as T
}
const releaseShape = (v: Record<string, unknown>) =>
  !!v.manifest && typeof v.manifest === 'object' && Array.isArray(v.files) && !!v.build && typeof v.build === 'object'

// One build process builds every bundled app; the published index is the same for all of them.
let publishedIndex: Promise<Catalog | undefined> | undefined

async function publishedRelease(release: Release) {
  if (!publishedOrigin()) return undefined
  const path = `apps/${release.manifest.id}/${encodeURIComponent(releaseId(release))}/release.json`
  // A deploy that filled the mirror but never published the site leaves this identity only on the
  // mirror, where its key is immutable: reusing that copy keeps the two from diverging for good.
  const mirror = process.env.DUO_PUBLISHED_MIRROR?.replace(/\/+$/, '')
  let source = publishedOrigin()
  let bytes = await published(path)
  let live: Release | undefined
  if (!bytes && mirror) {
    try {
      const mirrorBytes = await published(path, mirror)
      if (mirrorBytes) {
        live = publishedShape<Release>(path, mirrorBytes, releaseShape, mirror)
        bytes = mirrorBytes
        source = mirror
      }
    } catch (error) {
      console.warn(
        `${release.manifest.id}@${releaseId(release)}: cannot check the mirror; not reused: ${String(error)}`
      )
    }
  }
  if (!bytes) return undefined
  const text = new TextDecoder().decode(bytes)
  live ??= publishedShape<Release>(path, bytes, releaseShape, source)
  // The identity (version and payload hash) names one immutable object. Same payload, same
  // metadata, whatever the commit, toolchain or manifest prose now says: only a version bump or
  // new bytes publish new metadata, as the catalog publisher already requires.
  if (
    live.manifest?.id !== release.manifest.id ||
    releaseId(live) !== releaseId(release) ||
    JSON.stringify(live.files) !== JSON.stringify(release.files)
  )
    return undefined
  const name = `${release.manifest.id}@${releaseId(release)}`
  // Keeping the published grants would silently drop a newly requested one; that needs a version.
  if (JSON.stringify(live.manifest.permissions ?? []) !== JSON.stringify(release.manifest.permissions ?? []))
    throw new Error(`${name}: permissions changed without a version bump`)
  const prose = (r: Release) => JSON.stringify({ ...r, build: { ...r.build, at: '', commit: '' } })
  if (source !== publishedOrigin()) {
    // The mirror is a cache, not a source of truth: whoever can write the bucket must not choose a
    // release's name, toolchain, grants or provenance. Its copy is kept only when it says exactly
    // what this build says, commit included, apart from a build time that is not in the future;
    // otherwise this build stamps afresh and the upload reports the conflicting key (readers fall
    // back to the origin). A retried deploy of the same commit is the case this recovers.
    const at = Date.parse(live.build?.at)
    if (
      prose(live) !== prose(release) ||
      !(at > 0 && at <= Date.now()) ||
      live.build?.commit !== release.build.commit
    ) {
      console.warn(`${name}: the mirror's release.json differs from this build; not reused`)
      return undefined
    }
    return { text, release: live }
  }
  if (prose(live) !== prose(release))
    console.warn(`${name}: metadata changed without a version bump; kept the published release`)
  return { text, release: live }
}

/**
 * The display icon is re-encoded each build, and WebP output can change with the ImageMagick on
 * the build machine. Its bytes are part of the release hash, so an encoder upgrade alone would
 * mint a new identity for an unchanged app and send every reader a same-version update. When a
 * published release of this version carries the same app.html, its icon is reused (verified
 * against that release's digest): the identity then follows the code, and a new icon needs a
 * version bump, like any other metadata.
 */
async function publishedIcon(id: string, version: string, pageSha256: string) {
  if (!publishedOrigin()) return undefined
  publishedIndex ??= published('index.json').then((bytes) =>
    bytes ? publishedShape<Catalog>('index.json', bytes, (v) => !!v.apps && typeof v.apps === 'object') : undefined
  )
  // Only a good answer is shared: a failed check is retried by the next app, not replayed.
  const index = await publishedIndex.catch((error) => {
    publishedIndex = undefined
    throw error
  })
  const releases = index?.apps[id]?.releases ?? []
  if (!Array.isArray(releases)) throw new Error(`cannot check the published index: ${id} has no release list`)
  for (const { release } of releases) {
    if (typeof release !== 'string' || !release.startsWith(`${version}+`)) continue
    const base = `apps/${id}/${encodeURIComponent(release)}`
    const bytes = await published(`${base}/release.json`)
    const live = bytes && publishedShape<Release>(`${base}/release.json`, bytes, releaseShape)
    const icon = live?.files.find((f) => f.path === 'icon-256.webp')
    if (live?.files.find((f) => f.path === 'app.html')?.sha256 !== pageSha256 || !icon) continue
    // This release is the one to reuse, so its icon must check out: a missing, altered or
    // non-WebP body is a broken deploy, not a first build, and encoding afresh would mint a new
    // identity. The published site is this deploy's own previous output, trusted as much as it
    // is to serve readers; the digest and header still keep a stray body out of a release.
    const image = await published(`${base}/icon-256.webp`)
    const webp =
      image && new TextDecoder().decode(image.subarray(0, 4)) + new TextDecoder().decode(image.subarray(8, 12))
    if (!image || hash(image) !== icon.sha256 || webp !== 'RIFFWEBP')
      throw new Error(`${id}@${release}: the published icon is missing or does not match its digest`)
    return image
  }
  return undefined
}

const htmlAttribute = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

export function appDocument(js: string, css: string, name: string, network: string[] = []) {
  const policy = documentPolicy(base64Hash(js), [base64Hash(css), base64Hash('')], network)
  return `<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="${htmlAttribute(policy)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${htmlAttribute(name)}</title><style>${css}</style><style id="duo-dynamic"></style></head><body><script type="module">${js}</script></body></html>`
}

async function assets(source: string, assetRoot: string) {
  const urls = [...new Set(source.match(/\/(?:icons|fonts)\/[a-zA-Z0-9._/-]+\.(?:webp|png|woff2?|ttf)/g) ?? [])]
  for (const url of urls) {
    const file = Bun.file(join(assetRoot, url))
    if (!(await file.exists())) throw new Error(`Missing asset ${url}`)
    source = source.replaceAll(
      url,
      `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`
    )
  }
  return source
}

export async function buildApp(
  folder: string,
  options: { dev?: boolean; output?: string; entry?: string; experiment?: boolean } = {}
) {
  folder = resolve(folder)
  const manifest = await Bun.file(join(folder, 'manifest.json')).json()
  if (!manifestValid(manifest, options.dev)) throw new Error('Invalid manifest')
  // Resolve the consumer's installed packages first; the local toolchain is a fallback for in-repo apps.
  const resolveDependency = (name: string) => {
    try {
      return Bun.resolveSync(name, folder)
    } catch {
      try {
        return Bun.resolveSync(name, root)
      } catch {
        return Bun.resolveSync(name, join(root, 'packages/shell'))
      }
    }
  }
  const sdkRoot = dirname(resolveDependency('@doan-labs/duo-sdk/package.json'))
  const kitRoot = dirname(resolveDependency('@doan-labs/duo-uikit/package.json'))
  const sx = stylexPlugin(false, { '@doan-labs/duo-uikit/*': join(kitRoot, '*') })
  const adapter = join(kitRoot, 'sandbox-stylex.ts')
  const assetRoot = (await Bun.file(join(kitRoot, 'assets/asset-manifest.json')).exists())
    ? join(kitRoot, 'assets')
    : join(root, 'public')
  const build = await Bun.build({
    entrypoints: [options.entry ?? join(folder, manifest.entry)],
    target: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      sx.plugin,
      {
        name: 'isolated-stylex',
        setup(build) {
          build.onResolve({ filter: /^@doan-labs\/duo-(sdk|uikit)(\/.*)?$/ }, (args) => {
            return { path: resolveDependency(args.path) }
          })
          build.onResolve({ filter: /^(react|react-dom)(\/.*)?$/ }, (args) => ({
            path: resolveDependency(args.path)
          }))
          if (options.experiment)
            build.onResolve({ filter: /^\.\/store\.ts$/ }, (args) =>
              args.importer.includes('/apps/notes/')
                ? { path: join(root, 'scripts/checks/stage2/notes-store.ts') }
                : undefined
            )
          build.onResolve({ filter: /^@stylexjs\/stylex$/ }, (args) => ({
            path: args.importer === adapter ? Bun.resolveSync('@stylexjs/stylex', kitRoot) : adapter
          }))
        }
      }
    ]
  })
  if (!build.success) throw new AggregateError(build.logs, 'App build failed')
  const scripts = build.outputs.filter((output) => output.path.endsWith('.js'))
  if (scripts.length !== 1 || build.outputs.some((output) => !/\.(js|css)$/.test(output.path)))
    throw new Error('App must build to one script and inline styles')
  const js = (await assets(await scripts[0]!.text(), assetRoot)).replace(/<\/script/gi, '<\\/script')
  const packagedReset = Bun.file(join(root, 'reset.css'))
  const reset = (await packagedReset.exists())
    ? await packagedReset.text()
    : (await Bun.file(join(root, 'packages/shell/index.html')).text()).match(/<style>([\s\S]*?)<\/style>/)![1]!
  const css = await assets(
    reset +
      (
        await Promise.all(build.outputs.filter((output) => output.path.endsWith('.css')).map((output) => output.text()))
      ).join('\n') +
      sx.css(),
    assetRoot
  )
  const html = appDocument(js, css, manifest.name, manifest.network)
  if (new TextEncoder().encode(html).length > 4 * 1024 * 1024) throw new Error('Bundle exceeds 4 MiB hard cap')
  const icon = new Uint8Array(await Bun.file(join(folder, manifest.icon)).arrayBuffer())
  const view = new DataView(icon.buffer)
  if (
    icon.length < 24 ||
    view.getUint32(0) !== 0x89504e47 ||
    view.getUint32(16) !== 1024 ||
    view.getUint32(20) !== 1024
  )
    throw new Error('Icon must be a 1024px square PNG')
  const page = new TextEncoder().encode(html)
  const encoded = await displayIcon(join(folder, manifest.icon))
  const lent = await publishedIcon(manifest.id, manifest.version, hash(page))
  // Encoder drift and a redrawn icon look the same from here, so say which bytes won.
  if (lent && hash(lent) !== hash(encoded))
    console.warn(
      `${manifest.id}@${manifest.version}: kept the published display icon; a changed icon needs a version bump`
    )
  const files = new Map<string, Uint8Array>([
    ['app.html', page],
    ['icon-256.webp', lent ?? encoded]
  ])
  const sdk = await Bun.file(join(sdkRoot, 'package.json')).json()
  const kit = await Bun.file(join(kitRoot, 'package.json')).json()
  const digest = createHash('sha256')
  // Code-point order, as the shell verifies it (releases.ts); localeCompare can order names differently.
  for (const [, data] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) digest.update(data)
  // `git rev-parse HEAD` prints the literal `HEAD` in a repository with no commits, so check the shape.
  const head = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: folder }).stdout.toString().trim()
  const commit = /^[a-f\d]{40}$/.test(head) ? head : 'local'
  const committedAt =
    commit === 'local'
      ? ''
      : Bun.spawnSync(['git', 'show', '-s', '--format=%cI', commit], { cwd: folder }).stdout.toString().trim()
  const sourceEpoch = Number(process.env.SOURCE_DATE_EPOCH)
  const release: Release = {
    manifest,
    build: {
      sdk: sdk.version,
      kit: kit.version,
      // Immutable release metadata must be reproducible, so the time is the source commit's, normalised to UTC
      // so string and Date comparisons agree. Without history, SOURCE_DATE_EPOCH keeps it reproducible; failing
      // that, the build time (and publishedRelease below). Never a fixed epoch: installs order same-version
      // bundled releases by this time.
      at: new Date(
        committedAt || (Number.isSafeInteger(sourceEpoch) && sourceEpoch > 0 ? sourceEpoch * 1000 : Date.now())
      ).toISOString(),
      commit,
      hash: digest.digest('hex').slice(0, 8)
    },
    files: [...files].map(([path, data]) => ({ path, bytes: data.length, sha256: hash(data) }))
  }
  // Every deploy, with or without history: an unrelated commit or a kit bump must not restamp a
  // payload that is already published under this identity.
  const published = await publishedRelease(release)
  if (published) Object.assign(release, { manifest: published.release.manifest, build: published.release.build })
  const output = resolve(options.output ?? join(root, 'dist/cdn'))
  const target = join(output, 'apps', manifest.id, releaseId(release))
  if (await Bun.file(join(target, 'release.json')).exists())
    throw new Error(`Immutable release already exists: ${target}`)
  const temp = `${target}.building-${crypto.randomUUID()}`
  await mkdir(temp, { recursive: true })
  try {
    for (const [path, data] of files) await Bun.write(join(temp, path), data)
    await Bun.write(join(temp, 'release.json'), published?.text ?? JSON.stringify(release, null, 2))
    await Bun.write(join(temp, 'manifest.json'), JSON.stringify(release.manifest, null, 2))
    await rename(temp, target)
  } catch (e) {
    await rm(temp, { recursive: true, force: true })
    throw e
  }
  const index: Catalog = { apps: {} }
  for (const id of await readdir(join(output, 'apps'))) {
    const entries = []
    for (const identity of await readdir(join(output, 'apps', id))) {
      const file = Bun.file(join(output, 'apps', id, identity, 'release.json'))
      if (!(await file.exists())) continue
      const text = await file.text()
      const r: Release = JSON.parse(text)
      entries.push({ r, sha256: hash(text) })
    }
    entries.sort((a, b) => compareReleases(a.r, b.r))
    if (!entries.length) continue
    const { name, lane, author, repo, permissions } = entries[0]!.r.manifest
    index.apps[id] = {
      name,
      lane,
      author,
      repo,
      permissions,
      releases: entries.map(({ r, sha256 }) => ({
        release: releaseId(r),
        sdk: r.build.sdk,
        bytes: r.files.find((f) => f.path === 'app.html')!.bytes,
        // Without it the Store assumes the legacy icon-1024.png, which new releases no longer carry.
        icon:
          r.files.find((f) => f.path === 'icon-256.webp')?.path ??
          r.files.find((f) => f.path.startsWith('icon-'))?.path,
        sha256
      }))
    }
  }
  await mkdir(dirname(join(output, 'index.json')), { recursive: true })
  await Bun.write(join(output, 'index.json'), JSON.stringify(index, null, 2))
  return { release, html, target, bytes: files.get('app.html')!.length }
}

if (import.meta.main) {
  const result = await buildApp(process.argv[2] ?? 'packages/apps/notes', {
    dev: process.argv.includes('--dev'),
    output: process.env.IPDUO_BUILD_OUTPUT,
    entry: process.env.IPDUO_BUILD_ENTRY,
    experiment: process.argv.includes('--experiment')
  })
  console.log(JSON.stringify({ target: result.target, bytes: result.bytes, release: releaseId(result.release) }))
}
