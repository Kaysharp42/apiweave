/** What the install host could safely extract from a failure: only a code or HTTP status, never a message or address. */
export interface FirefoxInstallFailure {
  readonly code?: string
  readonly status?: number
  /** The loopback relay saw the upstream proxy refuse the login (407). */
  readonly loginRefused?: boolean
  /** The loopback relay could not connect to the upstream proxy. */
  readonly proxyUnreachable?: boolean
}

export const FIREFOX_INSTALL_NETWORK_MESSAGE =
  "The download server could not be reached. Check your connection, or the proxy in Settings → Network."
export const FIREFOX_INSTALL_PROXY_REFUSED_MESSAGE =
  "The proxy refused the sign-in. Check its user name and password in Settings → Network."
export const FIREFOX_INSTALL_CERTIFICATE_MESSAGE =
  "The download server's certificate is not trusted. If your network inspects traffic, add its certificate in Settings → Network."
export const FIREFOX_INSTALL_DISK_FULL_MESSAGE = "There is not enough disk space."
export const FIREFOX_INSTALL_WRITE_MESSAGE = "APIWeave could not write to its data folder."

const NO_CONNECTION_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT"])
const CERTIFICATE_CODE_RE = /^(?:CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_|ERR_TLS_)/

/** Turn a failure into the user's text, naming only a status or code and never an address or credential. */
export function firefoxInstallFailureMessage(failure: FirefoxInstallFailure): string {
  if (failure.loginRefused === true || failure.status === 407) return FIREFOX_INSTALL_PROXY_REFUSED_MESSAGE
  if (failure.code !== undefined && CERTIFICATE_CODE_RE.test(failure.code)) return FIREFOX_INSTALL_CERTIFICATE_MESSAGE
  if ((failure.code !== undefined && NO_CONNECTION_CODES.has(failure.code)) || failure.proxyUnreachable === true) {
    return FIREFOX_INSTALL_NETWORK_MESSAGE
  }
  if (failure.code === "ENOSPC") return FIREFOX_INSTALL_DISK_FULL_MESSAGE
  if (failure.code === "EACCES" || failure.code === "EPERM") return FIREFOX_INSTALL_WRITE_MESSAGE
  const detail = failure.status !== undefined ? String(failure.status) : (failure.code ?? "unknown")
  return `The download failed (${detail}). Try again, or run the command below.`
}

interface ErrorRecord {
  readonly code?: unknown
  readonly status?: unknown
  readonly message?: unknown
}

function errorRecord(error: unknown): ErrorRecord | undefined {
  return typeof error === "object" && error !== null ? (error as ErrorRecord) : undefined
}

function errorMessage(error: unknown, record: ErrorRecord | undefined): string | undefined {
  if (typeof record?.message === "string") return record.message
  if (error instanceof Error) return error.message
  return typeof error === "string" ? error : undefined
}

function codeFromMessage(message: string | undefined): string | undefined {
  if (message === undefined) return undefined
  if (/timed out after/i.test(message)) return "ETIMEDOUT"
  if (/server closed connection/i.test(message)) return "ECONNRESET"
  return undefined
}

/**
 * Extract only the diagnostic code or HTTP status from an error. The message
 * is never kept: Playwright's download errors include the full URL, which may
 * carry an address, and proxy errors may quote credentials.
 */
export function describeInstallError(error: unknown): FirefoxInstallFailure {
  const record = errorRecord(error)
  const message = errorMessage(error, record)
  const code = typeof record?.code === "string" && record.code !== "" ? record.code : codeFromMessage(message)
  if (code !== undefined) return { code }
  const status = typeof record?.status === "number" && Number.isInteger(record.status) ? record.status : statusFromMessage(message)
  return status === undefined ? {} : { status }
}

function statusFromMessage(message: string | undefined): number | undefined {
  if (message === undefined) return undefined
  const match = /\b(?:server returned code|status(?: code)?|returned code)\s+(\d{3})\b/i.exec(message)
  return match === null ? undefined : Number(match[1])
}
