/** Windows treats either slash as a separator, including in network and device prefixes. */
export function localWindowsPath(value: string): boolean {
  if (!/^[A-Za-z]:[\\/]/.test(value) || /[:*?"<>|\u0000-\u001f]/.test(value.slice(2))) return false
  return !value
    .slice(3)
    .split(/[\\/]/)
    .some(
      (part) =>
        /[. ]$/.test(part) || /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part),
    )
}
