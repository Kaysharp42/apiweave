import { MIN_MASKED_SECRET_LENGTH } from "../secret_masker"

/** A value typed into a password field, remembered under the placeholder secret its fill step uses. */
export interface RecordedPassword {
  readonly name: string
  readonly value: string
}

/**
 * What a recording compares typed text against. Held in main for the length
 * of one recording and never sent anywhere: only the templates built from it
 * leave.
 */
export interface RecordingValues {
  /** The selected environment's variables that are strings, name → value. */
  readonly env: Readonly<Record<string, string>>
  /** Every secret the workflow's scope chain resolves, name → plaintext. */
  readonly secrets: Readonly<Record<string, string>>
  /** The workflow variables the start address used, so a recorded address keeps the reference: name → value. */
  readonly addressVariables?: Readonly<Record<string, string>>
  /** Values typed into password fields in this recording. Kept inside the recording only. */
  readonly recordedPasswords?: readonly RecordedPassword[]
}

/** A fill's text as it may leave main. */
export type TemplatedText =
  /** Safe to send: literal text, possibly with `{{env.*}}` or `{{secrets.*}}` in it. */
  | { readonly kind: "value"; readonly value: string }
  /** The text ends in the start of a secret: sending it would send part of the secret. */
  | { readonly kind: "withheld" }
  /** A password that is no stored secret: the step gets a placeholder secret the user sets. */
  | { readonly kind: "unset" }
  /** The text holds `{{`: see {@link holdsBraces}. */
  | { readonly kind: "braces" }

/**
 * A run fills every `{{…}}` in a step, so text that came from a page or an
 * address is stored only without one. The placeholders a recording writes
 * itself are added after this is asked.
 */
export function holdsBraces(text: string): boolean {
  return text.includes("{{")
}

/** Page text, checks and secrets compare with whitespace trimmed and collapsed, NBSP included. */
function normalizeText(text: string): string {
  return text.replace(/[\s\u00a0]+/g, " ").trim()
}

/** The secret names whose value is exactly `text`, first by name so a recording is repeatable. */
function secretNamed(text: string, values: RecordingValues): string | undefined {
  const saved = Object.keys(values.secrets)
    .sort()
    .find((name) => values.secrets[name] === text)
  if (saved !== undefined) return saved
  if (text.length < MIN_MASKED_SECRET_LENGTH) return undefined
  return (values.recordedPasswords ?? [])
    .filter((password) => password.value === text)
    .map((password) => password.name)
    .sort()[0]
}

