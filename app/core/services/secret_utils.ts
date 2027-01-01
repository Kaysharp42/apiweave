/**
 * Secret detection + export sanitization.
 *
 * Only what export/import needs lives here: key-name secret detection, variable
 * sanitization (`<SECRET>` placeholder) and `{{secrets.NAME}}` reference
 * extraction. The fail-closed forbidden-key guard is shared with the semantic
 * merge, in `shared/workspace-repo/secret_storage.ts`. Masking resolved secret *values* out
 * of run results is the runner's job: see `core/runner/secret_masker.ts`.
 */

import { randomBytes } from "node:crypto"
import type { JsonValue } from "@shared/types/JsonValue"
import { containsCredentialMaterial, containsJwt, containsIndirectionRef, isCredentialFreeReference, isDigitTokenCount, isReferenceOnlyValue, isSecretKey, isSyncSensitiveKey, isTokenCount, REF_SPAN_RE, runWithReferences } from "@shared/credentials/credentials"
import { findMarkedPlaces, hideFragment, hideWorkflowCredentials } from "@shared/credentials/hide_workflow"
import { isForbiddenSecretStorageKey } from "@shared/workspace-repo/secret_storage"

/** Placeholder written in place of a redacted secret value. */
export const SECRET_PLACEHOLDER = "<SECRET>"

/**
 * Which consumer a sanitizer pass is serving. Both withhold every credential
 * value; they differ in what they do to the surrounding structure.
 *
 * - `export` — a workflow or `.aweproject` bundle leaving the app.
 *   Fail closed and drop, so nothing downstream can mistake a placeholder for a
 *   working credential.
 * - `agent-read` — a read crossing the local MCP bridge. Keep the shape intact
 *   (redacted values in place, not missing keys) so an agent can diff what it
 *   wrote against what was stored.
 * - `export-before-fragments` — `export` as it was while the `#…` part of an
 *   address was dropped. Only to recognise what was written then.
 * - `export-before-counts` — `export` as it was before that, while counts of
 *   tokens were withheld too. Only to recognise what was written then.
 */
export type SanitizeMode = "export" | "agent-read" | "export-before-fragments" | "export-before-counts"

/**
 * Value-level secret heuristic. Used by
 * import parsers to decide whether a header value, cookie, or body string looks
 * like it contains a secret and should be replaced with `[FILTERED]`. Intentionally
 * broader than `isSecretKey` (which is key-name-only for export sanitization).
 */
const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /bearer\s+[a-zA-Z0-9_\-\.]+/i,
  /api[_-]?key/i,
  /secret/i,
  /token/i,
  /password/i,
  /sk_live_/i,
  /pk_live_/i,
]

/** True if a string value heuristically contains a secret (for import sanitization). */
export function detectSecretsInValue(value: string): boolean {
  return SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value))
}

/** Value-level secret heuristic used by export sanitizers: import patterns plus a bare-JWT check. */
export function looksLikeSecretValue(value: string): boolean {
  return detectSecretsInValue(value) || containsJwt(value)
}

/**
 * Walk a record's own entries, dropping any whose key names secret *storage*
 * ({@link isForbiddenSecretStorageKey}) and transforming the rest. Every
 * redaction pass that recurses into records (export, agent-read) shares this
 * shape so a vault field can't survive one walk by accident of a hand-rolled
 * loop.
 */
export function mapForbiddenKeyFilteredEntries<V, T>(
  entries: Record<string, V>,
  transform: (key: string, value: V) => T,
): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [key, value] of Object.entries(entries)) {
    if (isForbiddenSecretStorageKey(key)) {
      continue
    }
    out[key] = transform(key, value)
  }
  return out
}

