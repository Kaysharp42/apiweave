import { describe, expect, it } from "vitest"
import { browserClientCertificates, browserNetwork } from "../network"
import type { ClientCertificate } from "../../network"

const cert = Buffer.from("-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----\n")
const key = Buffer.from("-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----\n")

/** A client certificate as Settings > Network stores it: files already read. */
function certificate(host: string, extra: Partial<ClientCertificate> = {}): ClientCertificate {
  return { host, cert, key, ...extra }
}

describe("browserClientCertificates", () => {
  it("is undefined when no client certificate is configured", () => {
    expect(browserClientCertificates(undefined)).toBeUndefined()
    expect(browserClientCertificates([])).toBeUndefined()
    // Every entry is a pattern Playwright cannot present a certificate for.
    expect(browserClientCertificates([certificate("*.internal.example")])).toBeUndefined()
  })

  it("turns an exact host into the origin a page at port 443 has", () => {
    expect(browserClientCertificates([certificate("api.example.com")])).toEqual([
      { origin: "https://api.example.com", cert, key },
    ])
  })

  it("keeps a port the pattern names, and drops the default one", () => {
    expect(browserClientCertificates([certificate("api.example.com:8443")])?.[0]?.origin).toBe("https://api.example.com:8443")
    // A browser's https://api.example.com origin has no port either.
    expect(browserClientCertificates([certificate("api.example.com:443")])?.[0]?.origin).toBe("https://api.example.com")
  })

  it("skips a wildcard rather than presenting the certificate to some other host", () => {
    expect(browserClientCertificates([certificate("*.corp.example"), certificate("api.corp.example")])?.map((entry) => entry.origin)).toEqual([
      "https://api.corp.example",
    ])
  })

  it("skips a host that is not a hostname", () => {
    expect(browserClientCertificates([certificate("not a host")])).toBeUndefined()
  })

  it("carries a PFX and its passphrase", () => {
    const pfx = Buffer.from("pfx-bytes")
    expect(browserClientCertificates([{ host: "api.example.com", pfx, passphrase: "s3cret" }])).toEqual([
      { origin: "https://api.example.com", pfx, passphrase: "s3cret" },
    ])
  })
})

describe("browserNetwork", () => {
  it("carries the proxy and the client certificates together", () => {
    expect(
      browserNetwork({
        proxy: "http://proxy.corp:3128",
        noProxy: "localhost",
        clientCertificates: [certificate("api.corp.example:8443")],
      }),
    ).toEqual({
      proxy: { server: "http://proxy.corp:3128", bypass: "localhost,.localhost" },
      clientCertificates: [{ origin: "https://api.corp.example:8443", cert, key }],
    })
  })

  it("leaves out what is not configured", () => {
    expect(browserNetwork({})).toEqual({})
  })
})
