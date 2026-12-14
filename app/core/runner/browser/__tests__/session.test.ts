import { describe, expect, it } from "vitest"
import { contextOptions, PAGE_VIEWPORT } from "../session"

describe("contextOptions", () => {
  it("uses the shared viewport and verifies every certificate by default", () => {
    expect(contextOptions({ headless: true })).toEqual({ viewport: PAGE_VIEWPORT })
  })

  it("accepts any certificate only when the run asks for it", () => {
    expect(contextOptions({ headless: true, ignoreHttpsErrors: true })).toEqual({ viewport: PAGE_VIEWPORT, ignoreHTTPSErrors: true })
  })

  it("hands the client certificates to the context, so a page presents them", () => {
    const cert = Buffer.from("cert")
    const key = Buffer.from("key")
    expect(
      contextOptions({
        headless: true,
        clientCertificates: [
          { origin: "https://api.example.com", cert, key },
          { origin: "https://other.example.com", pfx: Buffer.from("pfx"), passphrase: "s3cret" },
        ],
      }),
    ).toEqual({
      viewport: PAGE_VIEWPORT,
      clientCertificates: [
        { origin: "https://api.example.com", cert, key },
        { origin: "https://other.example.com", pfx: Buffer.from("pfx"), passphrase: "s3cret" },
      ],
    })
  })
})
