import { spawnSync } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Resize one authored 1024 px PNG into the display icon carried by a release or catalog. */
export async function displayIcon(source: string) {
  const target = join(tmpdir(), `duo-icon-${crypto.randomUUID()}.webp`)
  const args = [source, '-resize', '256x256', '-quality', '90', `webp:${target}`]
  try {
    // A missing binary (spawn error) tries the next name; a binary that runs and fails is reported.
    let failure = ''
    const converted = ['magick', 'convert'].some((command) => {
      const run = spawnSync(command, args, { stdio: ['ignore', 'ignore', 'pipe'] })
      if (run.status === 0) return true
      if (!run.error) failure ||= `${command} exited ${run.status}: ${run.stderr.toString().trim().slice(0, 300)}`
      return false
    })
    if (!converted)
      throw new Error(
        failure
          ? `Icon resize of ${source} failed (${failure})`
          : 'Icon resize requires ImageMagick (magick or convert)'
      )
    return new Uint8Array(await readFile(target))
  } finally {
    await rm(target, { force: true })
  }
}
