import client from '../../scripts/browser/pairing.ts?carry-inline'
const scriptValue = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

export function pairingScript(
  words: Record<'zh' | 'en', Record<string, string>>,
  language: 'zh' | 'en',
  fingerprint: string | null,
  nodePublicKey: string | null,
): string {
  const args = [words, language, fingerprint, nodePublicKey].map(scriptValue)
  return `;(${client})(${args.join(',')})`
}