/** Secrets long enough to be masked in a run, normalised and longest first so a secret inside another is never matched first. */
function maskableSecrets(values: RecordingValues): Array<readonly [name: string, value: string]> {
  const entries: Array<readonly [name: string, value: string]> = []
  const seen = new Set<string>()
  const recorded = (values.recordedPasswords ?? []).map(({ name, value }) => [name, normalizeText(value)] as const)
  const source = [
    ...Object.entries(values.secrets)
      .map(([name, value]) => [name, normalizeText(value)] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
    ...recorded.sort(([a], [b]) => a.localeCompare(b)),
  ]
  for (const [name, value] of source) {
    if (value.length < MIN_MASKED_SECRET_LENGTH || seen.has(value)) continue
    seen.add(value)
    entries.push([name, value])
  }
  return entries.sort(([a, first], [b, second]) => second.length - first.length || a.localeCompare(b))
}

/** True when `text` contains a secret a run would mask. */
export function containsSecret(text: string, values: RecordingValues): boolean {
  const haystack = normalizeText(text)
  return maskableSecrets(values).some(([, value]) => haystack.includes(value))
}

/**
 * True when `text` contains a secret, ends in the start of one, or starts
 * with a secret cut after a leading number. For the page text a locator is
 * built from: Playwright shortens an element's name to a unique prefix, so a
 * button labelled `Key tok-123456` can be located by `Key tok-`, which is part
 * of the secret.
 */
export function showsSecret(text: string, values: RecordingValues): boolean {
  return containsSecret(text, values) || endsInSecretPrefix(text, values) || startsWithStrippedSecret(text, values)
}

/** Characters a page shows in place of a hidden one. An asterisk alone marks a required field. */
const MASKS = /[•●∙⚫⬤◦⦁*∗＊✱]/g

/**
 * True when `text` is a password typed in this recording with part of it
 * masked, as `hunt••••` or `••••er22`: what is left of it starts or ends the
 * password. Saved secrets do not count, so a row shown as `•••• 4242` keeps
 * working unless such a password was typed.
 */
export function showsMaskedPassword(text: string, values: RecordingValues): boolean {
  const masks = text.match(MASKS) ?? []
  if (masks.length === 0 || (masks.length === 1 && /[*∗＊✱]/.test(masks[0]!))) return false
  const rest = text.replace(MASKS, "").trim()
  if (rest.length < MIN_MASKED_SECRET_LENGTH) return false
  return (values.recordedPasswords ?? []).some(({ value }) => value.startsWith(rest) || value.endsWith(rest))
}

/** The kind of number Playwright drops beside a word boundary: digits, dots and commas. */
const TRAILING_NUMBER = /[^.,\w]([\d.,]+)$/
const LEADING_NUMBER = /^([\d.,]+)[^.,\w]/
/** Playwright keeps names up to 30 characters before shortening at a word boundary. */
const NAME_LIMIT = 30

/** `secret` without its trailing number Playwright drops, or null when it has none. */
function withoutTrailingNumber(secret: string): string | null {
  const match = TRAILING_NUMBER.exec(secret)
  if (match === null) return null
  const stripped = secret.slice(0, secret.length - (match[1]?.length ?? 0)).trimEnd()
  return stripped.length >= MIN_MASKED_SECRET_LENGTH ? stripped : null
}

/** `secret` without its leading number Playwright drops, or null when it has none. */
function withoutLeadingNumber(secret: string): string | null {
  const match = LEADING_NUMBER.exec(secret)
  if (match === null) return null
  const stripped = secret.slice((match[1] ?? "").length).trimStart()
  return stripped.length >= MIN_MASKED_SECRET_LENGTH ? stripped : null
}

/**
 * True when `text` starts with a secret minus a leading number Playwright
 * drops from a locator name. Saved secrets and typed passwords both count.
 */
function startsWithStrippedSecret(text: string, values: RecordingValues): boolean {
  const normalized = normalizeText(text)
  return maskableSecrets(values).some(([, secret]) => {
    const stripped = withoutLeadingNumber(secret)
    return stripped !== null && normalized.startsWith(stripped)
  })
}

/**
 * True when `text` ends in the beginning of a secret. This follows
 * Playwright's shortening (trimWordBoundary and suitableTextAlternatives in
 * playwright-core); recheck it whenever Playwright is upgraded. A text longer
 * than 30 characters is cut at a word boundary, and a trailing number beside a
 * punctuation character can be dropped; with only punctuation missing the cut
 * can land up to three characters earlier.
 *
 * Saved secrets keep their longer-standing suffix rule. A typed password's
 * start counts only when the text before it plus the whole password reaches
 * 30 characters (27 when only punctuation is missing), or when only a
 * Playwright trailing number is missing. Shorter tails than a run masks never
 * count.
 */
function endsInSecretPrefix(text: string, values: RecordingValues): boolean {
  const normalized = normalizeText(text)
  return endsInSavedSecretPrefix(normalized, values) || endsInTypedPasswordPrefix(normalized, values)
}

/** Saved secrets keep the suffix rule they have always had. */
function endsInSavedSecretPrefix(text: string, values: RecordingValues): boolean {
  for (const secret of Object.values(values.secrets).map(normalizeText)) {
    if (secret.length < MIN_MASKED_SECRET_LENGTH) continue
    if (endsInPrefix(text, secret, (tail) => tail.length >= MIN_MASKED_SECRET_LENGTH)) return true
  }
  return false
}

function endsInTypedPasswordPrefix(text: string, values: RecordingValues): boolean {
  for (const secret of new Set((values.recordedPasswords ?? []).map(({ value }) => normalizeText(value)))) {
    if (secret.length < MIN_MASKED_SECRET_LENGTH) continue
    const stripped = withoutTrailingNumber(secret)
    const matched = (tail: string): boolean => {
      if (tail.length < MIN_MASKED_SECRET_LENGTH) return false
      const missing = secret.slice(tail.length)
      const limit = /\w/.test(missing) ? NAME_LIMIT : NAME_LIMIT - 3
      return text.length - tail.length + secret.length >= limit || (stripped !== null && tail === stripped)
    }
    if (endsInPrefix(text, secret, matched)) return true
  }
  return false
}

/** True when a proper prefix of `secret` ends `text` and the prefix matches `accept`. */
function endsInPrefix(text: string, secret: string, accept: (tail: string) => boolean): boolean {
  for (let length = Math.min(text.length, secret.length - 1); length >= 0; length--) {
    const tail = text.slice(text.length - length)
    if (secret.startsWith(tail) && accept(tail)) return true
  }
  return false
}

/**
 * Turn the text the user typed into a field into what the workflow stores.
 *
 * - The whole text is a secret's value: `{{secrets.NAME}}`.
 * - A password field that matches no secret: `unset`. Its text is never sent,
 *   not even half typed.
 * - The whole text is an environment variable's value and at least as long as
 *   a value a run masks: `{{env.KEY}}`, so the test account's email typed from
 *   `TEST_EMAIL` stays tied to it. A shorter text stays literal, because `10`
 *   typed into a quantity field is not the environment's `PAGE_SIZE`.
 * - Otherwise the text itself, with any secret inside it replaced by its
 *   template, unless it holds braces of its own (`braces`) or ends in the
 *   start of a secret (`withheld`).
 */
export function templateFill(text: string, values: RecordingValues, password: boolean): TemplatedText {
  if (text === "") return { kind: "value", value: "" }
  const secret = secretNamed(text, values)
  if (secret !== undefined) return { kind: "value", value: `{{secrets.${secret}}}` }
  if (password) return { kind: "unset" }
  if (text.length >= MIN_MASKED_SECRET_LENGTH) {
    const variable = Object.keys(values.env)
      .sort()
      .find((key) => values.env[key] === text)
    if (variable !== undefined) return { kind: "value", value: `{{env.${variable}}}` }
  }
  if (holdsBraces(text)) return { kind: "braces" }
  let value = text
  for (const [name, secretValue] of maskableSecrets(values)) {
    const pattern = secretValue.split(" ").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\u00a0]+")
    value = value.replace(new RegExp(pattern, "g"), () => `{{secrets.${name}}}`)
  }
  const saved: RecordingValues = { env: values.env, secrets: values.secrets }
  return showsSecret(value, saved) ? { kind: "withheld" } : { kind: "value", value }
}

