import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function readConnection(directory) {
  const connection = JSON.parse(readFileSync(join(directory, 'connection.json'), 'utf8'))
  if (!connection.artifact?.entries || !connection.hostVersion)
    throw new Error('QA connection is missing its artifact or Host manifest')
  return connection
}

export function chromiumArgs(tlsPin) {
  const args = ['--proxy-server=direct://', '--proxy-bypass-list=*']
  if (tlsPin) args.push(`--ignore-certificate-errors-spki-list=${tlsPin}`)
  return args
}

export async function waitForPairingQr(page) {
  const image = page.locator('.dsrc-dialog[open] .dsrc-qr-code img')
  await image.waitFor({ state: 'visible', timeout: 20_000 })
  await image.evaluate((img) => img.decode())
}
