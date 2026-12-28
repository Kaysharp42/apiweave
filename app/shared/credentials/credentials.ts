/**
 * Credential heuristics shared by the main process (exports, imports, agent reads)
 * and the renderer (environment variable import, the AI prompt): whether a key
 * NAME says it holds a secret, and whether a string VALUE carries credential
 * material.
 */

/**
 * Key-name patterns deciding whether an object key *holds* a secret. Scoped to
 * key names (not values) to avoid over-redacting non-secret data like
 * request-token ids.
 */
const SECRET_KEY_PATTERNS: readonly RegExp[] = [
  /^api[_-]?key$/i,
  /^secret$/i,
  /^token$/i,
  /^password$/i,
  /^authorization$/i,
  /^auth[_-]/i,
  /[_-]?api[_-]?key$/i,
  /[_-]?secret$/i,
  /[_-]?token$/i,
  /[_-]?password$/i,
  /^access[_-]?token$/i,
  /^refresh[_-]?token$/i,
  /^private[_-]?key$/i,
  /^client[_-]?secret$/i,
  /[_-]key$/i,
  /[_-]auth$/i,
  /[_-]credential[s]?$/i,
  /[_-]private[_-]key$/i,
  /[_-]client[_-]secret$/i,
]

/** A count of tokens, as AI services name one: `max_tokens`, `totalTokens`, `token_count`. */
const TOKEN_COUNT_NAME_RE = /tokens$|token[_-]?count$/i
const PLAIN_NUMBER_RE = /^-?\d+(\.\d+)?$/

/** True for a number that counts tokens: no credential, although its name says token. */
export function isTokenCount(name: string, value: string): boolean {
  return TOKEN_COUNT_NAME_RE.test(name) && PLAIN_NUMBER_RE.test(value.trim())
}

/**
 * The narrower form for a header, query or form value, where a number is text:
 * a count is digits only.
 */
export function isDigitTokenCount(name: string, value: string): boolean {
  return TOKEN_COUNT_NAME_RE.test(name) && /^\d+$/.test(value)
}

/** True if a dict key name suggests it holds a secret value. */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERNS.some((pattern) => pattern.test(key))
}

// Credential shapes that must never leave the machine. Deliberately narrow:
// request bodies and header values are workflow config, and a broad heuristic
// (anything containing "token") empties the config it is meant to protect.
// A token of `/ + ~ =` too, but only a digit, `_`, `.` or `-` makes it one: "bearer and/or" is prose.
const BEARER_CREDENTIAL_PATTERN = /\bbearer\s+[a-zA-Z~+/]*[0-9_.-][a-zA-Z0-9_.~+/-]*=*/i
// Starts only at the head of a run, and only at its first `eyJ`: tried at every
// `eyJ`, a long run of them takes quadratic time. `$1` is what stands before it.
// The lookahead finds that `eyJ` and `\1` takes what it saw: a group repeated for
// each character overflows the stack on a run of millions of them.
// Three parts, or five when it is encrypted; the second is empty with `"alg":"dir"`.
const JWT_CREDENTIAL_PATTERN = /(?<![\w-])(?=([\w-]*?)eyJ)\1eyJ[\w-]+\.[\w-]*\.[\w-]+(?:\.[\w-]+){0,2}/
/** A space, as it stands in a text and in a form body. */
const PEM_SPACE = /(?: |\+|%20)/.source
/** A line break: real, written as `\n`, or percent-encoded as in a form body. */
const PEM_BREAK = /(?:\\[rn]|%0[ADad]|[\r\n])/.source
/**
 * A line such as `Proc-Type:` or `Comment:` above the text of a private key,
 * after a line break. It may hold a `-`.
 */
const KEY_HEADER_LINE = `(?:[\\t ]*${PEM_BREAK}){1,4}[\\t ]*[A-Za-z][A-Za-z0-9-]{0,30}(?::|%3[Aa])[^\\r\\n]{0,1000}?(?=${PEM_BREAK}|$)`
/** A private key in PEM, or a PGP private key block: its first line, its header lines and its text up to the next `-`. */
const PRIVATE_KEY_PATTERN = `-----BEGIN${PEM_SPACE}(?:[A-Z]{1,20}${PEM_SPACE}){0,4}PRIVATE${PEM_SPACE}KEY(?:${PEM_SPACE}BLOCK)?-----(?:${KEY_HEADER_LINE}){0,16}[^-]*`
/**
 * Prefixes a service gives only to its own keys. `{8}[\w-]*` and not `{8,}`, which
 * overflows the stack on a run of millions. Where a prefix is also the start of
 * ordinary names, such as `npm_config_…`, the whole form of the key is asked for.
 */
