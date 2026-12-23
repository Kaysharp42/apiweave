/**
 * The current name for each of the 19 time zones V8 still reports by an old
 * alias. Firefox refuses these old names, so a stored zone is mapped to the
 * name both engines accept before it reaches a browser context.
 */
const CURRENT: Readonly<Record<string, string>> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
}

const TIME_ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/
const MAX_TIME_ZONE_LENGTH = 64

/** The tag reduced to language, script and region; undefined when it is not a language this machine knows. */
export function browserLocale(tag: string): string | undefined {
  try {
    const parsed = new Intl.Locale(tag)
    const canonical = [parsed.language, parsed.script, parsed.region].filter((part): part is string => part !== undefined).join("-")
    return Intl.DateTimeFormat.supportedLocalesOf(canonical).length > 0 ? canonical : undefined
  } catch {
    return undefined
  }
}

interface LocaleParts {
  readonly language: string
  readonly script?: string
  readonly region?: string
}

function localeParts(tag: string): LocaleParts | undefined {
  try {
    const parsed = new Intl.Locale(tag)
    return {
      language: parsed.language,
      ...(parsed.script !== undefined ? { script: parsed.script } : {}),
      ...(parsed.region !== undefined ? { region: parsed.region } : {}),
    }
  } catch {
    return undefined
  }
}

/**
 * Whether a page that resolved its locale to `resolved` is honouring the
 * language `requested`: the same language, and any script or region asked for
 * is kept. A browser may add a script or region (Firefox writes `zh-TW` as
 * `zh-Hant-TW`), but a different language, script or region is a fallback.
 */
export function browserLocaleHonoured(requested: string, resolved: string): boolean {
  const want = localeParts(requested)
  const got = localeParts(resolved)
  if (want === undefined || got === undefined) return false
  if (got.language !== want.language) return false
  if (want.script !== undefined && got.script !== want.script) return false
  if (want.region !== undefined && got.region !== want.region) return false
  return true
}

/** The zone under the name both engines accept; undefined when unknown. */
export function browserTimeZone(zone: string): string | undefined {
  if (zone.length === 0 || zone.length > MAX_TIME_ZONE_LENGTH || !TIME_ZONE_NAME.test(zone)) return undefined
  let resolved: string
  try {
    resolved = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    return undefined
  }
  return CURRENT[resolved] ?? resolved
}