// Same grammar `substituteVariables` resolves: it trims the placeholder, so `{{ secrets.NAME }}` is a reference too.
const SECRET_REF_RE = /\{\{\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g

/** True when a string is exactly one `{{secrets.NAME}}` reference, in the same grammar the runner resolves. */
export function isSecretReference(value: string): boolean {
  return new RegExp(`^${SECRET_REF_RE.source}$`).test(value)
}

/* ------------------------------------------------------------------------- *
 * Payload redaction contract
 *
 * Secrets must not leave the app. A workflow or project export, an
 * `.aweproject` bundle, or any other payload handed out may carry only what
 * these predicates allow, and this is the one place that decision is made.
 *
 * The contract, stated once:
 *
 *   - Under a sync-sensitive key name, the only non-empty SCALAR allowed is a
 *     credential-free indirection reference. Everything else is blanked in
 *     place, keeping the key so the reader still sees which slot to fill.
 *   - A container under such a key is walked, not judged. Some sensitive names
 *     hold config rather than a value — `auth.apiKey` is `{key, value, in}` —
 *     so a container rejected outright would lose that block. Redaction may be
 *     stricter and blank a whole container (it does, for request bodies): it
 *     may withhold more than the named keys demand, never less.
 *   - Under any other key name, a string is kept unless it carries credential
 *     material outside of its `{{...}}` references.
 * ------------------------------------------------------------------------- */

/**
 * Lowercase stem a per-call placeholder is built from. Lowercase on purpose: a
 * reference in a URL *host* is normalised to lowercase by `URL`, and a
 * mixed-case token would come back unmatchable. A per-call random suffix makes
 * the full token collision-safe against real text that happens to contain the
 * stem.
 */
const URL_REFERENCE_TOKEN_STEM = "apiweave-ref-"

/**
 * What redaction counts as "already empty", and therefore always allowed under
 * a sync-sensitive key. Note what is absent: a number or boolean is not empty,
 * so `{"password": 0}` still has to be withheld.
 */
export function isEmptySyncValue(value: unknown): boolean {
  return value === undefined || value === null || value === ""
    || (Array.isArray(value) && value.length === 0)
    || (typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length === 0)
}

/**
 * The reference-preserving replacement shared by every redaction surface: a
 * credential-free `{{...}}` indirection keeps its value, everything else is
 * written back as `blank` (the empty string, `<SECRET>`, or `[FILTERED]`). Keeping
 * the slot is the point — a dropped variable or header orphans the
 * `{{variables.NAME}}`/`{{secrets.NAME}}` reference elsewhere in the workflow.
 */
export function referenceOrBlank(value: unknown, blank: string): JsonValue {
  return isCredentialFreeReference(value) ? (value as JsonValue) : blank
}

const TEMPLATED_URL_START_RE = /^\s*\{\{[^{}]*\}\}/

/**
 * True when a value is a URL built from a leading `{{...}}` base reference,
 * e.g. `{{env.BASE_URL}}/users?password=...`. The runtime supports prefixed
 * template bases, so redaction must too; otherwise the plain reference check
 * preserves the whole string and a literal credential in the query slips
 * through. A bare `{{env.BASE_URL}}` (no path or query) is not a URL template.
 */
export function isTemplatedUrl(value: string): boolean {
  const match = TEMPLATED_URL_START_RE.exec(value)
  if (match === null) {
    return false
  }
  return /[?/]/.test(value.slice(match[0].length))
}

/**
 * Sanitize an `extractors` mapping. Each value is a response path by schema, so
 * a valid path — or a `{{...}}` reference inside it — survives; a value that
 * carries credential material is withheld. Extractor *names* are exempt from
 * the sensitive-key rule (a `token` extractor names a variable, not a
 * credential), so this value scan is what keeps a pasted credential out.
 */
export function sanitizeExtractorValues(
  value: Record<string, JsonValue>,
  blank: string,
): Record<string, JsonValue> {
  const sanitized: Record<string, JsonValue> = {}
  for (const [name, path] of Object.entries(value)) {
    sanitized[name] = typeof path === "string" && containsCredentialMaterial(path) ? blank : path
  }
  return sanitized
}

/**
 * Redact a request body leaf-by-leaf, writing `blank` in place of each withheld
 * value. A body is workflow *config* that has to round-trip between devices, so
 * flattening it wholesale destroys the thing redaction is meant to protect;
 * only credential-shaped leaves are withheld. JSON bodies are walked
 * structurally, a non-JSON body is withheld whole only when it carries
 * credential material, and a body with nothing to redact comes back
 * byte-for-byte so redaction never shows up as a spurious diff. A number that
 * counts tokens (`"max_tokens": 50`) is not a credential and stays.
 *
 * Shared by the export bundler (which writes `<SECRET>`, so
 * {@link findRedactedPlaceholders} can catch that placeholder being written
 * back) and the import parsers (which write `[FILTERED]`). Only the blank token
 * differs: the same leaves are withheld whether the body is bundled or
 * imported.
 */
export function redactBodyLeaves(body: string, blank: string, keepsCounts = true): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return containsCredentialMaterial(body) ? blank : body
  }
  const tally: RedactionTally = { redacted: false, blank, keepsCounts }
  const sanitized = redactBodyValue(parsed, null, tally)
  return tally.redacted ? JSON.stringify(sanitized, null, 2) : body
}

/** Whether anything was withheld, so an untouched body can return verbatim. */
interface RedactionTally {
  redacted: boolean
  readonly blank: string
  readonly keepsCounts: boolean
}

/** True if a body field under a secret-like name is only a count, and is kept. */
function isKeptCount(name: string, value: unknown, tally: RedactionTally): boolean {
  return tally.keepsCounts && typeof value === "number" && isTokenCount(name, String(value))
}

function redactBodyValue(value: unknown, keyName: string | null, tally: RedactionTally): JsonValue {
  if (keyName !== null && isSyncSensitiveKey(keyName) && !isKeptCount(keyName, value, tally)) {
    return withheldBodyValue(value, tally)
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactBodyValue(item, null, tally))
  }
  if (isRecord(value)) {
    return redactBodyRecord(value, tally)
  }
  if (typeof value === "string") {
    return containsCredentialMaterial(value) ? blankBody(tally) : value
  }
  return value as JsonValue
}

function redactBodyRecord(record: Record<string, JsonValue>, tally: RedactionTally): JsonValue {
  // The sensitivity of a `{key, value}` pair lives in its sibling `key`, not in
  // the literal name `value`.
  const pairKey = record["key"]
  const pairSensitive = typeof pairKey === "string" && isSyncSensitiveKey(pairKey)
  const sanitized: Record<string, JsonValue> = {}
  for (const [key, child] of Object.entries(record)) {
    sanitized[key] = pairSensitive && key === "value" && !isKeptCount(pairKey, child, tally)
      ? withheldBodyValue(child, tally)
      : redactBodyValue(child, key, tally)
  }
  return sanitized
}

// In a body, a sensitive key name withholds its WHOLE value rather than its
// string leaves. Elsewhere a container under a sensitive name is walked and its
// leaves judged by name, which is what keeps `auth.apiKey`'s config block; but
// inside a request body there is no schema to lean on, so an opaque credential
// one level down (`{"apiKey":{"v":"..."}}`) would have no leaf name to catch it.
function withheldBodyValue(value: unknown, tally: RedactionTally): JsonValue {
  if (isEmptySyncValue(value) || isCredentialFreeReference(value)) {
    return value as JsonValue
  }
  return blankBody(tally)
}