const PREFIXED_KEY_PATTERN = [
  /(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-|sk-(?:proj|ant)-|sk_test_)[\w-]{8}[\w-]*/,
  /npm_[A-Za-z0-9]{36}(?![\w-])/,
  /AIza[\w-]{35}(?![\w-])/,
  /AKIA[0-9A-Z]{16}(?![0-9A-Z])/,
  // With a digit: `ASIA` also starts words in capitals.
  /ASIA(?=[A-Z]{0,15}[0-9])[0-9A-Z]{16}(?![0-9A-Z])/,
].map((pattern) => pattern.source).join("|")
/**
 * Keys with such a prefix, and private keys. Read by the masking, not by exports.
 * A private key may stand right behind the `-----` of a certificate before it.
 */
const ISSUED_KEY_PATTERN = new RegExp(`()(?:(?<![\\w-])(?:${PREFIXED_KEY_PATTERN})|${PRIVATE_KEY_PATTERN})`)
const STRIPE_LIVE_KEY_PATTERN = /\b(?:sk|pk)_live_[A-Za-z0-9_-]+\b/i
/** True if a string holds a JSON Web Token. */
export function containsJwt(value: string): boolean {
  return JWT_CREDENTIAL_PATTERN.test(value)
}

/** A `{{...}}` reference span. */
export const REF_SPAN_RE = /\{\{[^{}]*\}\}/g

/**
 * The source of a pattern: a run of characters that are not in `ends`, in which a
 * `{{…}}` reference counts as one, whatever it holds. A group is repeated only at
 * a `{`: repeated for each character, it overflows the stack on a long run.
 */
export function runWithReferences(ends: string): string {
  return `[^${ends}{]*(?:(?:\\{\\{[^{}]*\\}\\}|\\{(?!\\{[^{}]*\\}\\}))[^${ends}{]*)*`
}

/**
 * True if a string carries credential material once its `{{...}}` references
 * are removed. Stripping first is what makes `Authorization: Bearer
 * {{secrets.TOKEN}}` a keeper while `{{env.SCHEME}} eyJhbGci...` is not: a
 * value is not laundered by having a reference somewhere else in it.
 */
export function containsCredentialMaterial(value: string): boolean {
  const literal = value.replace(REF_SPAN_RE, "")
  return BEARER_CREDENTIAL_PATTERN.test(literal)
    || JWT_CREDENTIAL_PATTERN.test(literal)
    || STRIPE_LIVE_KEY_PATTERN.test(literal)
}

/** `value` with every credential shape in it replaced by `mark`, and the rest as it was. */
export function hideCredentialShapes(value: string, mark: string): string {
  const hidden = [BEARER_CREDENTIAL_PATTERN, STRIPE_LIVE_KEY_PATTERN]
    .reduce((text, pattern) => text.replace(new RegExp(pattern, `${pattern.flags}g`), mark), value)
  return [JWT_CREDENTIAL_PATTERN, ISSUED_KEY_PATTERN]
    .reduce((text, pattern) => text.replace(new RegExp(pattern, "g"), (_, before: string) => before + mark), hidden)
}

/**
 * Any `{{...}}` placeholder a runtime interpolates against `env`/`variables`/
 * `prev`/`secrets` — a reference, not a literal. Round-trip redaction by value
 * (not key name) keys off this: a value that is one of these references holds
 * no secret and must survive a read verbatim, so `workflows_get` →
 * `workflows_patch` does not silently clobber `bearer.token: "{{variables.token}}"`,
 * `extractors.token: "response.body.token"`, or `body.password: "{{env.PASSWORD}}"`
 * with the `<SECRET>` literal. `{{funcName(...)}}` is intentionally out of scope: a function call only ever
 * yields a literal value, never the credential shape itself, and including it
 * risked false-positive preservation of opaque strings that happen to wrap in
 * braces.
 */
