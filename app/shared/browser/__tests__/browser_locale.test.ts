import { describe, expect, it } from "vitest"
import { browserLocale, browserLocaleHonoured, browserTimeZone } from "../browser_locale"

const OLD_ZONES = {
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
} as const

describe("browserTimeZone", () => {
  it("maps every old zone name to the current one both engines accept", () => {
    for (const [old, current] of Object.entries(OLD_ZONES)) {
      expect(browserTimeZone(old), old).toBe(current)
    }
    expect(browserTimeZone("Asia/Kolkata")).toBe("Asia/Kolkata")
    expect(browserTimeZone("europe/paris")).toBe("Europe/Paris")
    expect(browserTimeZone("Etc/UTC")).toBe("UTC")
    expect(browserTimeZone("UTC")).toBe("UTC")
  })

  it("rejects a value that is not a zone name this machine knows", () => {
    expect(browserTimeZone("+02:00")).toBeUndefined()
    expect(browserTimeZone("Mars/Base")).toBeUndefined()
    expect(browserTimeZone("Etc/Unknown")).toBeUndefined()
    expect(browserTimeZone("")).toBeUndefined()
  })
})

describe("browserLocale", () => {
  it("reduces a known tag to language, script and region", () => {
    expect(browserLocale("fr-FR")).toBe("fr-FR")
    expect(browserLocale("fr-ca")).toBe("fr-CA")
    expect(browserLocale("zh-Hans-CN")).toBe("zh-Hans-CN")
    expect(browserLocale("es-419")).toBe("es-419")
    expect(browserLocale("en")).toBe("en")
  })

  it("rejects malformed and unsupported tags, including und", () => {
    expect(browserLocale("fr_FR")).toBeUndefined()
    expect(browserLocale("C")).toBeUndefined()
    expect(browserLocale("xx-YY")).toBeUndefined()
    expect(browserLocale("und")).toBeUndefined()
    expect(browserLocale("not a locale")).toBeUndefined()
  })
})

describe("browserLocaleHonoured", () => {
  it("accepts a language the browser spells with an added script or region", () => {
    expect(browserLocaleHonoured("fr-FR", "fr-FR")).toBe(true)
    expect(browserLocaleHonoured("zh-TW", "zh-Hant-TW")).toBe(true)
    expect(browserLocaleHonoured("zh-CN", "zh-Hans-CN")).toBe(true)
    expect(browserLocaleHonoured("zh-HK", "zh-Hant-HK")).toBe(true)
    expect(browserLocaleHonoured("zh-Hant", "zh-Hant-TW")).toBe(true)
    expect(browserLocaleHonoured("sr-Latn", "sr-Latn")).toBe(true)
    expect(browserLocaleHonoured("nb", "nb")).toBe(true)
    expect(browserLocaleHonoured("no", "no")).toBe(true)
    expect(browserLocaleHonoured("pt-BR", "pt-BR")).toBe(true)
    expect(browserLocaleHonoured("en-IN", "en-IN")).toBe(true)
    expect(browserLocaleHonoured("es-419", "es-419")).toBe(true)
    expect(browserLocaleHonoured("fr-CA", "fr-CA")).toBe(true)
  })

  it("refuses a fallback to another language, script or region", () => {
    expect(browserLocaleHonoured("eu", "en-GB")).toBe(false)
    expect(browserLocaleHonoured("gd", "en-GB")).toBe(false)
    expect(browserLocaleHonoured("zh-Hant", "zh-Hans")).toBe(false)
    expect(browserLocaleHonoured("fr-CA", "fr-FR")).toBe(false)
    expect(browserLocaleHonoured("fr-FR", "fr")).toBe(false)
    expect(browserLocaleHonoured("und", "en-GB")).toBe(false)
  })
})