function blankBody(tally: RedactionTally): JsonValue {
  tally.redacted = true
  return tally.blank
}

function isRecord(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Extract secret names from `{{secrets.NAME}}` placeholders in a string, and
 * from an http-request script's `aw.secrets.get("NAME")` calls.
 */
export function extractSecretRefsFromString(value: string): string[] {
  const names: string[] = []
  for (const match of value.matchAll(SECRET_REF_RE)) {
    if (match[1] !== undefined) names.push(match[1])
  }
  return [...names, ...scriptSecretNames(value)]
}

/**
 * Secret names a script reads with a literal `aw.secrets.get("NAME")`. A run
 * resolves its secrets before it starts — that is what the agent approval
 * prompt lists and what the masker scrubs — so a name computed at run time
 * reads `undefined`. Also matches the JSON-escaped form (`\"NAME\"`), so a
 * serialised node config can be scanned.
 */
export function scriptSecretNames(source: string): string[] {
  const names = new Set<string>()
  for (const match of source.matchAll(/\baw\.secrets\.get\(\s*\\?["'`]([A-Za-z_][A-Za-z0-9_]*)\\?["'`]\s*\)/g)) {
    names.add(match[1]!)
  }
  return [...names]
}

/**
 * Recursively replace values whose *key* matches a secret pattern with the
 * `<SECRET>` placeholder. Also inspects string values under innocuous keys
 * (e.g. a JWT or tokenized URL under `BASE_URL`) so a variables pass redacts
 * the same secret-looking values the deep export walk
 * ({@link sanitizeExportValue}) does, and strips credentials/query-string
 * secrets from URL-shaped strings.
 */
export function sanitizeVariablesForExport(data: Record<string, JsonValue>): Record<string, JsonValue> {
  return sanitizeVariables(data, true)
}

/**
 * {@link sanitizeVariablesForExport} with the `#…` part of an address dropped:
 * what run history stores, and what a file held before that part was kept.
 */
export function sanitizeVariablesWithoutFragments(data: Record<string, JsonValue>): Record<string, JsonValue> {
  return sanitizeVariables(data, false)
}

function sanitizeVariables(data: Record<string, JsonValue>, keepsFragments: boolean): Record<string, JsonValue> {
  return mapForbiddenKeyFilteredEntries(data, (key, value) => sanitizeExportVariableValue(value, key, keepsFragments))
}

/** One variable value: refs survive, secret-named keys and secret-shaped values are redacted. */
function sanitizeExportVariableValue(value: JsonValue, key: string | null, keepsFragments: boolean): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeExportVariableValue(item, null, keepsFragments))
  }
  if (isRecord(value)) {
    return mapForbiddenKeyFilteredEntries(value, (nestedKey, nestedValue) =>
      sanitizeExportVariableValue(nestedValue, nestedKey, keepsFragments))
  }
  if (typeof value !== "string") {
    return value
  }
  return sanitizeExportVariableString(value, key, keepsFragments)
}

/**
 * The string leaf of {@link sanitizeExportVariableValue}: URL-shaped, reference,
 * secret-named-key and secret-looking-value handling, in the order the
 * contract requires (see the case-by-case notes below).
 */
const ABSOLUTE_URL_START_RE = /^[a-z][a-z0-9+.-]*:\/\//i

/** Whether a string begins with a URL scheme and `//`: an absolute address. */
export function isAbsoluteUrl(value: string): boolean {
  return ABSOLUTE_URL_START_RE.test(value)
}

// Under a secret-named key, a URL-shaped value survives export only as a
// credential-free reference; a literal one is withheld whole rather than
// exported (the surgical URL redaction below handles the non-secret-key case).
function isLiteralSecretKeyUrl(value: string, key: string | null): boolean {
  return key !== null && isSecretKey(key) && !isCredentialFreeReference(value)
}

function sanitizeExportVariableString(value: string, key: string | null, keepsFragments: boolean): JsonValue {
  // URL-shaped: strip embedded credentials surgically rather than
  // nuking the whole value — a URL commonly contains "token"-ish substrings
  // (e.g. an `access_token` fragment key) that aren't the full secret. A
  // base-reference template (`{{env.BASE_URL}}/login?password=...`) is a URL
  // here too, or its literal query would be preserved as part of a
  // "reference". The URL walk is itself reference-aware, and running it before
  // the plain reference check is what stops a reference elsewhere in the URL
  // from laundering a literal secret query value (`?password=abc1234`).
  if (isAbsoluteUrl(value) || isTemplatedUrl(value)) {
    if (isLiteralSecretKeyUrl(value, key)) {
      return SECRET_PLACEHOLDER
    }
    return sanitizeUrlWithReferences(value, SECRET_PLACEHOLDER, isSecretKey, "", keepsFragments)
  }
  // A `{{...}}` indirection is a reference, not the secret, so it must be
  // checked before the key-name heuristic: `{{variables.token}}` under a key
  // literally named `token` is exactly the wiring export has to preserve. This
  // covers every namespace the runtime resolves, not just `{{secrets.*}}`.
  if (isCredentialFreeReference(value)) {
    return value
  }
  if (key !== null && isSecretKey(key)) {
    return SECRET_PLACEHOLDER
  }
  return looksLikeSecretValue(value) ? SECRET_PLACEHOLDER : value
}

const KEY_VALUE_EXPORT_FIELDS: ReadonlySet<string> = new Set([
  "headers",
  "queryParams",
  "pathVariables",
  "formDataEntries",
  "urlEncodedEntries",
])

/**
 * Redact an HTTP auth config's secret leaf (`bearer.token`, `basic.password`,
 * `apiKey.value`) by field path rather than by key-name heuristic — those leaves
 * are named generically (`value`, `token`) and would otherwise pass key-based
 * redaction unnoticed. A leaf that is a credential-free `{{env.*}}` /
 * `{{variables.*}}` / `{{prev...}}` / `{{secrets.*}}` reference survives in
 * every mode, the same as it already does for headers/cookies/body: it names a
 * slot, not the secret, so another user re-importing the bundle keeps their own
 * `{{variables.token}}` wiring instead of finding `<SECRET>` in its place.
 */
/** Auth sub-configs whose secret fields are `{{secrets.NAME}}` references only, by auth type. */
export const SECRET_REFERENCE_AUTH_FIELDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["oauth2", ["clientSecret", "tokenSecret"]],
  ["awsSigV4", ["secretAccessKey", "sessionToken"]],
  ["digest", ["password"]],
  ["jwt", ["secret"]],
]

