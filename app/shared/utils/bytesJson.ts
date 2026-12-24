/**
 * JSON that keeps `Uint8Array` values, which IPC's structured clone carries
 * natively and plain JSON turns into an object of indexes. Sealed secrets are
 * the one payload that needs it.
 */
const BYTES_KEY = "__apiweaveBytes__"

function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function stringifyWithBytes(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry instanceof Uint8Array ? { [BYTES_KEY]: toBase64(entry) } : entry,
  )
}

export function parseWithBytes(text: string): unknown {
  return JSON.parse(text, (_key, entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return entry
    const encoded = (entry as { readonly [BYTES_KEY]?: unknown })[BYTES_KEY]
    if (typeof encoded !== "string" || Object.keys(entry).length !== 1) return entry
    return Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
  }) as unknown
}