/**
 * Turn the text a check from the recorder toolbar expects into what the
 * workflow stores. Checks refuse `{{secrets.*}}`, so a text that is a secret,
 * of any length, or contains one cannot be recorded at all: null. Otherwise
 * the same rule as a fill: the whole text equal to an environment variable
 * (at least as long as a value a run masks) becomes `{{env.KEY}}`, anything
 * else stays as it is.
 */
export function templateCheck(text: string, values: RecordingValues): string | null {
  if (holdsBraces(text) || secretNamed(text, values) !== undefined || containsSecret(text, values) || startsWithStrippedSecret(text, values)) return null
  if (text.length < MIN_MASKED_SECRET_LENGTH) return text
  const variable = Object.keys(values.env)
    .sort()
    .find((key) => values.env[key] === text)
  return variable === undefined ? text : `{{env.${variable}}}`
}

/** True when `url` continues `prefix` at a boundary, so `http://host:80` never matches `http://host:8080`. */
function continuesAtBoundary(url: string, prefix: string): boolean {
  if (!url.startsWith(prefix)) return false
  const next = url.charAt(prefix.length)
  return prefix.endsWith("/") || next === "" || next === "/" || next === "?" || next === "#"
}

/** `text` with percent escapes decoded run by run (windows-1252, as browsers write old pages, when it is not UTF-8) and optionally `+` as a space. */
function decodeAddress(text: string, plusAsSpace: boolean): string {
  const spaced = plusAsSpace ? text.replace(/\+/g, " ") : text
  return spaced.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run)
    } catch {
      return new TextDecoder("windows-1252").decode(Buffer.from(run.replaceAll("%", ""), "hex"))
    }
  })
}

/** True when an address or selector contains a secret as written or after decoding its escapes. */
export function containsSecretInAddress(text: string, values: RecordingValues): boolean {
  if (containsSecret(text, values)) return true
  const spaced = decodeAddress(text, true)
  if (spaced !== text && containsSecret(spaced, values)) return true
  const plus = decodeAddress(text, false)
  return plus !== text && plus !== spaced && containsSecret(plus, values)
}

/**
 * A recorded page address with its start replaced by the environment variable
 * that holds it (`{{env.BASE_URL}}/login`), or by a workflow variable the
 * start address used, the longest such value winning.
 * Null when it contains a secret, as written or decoded: a navigate may not
 * carry `{{secrets.*}}`, so such an address cannot be recorded at all. Null too
 * when it holds braces of its own.
 */
export function templateUrl(url: string, values: RecordingValues): string | null {
  if (holdsBraces(url) || containsSecretInAddress(url, values)) return null
  const named = [
    ...Object.entries(values.env).map(([name, value]) => [`env.${name}`, value] as const),
    ...Object.entries(values.addressVariables ?? {}).map(([name, value]) => [`variables.${name}`, value] as const),
  ]
  const base = named
    .filter(([, value]) => /^https?:\/\//i.test(value) && continuesAtBoundary(url, value))
    .sort(([a, first], [b, second]) => second.length - first.length || a.localeCompare(b))[0]
  return base === undefined ? url : `{{${base[0]}}}${url.slice(base[1].length)}`
}