function sanitizeAuthConfigForExport(auth: Record<string, JsonValue>, blank: string): Record<string, JsonValue> {
  const sanitized: Record<string, JsonValue> = { ...auth }
  const { bearer, basic, apiKey } = sanitized
  const leaf = (value: string): JsonValue => (isCredentialFreeReference(value) ? value : SECRET_PLACEHOLDER)
  if (isRecord(bearer) && typeof bearer["token"] === "string") {
    sanitized["bearer"] = { ...bearer, token: leaf(bearer["token"]) }
  }
  if (isRecord(basic) && typeof basic["password"] === "string") {
    sanitized["basic"] = { ...basic, password: leaf(basic["password"]) }
  }
  if (isRecord(apiKey) && typeof apiKey["value"] === "string") {
    sanitized["apiKey"] = { ...apiKey, value: leaf(apiKey["value"]) }
  }
  // These secret fields hold only `{{secrets.NAME}}` references (the schema
  // refuses a literal); anything else takes `blank`, which an export leaves
  // empty so the bundle still imports.
  for (const [type, fields] of SECRET_REFERENCE_AUTH_FIELDS) {
    const config = sanitized[type]
    if (!isRecord(config)) continue
    const redacted = { ...config }
    for (const field of fields) {
      if (config[field] !== undefined && config[field] !== "") redacted[field] = referenceOrBlank(config[field], blank)
    }
    sanitized[type] = redacted
  }
  return sanitized
}

/**
 * Redact `FileUpload.value` (the base64 payload or local filesystem path) from
 * an export bundle, keeping name/type/fieldName/mimeType/description so
 * the attachment slot round-trips. A `variable` reference just names a
 * workflow variable, not file content, so it passes through unredacted.
 */
function sanitizeFileUploadsForExport(items: readonly JsonValue[]): JsonValue[] {
  return items.map((item) => {
    if (!isRecord(item)) return item
    if (item["type"] === "variable") return item
    return { ...item, value: SECRET_PLACEHOLDER }
  })
}

/**
 * Redact a `{key, value}` pair array (HTTP headers/cookies/query params/etc.).
 *
 * `export` drops entries whose key names a secret and whose value is a literal,
 * so an imported bundle forces the operator to re-enter the credential rather
 * than sending a placeholder upstream (a `{{...}}` reference still survives);
 * `redactAllValues` additionally blanks every remaining value regardless of key
 * name (used for cookies, which routinely carry session material under
 * non-secret-looking names).
 *
 * `agent-read` never drops an entry. An agent reading back what it just wrote
 * has to be able to tell "the header is stored, its value is withheld" from
 * "the header was silently discarded" — dropping makes a read useless as a
 * write confirmation, and the value is redacted either way.
 */
function sanitizeKeyValueArray(items: readonly JsonValue[], redactAllValues: boolean, mode: SanitizeMode): JsonValue[] {
  const sanitized: JsonValue[] = []
  for (const item of items) {
    const entry = sanitizeKeyValueEntry(item, redactAllValues, mode)
    if (entry !== undefined) sanitized.push(entry)
  }
  return sanitized
}

/** A header or parameter whose name says it holds a secret. The digits of a token count do not. */
function isSecretParameter(name: string, value: string): boolean {
  return isSecretKey(name) && !isDigitTokenCount(name, value)
}

/** Whether a pair's name says it holds a secret. `keepsCounts` excuses the digits of a token count. */
function pairNamesSecret(key: JsonValue | undefined, value: string, keepsCounts: boolean): boolean {
  return typeof key === "string" && (keepsCounts ? isSecretParameter : isSecretKey)(key, value)
}

/** One `{key, value}` entry, or `undefined` when export mode drops a literal secret entry. */
function sanitizeKeyValueEntry(
  item: JsonValue,
  redactAllValues: boolean,
  mode: SanitizeMode,
): JsonValue | undefined {
  if (!isRecord(item)) return item
  const value = item["value"]
  if (typeof value !== "string") return item
  // Cookies (`redactAllValues`) are no place for a count.
  const secretKey = pairNamesSecret(item["key"], value, !redactAllValues && mode !== "export-before-counts")
  if (isPreservedReferenceValue(value, redactAllValues)) {
    return item
  }
  // Export still drops a literal secret-named entry (rather than writing a
  // placeholder the operator might send upstream); an agent read keeps it.
  if (secretKey && mode !== "agent-read") return undefined
  return withholdsPairValue(value, secretKey, redactAllValues)
    ? { ...item, value: SECRET_PLACEHOLDER }
    : item
}

