# Network: Proxy, Certificates and mTLS

*Settings › Network controls how every request leaves your machine: through a proxy, trusting extra certificate authorities, and presenting a client certificate to servers that require one (mutual TLS). The same options exist on the CLI as flags.*

## Prerequisites

- The proxy address your network requires, if any.
- Certificate files on disk: a CA certificate (PEM) for a private CA, and for mTLS a client certificate and key (PEM) or a PFX/PKCS#12 file.

## Table of Contents

- [What the settings apply to](#what-the-settings-apply-to)
- [Proxy](#proxy)
- [Trusted certificate authorities](#trusted-certificate-authorities)
- [Client certificates (mTLS)](#client-certificates-mtls)
- [Where the settings are stored](#where-the-settings-are-stored)
- [Worked example: a corporate proxy and an internal CA](#worked-example-a-corporate-proxy-and-an-internal-ca)
- [On the CLI](#on-the-cli)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## What the settings apply to

The settings are machine-wide: every HTTP request, SSE stream and WebSocket in every workspace, gRPC calls and schema discovery, OAuth 2.0 token requests, an OpenAPI document imported from a URL, and browser steps. The Playwright Firefox download in **Settings › Browser** uses the proxy and the trusted CAs too. A gRPC call node uses the trusted CAs, client certificates and TLS verification, and goes through the proxy when one is configured, provided it is an `http://` one. Browser steps use the proxy and present a client certificate, but not the trusted CAs. The table below has the details.

They are not part of any workflow, project bundle or export, so a bundle runs anywhere with that machine's network settings.

**Save** checks everything before it stores anything: each file is read, each certificate parsed, each key matched to its certificate and each passphrase tried. A problem is shown above **Save** and nothing changes. The new settings apply to the next request; requests already in flight finish on the old connections.

If a saved file later disappears or stops loading, a certificate moved or a key replaced, APIWeave starts without the settings and the Network page shows the problem.

| Surface | Proxy | CAs, client certificates and TLS |
|---|---|---|
| HTTP request node | Yes | Yes, plus the node's own **SSL verify** switch |
| SSE and WebSocket nodes | Yes | Yes, plus each node's **Verify TLS certificates** switch |
| gRPC call node | Yes, through an `http://` proxy only | Yes, plus the node's **Verify TLS certificates** switch |
| OAuth 2.0 token requests | Yes | Yes |
| OpenAPI import from a URL | Yes | Yes |
| Playwright Firefox download | Yes | Trusted CAs |
| gRPC discovery | Yes, through an `http://` proxy only | Yes |
| Browser steps, recording and replay | Yes | Client certificates, for an exact host; no CAs: the browser uses its own certificate store |
| `apiweave run` | `--proxy`, or `HTTPS_PROXY` / `HTTP_PROXY` | `--ca-cert`, `--use-system-ca`, `--client-cert` |

There is no app-wide "ignore certificates" switch. Each node's own switch turns verification off for that node alone. On the CLI, `--insecure` (`-k`) turns verification off for every node type — HTTP, SSE, WebSocket and gRPC — and for browser steps. TLS is still used; a `wss://` or TLS gRPC target is never downgraded to plaintext.

## Proxy

| Field | What it does |
|---|---|
| **Proxy URL** | The proxy for every request, such as `http://proxy.example.com:8080`. A value without a scheme is read as `http://`. Only `http://` and `https://` proxies are accepted; a SOCKS proxy is refused. Leave it empty to connect directly. |
| **Bypass the proxy for** | Hosts sent directly, comma-separated in `NO_PROXY` syntax: `localhost`, `.example.com` (and its subdomains), `10.0.0.1`. Defaults to `localhost,127.0.0.1,[::1]`. |
| **Username** / **Password** | Sent to the proxy as Basic `Proxy-Authorization`. Put them in these fields, not in the URL; a URL with credentials in it is refused. |

HTTPS requests are tunnelled through the proxy with `CONNECT`; plain HTTP requests are forwarded to it. gRPC calls and schema discovery go through the same proxy, but only one with an `http://` URL: an `https://` proxy cannot carry gRPC, and the node fails saying so. A gRPC tunnel keeps TLS to the target end to end. Proxy authentication is Basic only: NTLM and Kerberos are not supported. There is no PAC file or automatic proxy option, and in the app the runner does not read the `HTTP_PROXY`, `HTTPS_PROXY` or `NO_PROXY` variables of its own process; only these settings decide. Browser steps are the exception: with **Proxy URL** empty they fall back to the browser's own system proxy.

For browser steps and recordings, a configured proxy login is sent only to the proxy, never to the browser or a website asking for a sign-in. Proxy authentication is Basic only, matching HTTP nodes; an `https://` proxy with a login is verified with the trusted CAs; a wrong login fails a navigation with `Browser step: the proxy refused its login. Check Settings → Network, or --proxy.` A proxy without a username is passed directly to the browser. When a proxy with a login cannot be connected to, the browser step says `Browser step: the proxy could not be reached. Check Settings → Network, or --proxy.`; for an `https://` proxy that also happens when its certificate is not trusted, so check **Trust the operating system's certificates** and any CA added with **Add CA certificate (PEM)…**.

The **Password** is write-only. After it is saved the field shows `Saved — type to replace`, and a new value replaces the old one on **Save**. Saving an empty **Username** deletes the stored password, because a password is never sent without one.

## Trusted certificate authorities

**Trust the operating system's certificates** is on by default: a server signed by a CA installed in the system store (Keychain, the Windows certificate store, `/etc/ssl` on Linux), such as a corporate root, is accepted on top of the CAs that ship with APIWeave. This is the way to trust a corporate CA in the packaged app, which ignores `NODE_EXTRA_CA_CERTS` (see [Release and updates](../reference/release-and-updates.md)).

**Add CA certificate (PEM)…** trusts one more CA from a file, for a private CA that is not installed in the system store. The file is read when the settings are saved and again at startup, so replacing it in place takes effect on the next **Save** or the next launch. A file can hold several certificates. The trash button beside an entry removes it.

These CAs are used for every TLS connection the runner makes itself — HTTP, SSE, WebSocket, gRPC and OAuth 2.0 token requests. A browser step is the exception, because the page uses the browser's own trust store. A node's own switch still turns verification off for that node alone.

## Client certificates (mTLS)

Each entry presents a certificate to the hosts it names:

| Field | What it does |
|---|---|
| **Host** | `api.example.com`, or `*.example.com` for its subdomains, optionally with a port: `api.example.com:8443`. Without a port it matches every port. |
| **Certificate (PEM)**, **Key (PEM)** | The client certificate and its private key, chosen with **Choose…**. |
| **Or PFX / PKCS#12** | Certificate and key in one `.pfx`/`.p12` file, in place of the two PEM files. |
| **Passphrase** | For an encrypted key or PFX. Write-only, like the proxy password: after it is saved the field shows `Saved — type to replace`. |

**Add client certificate** adds an empty entry; **Remove** deletes it, and its passphrase with it on **Save**. The first entry whose host matches the request's URL is used, and the match is made again for every redirect hop.

Browser steps present the same certificates too, with one difference in how a host is read. Playwright takes a certificate for an exact origin, so an entry is given to the browser for `https://host` — or `https://host:port` when it names a port. An entry without a port therefore covers port 443 only in the browser, and an entry with a wildcard host (`*.example.com`) is skipped there: narrow it to the host you need. Requests still match wildcards and every port. A client certificate does not make the browser trust the server: a private CA still needs `--insecure` on the CLI, or that CA in the browser's or the operating system's store.

![Settings › Network with a proxy and a client certificate configured](https://apiweave.app/media/screens/app-network.webp)

Files are referenced by path; the contents are read when the settings are saved and again at startup. They are never copied into a workflow, a project bundle or an export, and a certificate or key is never written into the app's database.

## Where the settings are stored

The settings live in the app's local database. The proxy password and the certificate passphrases are encrypted with the secrets key (see [Environments and Secrets](environments-and-secrets.md)), each bound to its own entry, and are never sent back to the window: the form only says one is saved. Typing a new one replaces it; clearing the proxy username, or removing a certificate, deletes it. The URLs, host names and file paths are not secret and are stored as written.

The settings can only be changed from **Settings › Network** in the desktop app. They sit on a bridge with no MCP route, so an agent cannot point the runner at a proxy or change which servers it trusts, even while it runs a workflow on your machine. In the browser build of the app, the page says the settings are only available in the desktop app.

## Worked example: a corporate proxy and an internal CA

A vendor API at `https://api.vendor.example` is reachable only through the corporate proxy, and its certificate is signed by the company's own root CA, which is not installed in the system store.

1. Open **Settings › Network** and fill in the **Proxy** card:

   ```text
   Proxy URL              http://proxy.corp.example:3128
   Bypass the proxy for   localhost,127.0.0.1,.corp.example
   Username               ada
   Password               (typed once; then shown as Saved — type to replace)
   ```

2. Leave **Trust the operating system's certificates** on, scroll to **Certificate authorities**, and click **Add CA certificate (PEM)…**. Choose `corp-root.pem`. The file appears in the list below the switch.

3. Click **Save**. If the file parses and the proxy URL is valid, the toast reads `Network settings saved`. Requests in every workspace now go through the proxy, except hosts that match the bypass list, and `api.vendor.example` is trusted.

4. Run the workflow. A request to an internal host such as `https://intranet.corp.example` skips the proxy because `.corp.example` is in the bypass list; a request to `https://api.vendor.example` goes through the proxy and accepts the certificate signed by the private root.

5. To do the same from the CLI, set the bypass list in the environment and pass the rest as flags:

   ```bash
   NO_PROXY="localhost,127.0.0.1,.corp.example" \
   apiweave run orders.aweproject \
     --proxy http://proxy.corp.example:3128 \
     --ca-cert corp-root.pem
   ```

## On the CLI

`apiweave run` has no stored network settings; each run takes its options from flags and the environment (see [Running in CI](../guides/ci.md#network-proxy-and-certificates)):

| Flag | What it does |
|---|---|
| `--proxy <url>` | The proxy. Without it, `HTTPS_PROXY` (or `HTTP_PROXY`) is used, and `NO_PROXY` is honoured. |
| `--ca-cert <file>` | Also trust this CA certificate, PEM. Repeatable. |
| `--use-system-ca` | Also trust the operating system's store. Off unless given. |
| `--client-cert <spec>` | Present a client certificate to a host: `host=cert.pem,key.pem[,PASSPHRASE_SECRET]` or `host=client.pfx[,PASSPHRASE_SECRET]`. Repeatable. |
| `-k`, `--insecure` | Do not verify TLS certificates, for HTTP, SSE, WebSocket and gRPC nodes and for browser steps. TLS is still used. |

The client-certificate passphrase is a secret name: supply its value with `APIWEAVE_SECRET_<NAME>` or `--secret`, as with any other secret. Without `--ca-cert`, plain Node also reads `NODE_EXTRA_CA_CERTS`, so a CA named there is trusted too.

## Troubleshooting

- **If a request fails with `UNABLE_TO_VERIFY_LEAF_SIGNATURE` or another certificate error**, add the CA that signed the server's certificate with **Add CA certificate (PEM)…**, or turn on **Trust the operating system's certificates** if that CA is in the system store. Adding the server's own leaf certificate does not help.
- **If the proxy answers `407 Proxy Authentication Required`**, put the user name and password in the **Username** and **Password** fields rather than in **Proxy URL**, then **Save**. A password is only sent when a user name is set.
- **If Save reports a certificate problem above the button**, the path no longer resolves, the key does not match the certificate, or the passphrase is wrong. Rechoose the files or retype the passphrase; nothing is stored until the check passes.
- **If a host unexpectedly goes through the proxy**, or unexpectedly does not, read **Bypass the proxy for**: `.example.com` covers its subdomains, and the default list already sends `localhost`, `127.0.0.1` and `[::1]` directly.
- **If an HTTP request accepts a private CA but a browser step does not**, that is expected: browser steps use the browser's own certificate store, and a client certificate does not change that. Install the CA there, or use `apiweave run --insecure` in CI.
- **If gRPC traffic fails saying it can only go through an `http://` proxy**, the proxy is an `https://` one. Use an `http://` proxy; gRPC is tunnelled through it with `CONNECT`, and TLS to the target stays end to end.
- **If the Network page says the settings are only available in the desktop app**, it is open in the browser build. Change them in the desktop app, or use the CLI flags.

## Related

- [Runs and Run History](runs.md): what a run records when a request fails.
- [Environments and Secrets](environments-and-secrets.md): the key that seals the proxy password and passphrases.
- [Running in CI](../guides/ci.md): every `apiweave run` option, including network flags.
- [Release and updates](../reference/release-and-updates.md): why a packaged app ignores `NODE_EXTRA_CA_CERTS`.
