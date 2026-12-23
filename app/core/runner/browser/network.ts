import type { ClientCertificate, NetworkConfig } from "../network"
import { trustedCaCertificates } from "../network"
import type { BrowserClientCertificate, BrowserProxy } from "./session"
import { browserProxy } from "./proxy"

/** The parts of a {@link BrowserLaunchSettings} that Settings > Network decides. */
export interface BrowserNetworkSettings {
  readonly proxy?: BrowserProxy
  /** Trusted CAs for verifying an `https://` upstream proxy; never passed to the browser context. */
  readonly proxyCa?: readonly string[]
  readonly clientCertificates?: readonly BrowserClientCertificate[]
}

/**
 * Settings > Network (or `--proxy` / `--client-cert`) as the browser's own
 * settings: the proxy, and the client certificates a page presents. Both the
 * app's launch and the CLI's go through here, so a run's page sits behind the
 * same proxy and the same mTLS as its requests.
 *
 * Trusted CAs are not passed to the browser's own context: Playwright 1.64
 * offers no way to trust a configured CA (`--ignore-certificate-errors-spki-list`
 * is inert in its Chromium and only ever matched certificates the server sends,
 * not a CA the browser has to build a chain to). They are carried only to
 * verify an `https://` upstream proxy in the loopback relay, matching HTTP
 * nodes, which always verify the proxy itself. So the browser keeps its own
 * trust store, and `--insecure` (`ignoreHttpsErrors`) stays the escape hatch.
 * A client certificate has the same caveat: Playwright implements it with a
 * local proxy that verifies the server in Node against Node's roots, so a
 * private CA still needs `--insecure` alongside it.
 */
export function browserNetwork(
  network: Pick<NetworkConfig, "proxy" | "noProxy" | "clientCertificates" | "ca" | "useSystemCa">,
): BrowserNetworkSettings {
  const proxy = browserProxy(network)
  const proxyCa = trustedCaCertificates(network)
  const clientCertificates = browserClientCertificates(network.clientCertificates)
  return {
    ...(proxy === undefined ? {} : { proxy }),
    ...(proxyCa === undefined ? {} : { proxyCa }),
    ...(clientCertificates === undefined ? {} : { clientCertificates }),
  }
}

/**
 * Client certificates as Playwright's per-origin entries. The two spellings do
 * not line up, and this is where the difference is settled:
 *
 * - Playwright presents a certificate only to an exact origin — scheme `https`,
 *   host and port — where a NetworkConfig host is a pattern that matches every
 *   port when it names none. So a pattern's port is used when it has one and
 *   443 when it does not, which is what a browser's own `https://host` origin is.
 * - A wildcard pattern (`*.example.com`) is skipped: it cannot be written as an
 *   origin, and repeating it under some other origin would present the
 *   certificate to a host it was never configured for. Requests still match
 *   wildcards, so an mTLS page under one needs that entry narrowed to its host.
 * - A host that is not a hostname at all is skipped for the same reason: a
 *   request never matches it either.
 */
export function browserClientCertificates(
  certificates: readonly ClientCertificate[] | undefined,
): readonly BrowserClientCertificate[] | undefined {
  const entries: BrowserClientCertificate[] = []
  for (const certificate of certificates ?? []) {
    if (certificate.host.includes("*")) continue
    let origin: string
    try {
      origin = new URL(`https://${certificate.host}`).origin
    } catch {
      continue
    }
    entries.push({
      origin,
      ...(certificate.cert === undefined ? {} : { cert: certificate.cert }),
      ...(certificate.key === undefined ? {} : { key: certificate.key }),
      ...(certificate.pfx === undefined ? {} : { pfx: certificate.pfx }),
      ...(certificate.passphrase === undefined ? {} : { passphrase: certificate.passphrase }),
    })
  }
  return entries.length === 0 ? undefined : entries
}