// A credential-free `{{...}}` reference is the slot's wiring, not the secret,
// so it survives even under a secret-named key that export would otherwise
// drop outright. Cookies (redactAllValues) trust only a value that is purely
// the reference.
function isPreservedReferenceValue(value: string, redactAllValues: boolean): boolean {
  return isCredentialFreeReference(value) && (!redactAllValues || isReferenceOnlyValue(value))
}

/**
 * Whether a `{key, value}` pair's value must be withheld.
 *
 * `redactAllValues` (cookies) withholds values even when their key name looks
 * harmless — session material hides under names that look benign — but a value
 * that is purely a `{{...}}` indirection reference still names a slot and
 * survives. Otherwise only a secret-named key withholds, and even then a
 * credential-free `{{...}}` indirection reference in any
 * namespace (env, variables, prev, secrets) survives: it is a reference, not
 * the secret, and seeing it is how an agent knows which slot a credential
 * binds to. A reference string that also carries credential material outside
 * its `{{...}}` span (e.g. a stray JWT appended to it) is still withheld.
 */
function withholdsPairValue(value: string, secretKey: boolean, redactAllValues: boolean): boolean {
  if (redactAllValues) return true
  if (isCredentialFreeReference(value)) return false
  return secretKey
}

/**
 * Redact an HTTP request body for an agent read. A body is workflow *config*,
 * not run evidence: blanket-replacing it with `<SECRET>` tells the agent nothing
 * about whether its write landed, and — because `<SECRET>` is a valid string for
 * `HTTPNodeDataSchema.body` — poisons any read/modify/write round trip.
 *
 * So redact structurally instead: parse the body as JSON and blank only the
 * leaves whose key names a secret or whose value looks like a credential,
 * keeping `{{...}}` references in any namespace (env, variables, prev, secrets)
 * intact. A body that isn't JSON gets the value-level heuristic applied to the
 * whole string. When nothing needed redacting the original string is returned
 * verbatim, so re-formatting never shows up as a spurious diff.
 */
function sanitizeBodyForAgentRead(body: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return looksLikeSecretValue(body) && !containsIndirectionRef(body) ? SECRET_PLACEHOLDER : body
  }
  let redacted = false
  const walk = (value: unknown, keyName: string | null): unknown => {
    if (Array.isArray(value)) return value.map((item) => walk(item, keyName))
    if (isRecord(value)) {
      const out: Record<string, JsonValue> = {}
      for (const [key, child] of Object.entries(value)) out[key] = walk(child, key) as JsonValue
      return out
    }
    if (typeof value !== "string") return value
    if (containsIndirectionRef(value)) return value
    if ((keyName !== null && isSecretKey(keyName)) || looksLikeSecretValue(value)) {
      redacted = true
      return SECRET_PLACEHOLDER
    }
    return value
  }
  const sanitized = walk(parsed, null)
  return redacted ? JSON.stringify(sanitized, null, 2) : body
}

/**
 * Strip credentials and tokens embedded in a URL: userinfo, the fragment (OAuth
 * implicit-flow tokens live in `#access_token=`), a path segment that looks
 * like a credential, and the value of every query parameter whose name is
 * secret-like or whose value looks like a credential. Other parameters are
 * kept. `{{...}}` references are preserved byte-for-byte (see
 * {@link sanitizeUrlWithReferences}). A value that does not parse as a URL is
 * withheld whole only when it carries credential material.
 *
 * Applied to a browser step's address-valued evidence in an agent read
 * (`run_evidence.ts`). A file that leaves the app keeps the `#…` part instead
 * ({@link sanitizeUrlWithReferences}), as an agent read of a `url` field does,
 * which marks what this drops. `keepsCounts` leaves the digits of a token count
 * in the query.
 */
export function sanitizeUrlForExport(value: string, keepsCounts = false): string {
  return sanitizeUrlWithReferences(value, SECRET_PLACEHOLDER, keepsCounts ? isSecretParameter : isSecretKey)
}

/**
 * The shared URL redactor, parameterized by the `blank` token and which key
 * names count as sensitive; {@link sanitizeUrlForExport} fixes both for an
 * export bundle.
 *
 * A `URL` round-trip reconstructs its query string through `URLSearchParams`,
 * which percent-encodes the braces of a `{{variables.token}}` reference and
 * silently breaks runtime substitution. So reference spans are swapped for
 * per-call lowercase tokens before parsing and written back after serialization:
 * the reference text is preserved exactly, while a value that also carries
 * credential material is still withheld (a reference never launders a literal).
 *
 * A scheme-less template base (`{{env.BASE_URL}}/login?password=...`) is parsed
 * behind a throwaway `http://` scheme and that prefix is stripped again, so a
 * literal credential in a templated URL is redacted instead of preserved whole.
 *
 * `keepsFragment` is for a file: the `#…` part is judged by itself
 * ({@link exportFragment}), and the address before it as without one. A marked
 * copy (`removed`) always keeps it.
 */
