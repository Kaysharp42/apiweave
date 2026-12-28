import { describe, expect, it, vi } from "vitest"
import { createSecretMasker, withoutCutSecret } from "../secret_masker"

describe("createSecretMasker", () => {
  it("masks every occurrence in nested strings and object keys, leaving other values alone", () => {
    const mask = createSecretMasker(["hunter22"])
    expect(mask({ a: ["x hunter22 y", 3, null, true], hunter22: "hunter22hunter22" })).toEqual({
      a: ["x <SECRET> y", 3, null, true],
      "<SECRET>": "<SECRET><SECRET>",
    })
  })

  it("masks a distinctive secret in another case, and leaves words alone", () => {
    const mask = createSecretMasker(["Hunter2-key", "admin", "Test", "password"])
    expect(mask("HUNTER2-KEY hunter2%2Dkey")).toBe("<SECRET> <SECRET>")
    const words = "ADMIN test PASSWORD"
    expect(mask(words)).toBe(words)
    expect(withoutCutSecret("x HUNTER2-K", ["Hunter2-key"])).toBe("x ")
  })

  it("takes 12 letters, or 6 characters with another one among them, to mask another case", () => {
    const mask = createSecretMasker(["elevenchars", "twelvecharss", "ab-12", "abc-12"])
    expect(mask("ELEVENCHARS TWELVECHARSS AB-12 ABC-12")).toBe("ELEVENCHARS <SECRET> AB-12 <SECRET>")
  })

  it("folds a case without moving what follows", () => {
    // "İ" lowers to two characters, and a last "Σ" to "ς".
    const mask = createSecretMasker(["istanbul-99", "\u03bf\u03b4\u03bf\u03c3-99"])
    expect(mask("İİ İSTANBUL-99 x \u039f\u0394\u039f\u03a3-99 y")).toBe("İİ <SECRET> x <SECRET> y")
  })

  it("decodes escapes that only another case of a secret uses", () => {
    // Short enough that no base64 form of it brings its capitals along, and in letters no escape is written with.
    expect(createSecretMasker(["kv-7-zj"])("%4B%56-7-%5A%4A")).toBe("<SECRET>")
  })

  it("keeps both values of keys that mask to one name", () => {
    const mask = createSecretMasker(["Hunter2-key"])
    expect(mask({ "Hunter2-key": 1, "HUNTER2-KEY": 2, "hunter2-key": 3 })).toEqual({ "<SECRET>": 1, "<SECRET> 2": 2, "<SECRET> 3": 3 })
  })

  it("numbers many names that mask to one without looking through those before", () => {
    // Every mix of capitals of one secret.
    const name = (mix: number): string => `${[..."abcdefghij"].map((letter, at) => ((mix >> at) & 1 ? letter.toUpperCase() : letter)).join("")}-1`
    const mask = createSecretMasker([name(0)])
    const many = Object.fromEntries(Array.from({ length: 1000 }, (_, mix) => [name(mix), mix]))
    // Counted, not timed: a few lookups for each name, and hundreds when the numbers start at 2 again.
    const lookups = [vi.spyOn(Map.prototype, "has"), vi.spyOn(Map.prototype, "get"), vi.spyOn(Set.prototype, "has")]
    const masked = mask(many)
    const count = lookups.reduce((sum, spy) => sum + spy.mock.calls.length, 0)
    vi.restoreAllMocks()
    expect(Object.keys(masked)).toHaveLength(1000)
    expect(count).toBeLessThan(20_000)
  })

  it("masks the longest overlapping value whole", () => {
    const mask = createSecretMasker(["abcd", "abcdefgh"])
    expect(mask("abcdefgh abcd")).toBe("<SECRET> <SECRET>")
  })

  it("masks URL-encoded, form-encoded and JSON-escaped forms", () => {
    const mask = createSecretMasker(['p@ss w"rd/1'])
    expect(mask("/u/p%40ss%20w%22rd%2F1")).toBe("/u/<SECRET>")
    expect(mask("pw=p%40ss+w%22rd%2F1")).toBe("pw=<SECRET>")
    expect(mask('{"pw":"p@ss w\\"rd/1"}')).toBe('{"pw":"<SECRET>"}')
  })

  it("masks a slash the URL parser left literal beside a percent-encoded space", () => {
    const mask = createSecretMasker(["abc def/ghi"])
    expect(mask("https://x.test/?q=abc%20def/ghi")).toBe("https://x.test/?q=<SECRET>")
    expect(mask("https://x.test/abc%20def/ghi")).toBe("https://x.test/<SECRET>")
  })

  it("masks a percent-encoded fragment marker without matching the shorter word", () => {
    const mask = createSecretMasker(["pass#word123"])
    expect(mask("passage pass#word123")).toBe("passage <SECRET>")
    expect(mask("https://x.test/?q=pass%23word123")).toBe("https://x.test/?q=<SECRET>")
  })

  it("masks a doubled backslash in a query parameter", () => {
    const secret = "C:\\dir\\key"
    const query = new URLSearchParams({ path: secret }).toString()
    expect(createSecretMasker([secret])(`https://x.test/?${query}`)).toBe("https://x.test/?path=<SECRET>")
  })

  it("masks a JSON string inside a URL", () => {
    const secret = `p@ss "w"rd\n9`
    const query = encodeURIComponent(JSON.stringify({ token: secret }))
    expect(createSecretMasker([secret])(`https://x.test/?c=${query}`)).toBe("https://x.test/?c=%7B%22token%22%3A%22<SECRET>%22%7D")
  })

  it("masks a Basic credential whose decoded form contains a secret", () => {
    const mask = createSecretMasker(["s3cretpw"])
    const header = `Basic ${Buffer.from("admin:s3cretpw").toString("base64")}`
    expect(mask({ authorization: header })).toEqual({ authorization: "Basic <SECRET>" })
    const unrelated = `Basic ${Buffer.from("admin:other").toString("base64")}`
    expect(mask(unrelated)).toBe(unrelated)
  })

  it("masks a secret's collapsed form, but not unrelated text or a collapsed form under four characters", () => {
    const keyMask = createSecretMasker(["-----BEGIN KEY-----\nabcdef\n-----END KEY-----"])
    expect(keyMask('- textbox: "-----BEGIN KEY----- abcdef -----END KEY-----"')).toBe('- textbox: "<SECRET>"')
    const spaced = createSecretMasker(["alpha\nbeta-99"])
    expect(spaced("alpha beta-99 and alpha\nbeta-99")).toBe("<SECRET> and <SECRET>")
    expect(spaced("alpha beta-9 alphabeta-99 alpha")).toBe("alpha beta-9 alphabeta-99 alpha")
    const shortCollapsed = createSecretMasker(["a\n\n\nb"])
    expect(shortCollapsed("a b")).toBe("a b")
    expect(shortCollapsed("a\n\n\nb")).toBe("<SECRET>")
  })

  it("masks a CRLF secret where the text holds it with LF line endings", () => {
    const mask = createSecretMasker(["line one\r\nline two"])
    expect(mask("line one\nline two")).toBe("<SECRET>")
  })

  it("masks a secret in URL, JSON, HTML and base64 escaped forms", () => {
    const secret = `p&ss<w>o"rd'x/9`
    const mask = createSecretMasker([secret])
    expect(mask("Bad key p&amp;ss&lt;w&gt;o&quot;rd&#39;x/9")).toBe("Bad key <SECRET>")
    expect(mask(String.raw`{"k":"p\u0026ss<w>o\"rd'x\/9"}`)).toBe('{"k":"<SECRET>"}')
    expect(mask(String.raw`{"k":"p\x26ss<w>o\x22rd'x\/9"}`)).toBe('{"k":"<SECRET>"}')
    expect(mask("k=p%26ss%3cw%3eo%22rd%27x%2f9")).toBe("k=<SECRET>")
    expect(mask(Buffer.from(`me:${secret}`).toString("base64"))).toMatch(/^.{0,5}<SECRET>.{0,4}$/)
  })

  it("masks a numeric secret that is a JSON number in a body or variable, not a duration", () => {
    const mask = createSecretMasker(["48151623"])
    expect(mask({ duration: 48151623, response: { body: { pin: 48151623, id: 7 } } })).toEqual({ duration: 48151623, response: { body: { pin: "<SECRET>", id: 7 } } })
  })

  it("masks a very long secret and one with a lone surrogate instead of throwing", () => {
    const long = JSON.stringify(Array.from({ length: 2000 }, (_, index) => ({ private_key: `key-${index}` })))
    expect(createSecretMasker([long])(`x ${long}`)).toBe("x <SECRET>")
    expect(createSecretMasker(["abc\ud800defgh"])("x abc\ufffddefgh")).toBe("x <SECRET>")
  })

  it("masks a numeric secret as a number only when its canonical number is long enough", () => {
    const short = createSecretMasker(["0000", "1.00"])
    expect(short({ body: { count: 0, id: 1 } })).toEqual({ body: { count: 0, id: 1 } })
    const padded = createSecretMasker(["000123456"])
    expect(padded({ body: { id: 123456, other: 7 } })).toEqual({ body: { id: "<SECRET>", other: 7 } })
  })

  it("leaves an existing <SECRET> placeholder alone but masks a secret overlapping it", () => {
    const mask = createSecretMasker(["SECRET", "RET>X"])
    expect(mask("<SECRET>")).toBe("<SECRET>")
    expect(mask(mask("SECRET"))).toBe("<SECRET>")
    expect(mask("<SECRET>SECRET")).toBe("<SECRET><SECRET>")
    expect(mask("<SECRET>X")).toBe("<SEC<SECRET>")
  })

  it("masks two overlapping secrets as one mask instead of leaving the second's tail", () => {
    const mask = createSecretMasker(["abcdef", "efghijkl"])
    expect(mask("abcdefghijkl")).toBe("<SECRET>")
  })

  it("masks a leading quote or backslash written in its escaped form", () => {
    expect(createSecretMasker(["'abcd"])("x ''abcd y")).toBe("x <SECRET> y")
    expect(createSecretMasker(["\\abcd"])("x \\\\abcd y")).toBe("x <SECRET> y")
  })

  it("drops an escaped secret part at a cut end", () => {
    expect(withoutCutSecret("body abc%26de", ["abc&def123"])).toBe("body ")
    expect(withoutCutSecret("body abc\\u0026de", ["abc&def123"])).toBe("body ")
  })

  it("drops a whole secret ending at the cut and backs out of any complete secret it lands inside", () => {
    const pem = "-----BEGIN FAKE KEY-----\nQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo\n-----END FAKE KEY-----"
    expect(withoutCutSecret(`body ${pem}`, [pem])).toBe("body ")
    expect(createSecretMasker([pem])(withoutCutSecret(`body ${pem}`, [pem]))).not.toContain("FAKE")
    const secrets = ["FAKEpass-prod-key", "prod-key-second-9"]
    expect(withoutCutSecret("x FAKEpass-prod-key", secrets)).toBe("x ")
    expect(withoutCutSecret("x FAKEpass-prod-key-second", secrets)).toBe("x ")
  })

  it("masks a secret whose first character is an escaped leading space", () => {
    const mask = createSecretMasker([" abcd"])
    expect(mask("x=+abcd")).toBe("x=<SECRET>")
  })

  it("does not mask values shorter than the minimum length", () => {
    const mask = createSecretMasker(["abc", ""])
    expect(mask("abc is everywhere")).toBe("abc is everywhere")
  })

  it("adds a value's forms after it was built without losing the earlier ones", () => {
    const mask = createSecretMasker(["first-secret"])
    expect(mask("first-secret later-secret")).toBe("<SECRET> later-secret")
    mask.add("later-secret")
    expect(mask("first-secret later-secret")).toBe("<SECRET> <SECRET>")
  })

  it("reuses the mask of a large escaped text and forgets it when a value is added", () => {
    const secret = `p@ss \\w'o"rd&1`
    const mask = createSecretMasker([secret])
    // As many as a run that keeps a dozen pages in variables, masked again at every step.
    const pages = Array.from({ length: 12 }, (_, page) => `${page} ${"a%20b&c\\d x ".repeat(4_000)}`)
    const maskAll = (): number => {
      const start = performance.now()
      for (const page of pages) mask(page)
      return performance.now() - start
    }
    const first = maskAll()
    const repeated = maskAll() + maskAll()
    expect(repeated).toBeLessThan(first)

    const stale = createSecretMasker(["first-secret"])
    const large = `${"x".repeat(20_000)} later-secret ${"y".repeat(100)}`
    expect(stale(large)).toBe(large)
    stale.add("later-secret")
    const masked = stale(large)
    expect(masked).toContain("<SECRET>")
    expect(masked).not.toContain("later-secret")
  })

  it("masks many secrets in escaped text without rescanning the text for every escape window", () => {
    const secrets = Array.from({ length: 50 }, (_, index) => `se"cret-${index}-value`)
    const mask = createSecretMasker(secrets)
    const line = 'secret- value 0123456789 lorem ipsum dolor sit amet consectetur adipiscing elit sed do \\" '
    const plainLine = line.replaceAll('\\"', "ab")
    const length = 100_000
    const repeatToLength = (text: string): string => text.repeat(Math.ceil(length / text.length)).slice(0, length)
    const escaped = repeatToLength(line)
    const plain = repeatToLength(plainLine)
    const elapsed = (text: string): number => {
      const start = performance.now()
      mask(text)
      return performance.now() - start
    }
    elapsed(escaped.slice(0, 5_000))
    elapsed(plain.slice(0, 5_000))
    const plainMs = Math.min(elapsed(plain), elapsed(plain))
    const escapedMs = Math.min(elapsed(escaped), elapsed(escaped))
    expect(escapedMs).toBeLessThan(plainMs * 200)
  })
})
