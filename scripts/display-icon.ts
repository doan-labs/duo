import { spawnSync } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Resize one authored 1024 px PNG into the display icon carried by a release or catalog. */
export async function displayIcon(source: string) {
  const target = join(tmpdir(), `duo-icon-${crypto.randomUUID()}.webp`)
  const args = [source, '-resize', '256x256', '-quality', '90', `webp:${target}`]
  try {
    const converted = ['magick', 'convert'].some(
      (command) => spawnSync(command, args, { stdio: 'ignore' }).status === 0
    )
    if (!converted) throw new Error('Icon resize requires ImageMagick (magick or convert)')
    return new Uint8Array(await readFile(target))
  } finally {
    await rm(target, { force: true })
  }
}