export function sanitizeUrlWithReferences(
  value: string,
  blank: string,
  isSensitiveKey: (key: string, value: string) => boolean,
  removed = "",
  keepsFragment = false,
): string {
  // A marked copy is read and saved again: a route such as `#/login` has to survive it.
  const hash = removed === "" ? -1 : value.indexOf("#")
  if (hash >= 0) {
    const address = value.slice(0, hash)
    return sanitizeUrlWithReferences(address, blank, isSensitiveKey, removed) + hideFragment(address, value.slice(hash), removed)
  }
  const { tokenized, restore } = tokenizeUrlReferences(value)
  const parsed = parseTokenizedUrl(tokenized, value)
  if (parsed === undefined) {
    return containsCredentialMaterial(value) ? blank : value
  }
  const { url, syntheticScheme } = parsed

  const cut = keepsFragment ? tokenized.indexOf("#") : -1
  // So that dropping it does not count as a change: an address with nothing to withhold stays as typed.
  if (cut >= 0) url.hash = ""
  const componentsChanged = redactUrlComponents(url, removed, restore)
  const queryChanged = redactUrlQueryParams(url, blank, isSensitiveKey, restore)
  const typed = restore(cut < 0 ? tokenized : tokenized.slice(0, cut))
  let address = typed
  if (componentsChanged || queryChanged) {
    const serialized = url.toString()
    address = restore(syntheticScheme !== "" && serialized.startsWith(syntheticScheme)
      ? serialized.slice(syntheticScheme.length)
      : serialized)
  }
  return cut < 0 ? address : address + exportFragment(typed, restore(tokenized.slice(cut)), isSensitiveKey)
}

/** One `name=value` of a `#…` part. */
const FRAGMENT_PARAMETER_RE = new RegExp(`([?&#])([^=&#?]+)=(?=[^&#])(${runWithReferences("&#")})`, "g")

