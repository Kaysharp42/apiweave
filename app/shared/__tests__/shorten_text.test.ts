import { describe, expect, it } from "vitest"
import { shortenText } from "../utils/shortenText"

describe("shortenText", () => {
  it("leaves a text within the limit as it is", () => {
    expect(shortenText("abcde", 5)).toBe("abcde")
  })

  it("cuts a longer text to the limit, ending in an ellipsis", () => {
    expect(shortenText("abcdefghij", 5)).toBe("abcd…")
  })

  it("never leaves half of an emoji at the cut", () => {
    const text = `${"a".repeat(30)}😀bc`
    const short = shortenText(text, 32)
    expect(short).toBe(`${"a".repeat(30)}…`)
    // encodeURIComponent throws on a lone surrogate.
    expect(() => encodeURIComponent(short)).not.toThrow()
  })
})