// Case-sensitive to match `substituteVariables`, which resolves `varPath.startsWith("env.")`
// etc. literally — `{{ENV.PASSWORD}}` is not a reference to the runtime, so redaction must
// not treat it as one either.
const INDIR_REF_RE = /\{\{\s*(?:env\.|variables\.|prev\b|secrets\.)/

export function containsIndirectionRef(value: string): boolean {
  return INDIR_REF_RE.test(value)
}

/**
 * Key names whose values are withheld from a payload leaving the app. Matched
 * against a camelCase-normalized key, so `apiKeys`, `userTokens` and
 * `masterKek` are caught the same way their snake_case spellings are.
 */
const SYNC_SENSITIVE_NAME_RE = /(?:^|[_-])(token|password|secret|api[_-]?key|private[_-]?key|client[_-]?secret|credential)s?$/

/**
 * Exact names that carry credentials without matching the pattern above:
 * transport auth/session headers, and this app's own vault field names (a
 * payload naming one of those is either a bug or a hostile import).
 * Exact-match on purpose — `cookies` is the config array holding cookie
 * entries, not a credential, and must survive.
 */
const SYNC_SENSITIVE_EXACT: ReadonlySet<string> = new Set([
  "authorization", "cookie", "set-cookie", "session", "sessionid", "sid", "jwt", "otp", "cvv",
  "ciphertext", "plaintext", "kek", "dek", "master_kek", "wrapped_dek", "hmac_secret",
  "secret_value", "encrypted_value", "encrypted_private_key",
])

/** True if a redacted payload must not carry a literal value under this key name. */
export function isSyncSensitiveKey(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").trim().toLowerCase()
  return isSecretKey(key) || SYNC_SENSITIVE_NAME_RE.test(normalized) || SYNC_SENSITIVE_EXACT.has(normalized)
}

/**
 * What a header, field or parameter is also hidden for, anywhere in its name,
 * where it is only read: exports and Git sync do not use this.
 */
const SENT_SENSITIVE_NAME_RE = /token|password|passwd|pwd|passphrase|secret|api[_-]?key|private[_-]?key|(?:access|auth)[_-]?key|credential|session|signature|authorization|authentication|cookie|jwt/i

/** Short names of credentials, which count only as a whole word: `db_pass`, not `bypass`. `auth` only ends a name. */
const SENT_SENSITIVE_WORD_RE = /(?:^|_)(?:pass|passcode|pin|totp|otp|pw|creds|(?:api|private|account|signing|encryption|primary|secondary)_?key)(?:_|$)|(?:^|_)auth$/
/** Names that say something about a credential, or a key that is none, although a word in them says otherwise. */
const DESCRIBING_NAME_RE = /_(?:type|timeout|rate|policy|duration|length)$|(?<!tokens?)_count$|(?:^|_)(?:idempotency|sort|foreign|partition)_key$|^client_auth$/

/** `userPass`, `User pass` and `user_pass` as `user_pass`. */
function wordsOf(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).join("_")
}

/** True if a copy made to be read must not show the value under this name. */
export function isSentSensitiveName(name: string): boolean {
  const words = wordsOf(name)
  if (DESCRIBING_NAME_RE.test(words)) return false
  return isSyncSensitiveKey(name) || SENT_SENSITIVE_NAME_RE.test(name) || SENT_SENSITIVE_WORD_RE.test(words)
}

/** Query parameters that sign somebody in or sign an address, under names too plain to hide anywhere else. */
export const ADDRESS_ONLY_NAME = /^(?:code|ticket|samlresponse|key|sig)$/i

/**
 * The one non-empty shape allowed under a sync-sensitive key: a value wired to
 * an `{{env.*}}`/`{{variables.*}}`/`{{prev...}}`/`{{secrets.*}}` slot on the
 * receiving machine, carrying no credential material of its own.
 */
export function isCredentialFreeReference(value: unknown): boolean {
  return typeof value === "string" && containsIndirectionRef(value) && !containsCredentialMaterial(value)
}

/**
 * True when a string is nothing but `{{...}}` references (whitespace aside).
 * Cookie values are held to this stricter bar than a header's `Bearer
 * {{...}}`: session material can hide behind one appended reference, so only a
 * value that is purely a slot survives.
 */
export function isReferenceOnlyValue(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.replace(REF_SPAN_RE, "").trim() === ""
}