/** `text` as a server would read it: `+` and `%XX` decoded, whatever else is around them. */
function percentDecoded(text: string): string {
  return text.replace(/\+/g, " ").replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

/**
 * The `#…` part of an address as a file holds it: what a copy made to be read
 * shows of it, with `<SECRET>` for each credential. A file also withholds what
 * the rest of an export does: a value under a secret-like parameter name, and a
 * token that a reference splits. A credential that shows only once the part is
 * percent-decoded takes the whole part.
 */
function exportFragment(address: string, fragment: string, isSensitiveKey: (key: string, value: string) => boolean): string {
  const read = (text: string) => hideWorkflowCredentials(text, SECRET_PLACEHOLDER, "url") as string
  const shown = read(hideFragment(address, fragment, SECRET_PLACEHOLDER))
  const whole = `#${SECRET_PLACEHOLDER}`
  // A URL parser drops tabs and line breaks, so they must not split a credential either.
  const decoded = percentDecoded(fragment.replace(/[\t\n\r]/g, ""))
  if (decoded !== fragment && read(`?${decoded.slice(1)}`) !== `?${percentDecoded(shown).slice(1)}`) return whole
  const named = shown.replace(FRAGMENT_PARAMETER_RE, (all, separator: string, name: string, value: string) =>
    value === SECRET_PLACEHOLDER || isCredentialFreeReference(value) || !isSensitiveKey(percentDecoded(name), value)
      ? all
      : `${separator}${name}=${SECRET_PLACEHOLDER}`)
  return containsCredentialMaterial(named) ? whole : named
}

/** Swap `{{...}}` reference spans for per-call tokens a `URL` round-trip won't mangle. */
function tokenizeUrlReferences(value: string): { tokenized: string; restore: (text: string) => string } {
  const references: string[] = []
  const stem = `${URL_REFERENCE_TOKEN_STEM}${randomBytes(4).toString("hex")}-`
  const tokenPattern = new RegExp(`${stem}(\\d+)`, "g")
  const tokenized = value.replace(REF_SPAN_RE, (match) => {
    const token = `${stem}${references.length}`
    references.push(match)
    return token
  })
  const restore = (text: string): string =>
    text.replace(tokenPattern, (match, index: string) => references[Number(index)] ?? match)
  return { tokenized, restore }
}

/**
 * Parse the tokenized value as a `URL`, retrying behind a throwaway
 * `http://` scheme for a scheme-less template base. `undefined` means neither
 * parse succeeded, so the caller falls back to the plain value-level heuristic.
 */
function parseTokenizedUrl(
  tokenized: string,
  original: string,
): { url: URL; syntheticScheme: string } | undefined {
  try {
    return { url: new URL(tokenized), syntheticScheme: "" }
  } catch {
    if (!isTemplatedUrl(original)) {
      return undefined
    }
    try {
      return { url: new URL(`http://${tokenized}`), syntheticScheme: "http://" }
    } catch {
      return undefined
    }
  }
}

/**
 * Strip userinfo, fragment and any credential-looking path segment, putting
 * `mark` where a login or a segment was; a marked copy and a file bring no
 * fragment here, and a marked copy keeps a login made of references only.
 * Returns whether it changed anything.
 */
function redactUrlComponents(url: URL, mark: string, restore: (text: string) => string): boolean {
  let changed = false
  const login = [url.username, url.password].filter((part) => part !== "")
  if (login.length > 0 && (mark === "" || !login.every((part) => isReferenceOnlyValue(restore(part))))) {
    url.username = mark
    url.password = ""
    changed = true
  }
  if (url.hash !== "") {
    url.hash = ""
    changed = true
  }
  const sanitizedPath = url.pathname
    .split("/")
    .map((segment) => (containsCredentialMaterial(segment) ? mark : segment))
    .join("/")
  if (sanitizedPath !== url.pathname) {
    url.pathname = sanitizedPath
    changed = true
  }
  return changed
}

/** Blank a sensitive-key or credential-looking query value in place. Returns whether it changed anything. */
function redactUrlQueryParams(
  url: URL,
  blank: string,
  isSensitiveKey: (key: string, value: string) => boolean,
  restore: (text: string) => string,
): boolean {
  // Iterate *entries*, not keys: `get(key)`/`set(key, ...)` collapses duplicate
  // parameters, which would let `?password={{variables.p}}&password=literal`
  // keep the literal behind the first (reference) value.
  let queryChanged = false
  const sanitizedEntries = [...url.searchParams.entries()].map(([key, queryValue]) => {
    const original = restore(queryValue)
    if (isCredentialFreeReference(original)) {
      return [key, queryValue] as const
    }
    if (isSensitiveKey(key, original) || containsCredentialMaterial(original)) {
      queryChanged = true
      return [key, blank] as const
    }
    return [key, queryValue] as const
  })
  if (queryChanged) {
    url.search = ""
    for (const [key, queryValue] of sanitizedEntries) {
      url.searchParams.append(key, queryValue)
    }
  }
  return queryChanged
}

/** A URL's scheme and authority up to its last `@`: the userinfo a URL can embed. */
const URL_USERINFO_RE = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/?#]*@/

/**
 * A URL as run history keeps it — what every captured evidence URL (a browser
 * step's page, an inspected page, a request's metadata) goes through, after
 * the run's own secret-value masker.
 *
 * Only embedded userinfo (`user:password@`) is dropped: it is credential
 * syntax by definition. The path, query and fragment are kept exactly as
 * visited, because they are what says which page it was and which filters
 * were applied. A value a server puts in an address — a sign-in code, a signed
 * link, a session id — is therefore stored as it was; the run's own
 * `{{secrets.*}}` values are masked wherever they appear. The tutorial and
 * the MCP guide say so where testers and agents read run history. The address of
 * a sent request hides credential parameters too: `storedAddress`.
 */
export function redactUrlForRunHistory(value: string): string {
  return value.replace(URL_USERINFO_RE, "$1")
}

/**
 * Deep export/read sanitizer for arbitrary workflow-shaped JSON (node configs,
 * `nodeTemplates`, full workflow/project payloads). Unlike {@link sanitizeVariablesForExport}
 * (key-name-only, one level of dict recursion), this also recurses arrays and
 * understands the concrete HTTP config shape — `{key,value}` pair arrays, `auth`
 * sub-objects, `url`, and `body` — so credentials stored in those structural
 * positions are redacted even when the leaf key name itself (`value`, `token`)
 * doesn't look secret out of context.
 */
export function sanitizeExportValue(data: JsonValue): JsonValue {
  return sanitizeValue(data, "export")
}

/**
 * {@link sanitizeExportValue} as it was before the `#…` part of an address was
 * kept. A workspace repository may still hold files written that way, and an
 * import must see that they are the stored value withheld, not a change to it.
 */
export function sanitizeExportValueBeforeFragments(data: JsonValue): JsonValue {
  return sanitizeValue(data, "export-before-fragments")
}

/**
 * {@link sanitizeExportValue} as it was before counts of tokens were kept. A
 * workspace repository may still hold files written that way, and an import
 * must see that they are the stored value withheld, not a change to it.
 */
export function sanitizeExportValueBeforeCounts(data: JsonValue): JsonValue {
  return sanitizeValue(data, "export-before-counts")
}

/**
 * The read sanitizer for the MCP bridge. Same secret-safety floor as
 * {@link sanitizeExportValue} — no credential value ever crosses the wire — but
 * structure-preserving, because an agent's only way to confirm a write landed is
 * to read it back. Where the export mode drops a secret-named header entry and
 * flattens every body to `<SECRET>`, this mode keeps the entry with a redacted
 * value and redacts bodies leaf-by-leaf. See {@link sanitizeKeyValueArray} and
 * {@link sanitizeBodyForAgentRead}.
 *
 * On top of that, what a user typed is read by the same rules as the AI prompt
 * of the JSON editor: by name in every kind of body, script and browser step.
 */
export function sanitizeAgentReadValue(data: JsonValue): JsonValue {
  return hideTypedContent(sanitizeValue(data, "agent-read"))
}

/** The fields of a response that hold what a user typed into a workflow, a preset or an environment. */
const TYPED_CONTENT_FIELDS: ReadonlySet<string> = new Set(["config", "variables", "label", "description", "swaggerDocUrl"])

function hideTypedContent(data: JsonValue): JsonValue {
  if (Array.isArray(data)) return data.map(hideTypedContent)
  if (!isRecord(data)) return data
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [
    key,
    TYPED_CONTENT_FIELDS.has(key)
      ? hideWorkflowCredentials(value, SECRET_PLACEHOLDER, key) as JsonValue
      : hideTypedContent(value),
  ]))
}

/**
 * What stands where something is taken out of a structure. A read may be written
 * back, which must be refused rather than lose what was there; an export drops it.
 */
function removedMark(mode: SanitizeMode): string {
  return mode === "agent-read" ? SECRET_PLACEHOLDER : ""
}

/**
 * Per-field rules, keyed by the field name they claim. A rule returns
 * `undefined` for "not my shape" so the caller falls through to the generic
 * walk — table lookup rather than an if/else ladder, so adding a structural
 * field is one entry instead of another branch.
 */
const FIELD_SANITIZERS: Readonly<Record<string, (value: JsonValue, mode: SanitizeMode) => JsonValue | undefined>> = {
  auth: (value, mode) => (isRecord(value) ? sanitizeAuthConfigForExport(value, removedMark(mode)) : undefined),
  fileUploads: (value) => (Array.isArray(value) ? sanitizeFileUploadsForExport(value) : undefined),
  cookies: (value, mode) => (Array.isArray(value) ? sanitizeKeyValueArray(value, true, mode) : undefined),
  // Extractor values are response paths ("response.body.data.access_token") by
  // schema definition — never credentials — and the `token`-ish variable names
  // they map from would otherwise be redacted by the key-name heuristic below.
  // The path itself is still scanned: a credential pasted as a path is withheld
  // so it cannot ride an export bundle.
  extractors: (value) => (isRecord(value) ? sanitizeExtractorValues(value, SECRET_PLACEHOLDER) : undefined),
  url: (value, mode) => typeof value === "string"
    ? sanitizeUrlWithReferences(value, SECRET_PLACEHOLDER, mode === "export-before-counts" ? isSecretKey : isSecretParameter, removedMark(mode), mode === "export")
    : undefined,
  // Export redacts a body leaf-by-leaf rather than flattening it to the
  // placeholder. A body is workflow config, and the bundle it lands in is what
  // rebuilds that workflow on another machine — flattening loses every request
  // payload in the project and, because `<SECRET>` is a valid string for
  // `HTTPNodeDataSchema.body`, re-importing it writes the placeholder back as
  // if it were real config. The credential floor is unchanged: the same
  // predicates decide what a body may carry as decide every other field.
  body: (value, mode) => {
    if (typeof value !== "string" || value.trim().length === 0) return undefined
    return mode === "agent-read" ? sanitizeBodyForAgentRead(value) : redactBodyLeaves(value, SECRET_PLACEHOLDER, mode !== "export-before-counts")
  },
  // A GraphQL request's variables are JSON text, redacted the way a body is.
  graphql: (value, mode) => {
    if (!isRecord(value)) return undefined
    const sanitized = sanitizeValue(value, mode) as Record<string, JsonValue>
    const variables = FIELD_SANITIZERS["body"]!(value["variables"] ?? "", mode)
    return variables === undefined ? sanitized : { ...sanitized, variables }
  },
  // A JSON-RPC request's params are JSON text (object or array), redacted the way a body is.
  jsonrpc: (value, mode) => {
    if (!isRecord(value)) return undefined
    const sanitized = sanitizeValue(value, mode) as Record<string, JsonValue>
    const params = FIELD_SANITIZERS["body"]!(value["params"] ?? "", mode)
    return params === undefined ? sanitized : { ...sanitized, params }
  },
}

/** The redacted form of one field, or `undefined` when no structural rule applies. */
function sanitizeField(key: string, value: JsonValue, mode: SanitizeMode): JsonValue | undefined {
  const byName = FIELD_SANITIZERS[key]?.(value, mode)
  if (byName !== undefined) return byName
  if (KEY_VALUE_EXPORT_FIELDS.has(key) && Array.isArray(value)) {
    return sanitizeKeyValueArray(value, false, mode)
  }
  if (typeof value === "string" && isSecretKey(key)) {
    return isCredentialFreeReference(value) ? value : SECRET_PLACEHOLDER
  }
  return undefined
}

/** `typed` says that `data` is inside a field a user typed into, which a reader may write back. */
function sanitizeValue(data: JsonValue, mode: SanitizeMode, typed = false): JsonValue {
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeValue(item, mode, typed))
  }
  if (!isRecord(data)) {
    return data
  }
  const sanitized: Record<string, JsonValue> = {}
  for (const [key, value] of Object.entries(data)) {
    if (isForbiddenSecretStorageKey(key)) {
      // Elsewhere such a key can be a node's id, and is left out as before.
      if (typed && removedMark(mode) !== "") sanitized[key] = removedMark(mode)
      continue
    }
    sanitized[key] = sanitizeField(key, value, mode) ?? sanitizeValue(value, mode, typed || TYPED_CONTENT_FIELDS.has(key))
  }
  return sanitized
}

/**
 * Find where a caller is writing back a value it read through a redacting
 * surface. `<SECRET>` is never a legitimate stored value — it is what a read
 * substituted for one — so persisting it silently replaces a working credential
 * with a literal that will be sent upstream verbatim on the next run.
 *
 * Returns the dotted paths of every offending leaf (empty when clean) so the
 * caller can name them instead of failing with "invalid input".
 */
export function findRedactedPlaceholders(data: JsonValue, basePath = ""): string[] {
  return findMarkedPlaces(data, SECRET_PLACEHOLDER, basePath)
}

/** A secret reference recorded in an export bundle (name + which scope owns it). */
export interface SecretReference {
  readonly name: string
  readonly scopeType: string
  readonly scopeId: string
}

/**
 * Walk a JSON-like structure collecting every `{{secrets.NAME}}` reference into
 * `into`, deduped by (name, scopeType, scopeId) via `seen`. Descends through
 * objects, arrays and nested strings.
 */
export function collectSecretRefs(
  data: JsonValue,
  scopeType: string,
  scopeId: string,
  into: SecretReference[],
  seen: Set<string>,
): void {
  if (typeof data === "string") {
    for (const name of extractSecretRefsFromString(data)) {
      const dedupeKey = `${name}\0${scopeType}\0${scopeId}`
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey)
        into.push({ name, scopeType, scopeId })
      }
    }
  } else if (Array.isArray(data)) {
    for (const item of data) collectSecretRefs(item, scopeType, scopeId, into, seen)
  } else if (isRecord(data)) {
    for (const value of Object.values(data)) collectSecretRefs(value, scopeType, scopeId, into, seen)
  }
}
