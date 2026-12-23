import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FirefoxInstallStatus } from "@shared/types/FirefoxInstallStatus"
import {
  describeInstallError,
  firefoxInstallFailureMessage,
  FIREFOX_INSTALL_CERTIFICATE_MESSAGE,
  FIREFOX_INSTALL_DISK_FULL_MESSAGE,
  FIREFOX_INSTALL_NETWORK_MESSAGE,
  FIREFOX_INSTALL_PROXY_REFUSED_MESSAGE,
  FIREFOX_INSTALL_WRITE_MESSAGE,
  type FirefoxInstallFailure,
} from "../../core/browser/install_failure"

const relayMock = vi.hoisted(() => ({
  close: vi.fn(),
  startProxyRelay: vi.fn(async () => ({
    server: "http://127.0.0.1:4567",
    close: relayMock.close,
    loginRefused: () => false,
    proxyUnreachable: () => false,
    state: () => ({ refused: 0, unreachable: 0 }),
  })),
}))

vi.mock("../../core/runner/browser/proxy_relay", () => ({ startProxyRelay: relayMock.startProxyRelay }))

class FakeHost {
  public readonly posted: unknown[] = []
  public readonly stdout = { resume: (): void => undefined }
  public readonly stderr = { resume: (): void => undefined }
  public killed = false
  private readonly listeners = new Map<string, Array<(payload: never) => void>>()

  public on(event: string, listener: (payload: never) => void): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    return this
  }
  public once(event: string, listener: (payload: never) => void): this {
    return this.on(event, listener)
  }
  public postMessage(message: unknown): void {
    this.posted.push(message)
  }
  public kill(): boolean {
    this.killed = true
    this.exit(0)
    return true
  }
  public reply(message: unknown): void {
    for (const listener of this.listeners.get("message") ?? []) {
      ;(listener as (payload: unknown) => void)(message)
    }
  }
  public exit(code: number): void {
    for (const listener of this.listeners.get("exit") ?? []) {
      ;(listener as (payload: number) => void)(code)
    }
  }
}

let hosts: FakeHost[] = []

vi.mock("electron", () => ({
  utilityProcess: {
    fork: () => {
      const host = new FakeHost()
      hosts.push(host)
      return host
    },
  },
}))

import { BrowserInstaller } from "../browser_installer"

const tempDirs: string[] = []

beforeEach(() => {
  hosts = []
  relayMock.close.mockClear()
  relayMock.startProxyRelay.mockClear()
})

afterEach(() => {
  for (const directory of tempDirs.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-browser-installer-"))
  tempDirs.push(directory)
  return directory
}

describe("Firefox install failures", () => {
  it("maps failure codes to their texts and never carries an address", () => {
    const cases: ReadonlyArray<readonly [FirefoxInstallFailure, string]> = [
      [{ code: "ENOTFOUND" }, FIREFOX_INSTALL_NETWORK_MESSAGE],
      [{ code: "EAI_AGAIN" }, FIREFOX_INSTALL_NETWORK_MESSAGE],
      [{ code: "ECONNREFUSED" }, FIREFOX_INSTALL_NETWORK_MESSAGE],
      [{ code: "ECONNRESET" }, FIREFOX_INSTALL_NETWORK_MESSAGE],
      [{ code: "ETIMEDOUT" }, FIREFOX_INSTALL_NETWORK_MESSAGE],
      [{ proxyUnreachable: true }, FIREFOX_INSTALL_NETWORK_MESSAGE],
      [{ loginRefused: true }, FIREFOX_INSTALL_PROXY_REFUSED_MESSAGE],
      [{ status: 407 }, FIREFOX_INSTALL_PROXY_REFUSED_MESSAGE],
      [{ code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }, FIREFOX_INSTALL_CERTIFICATE_MESSAGE],
      [{ code: "DEPTH_ZERO_SELF_SIGNED_CERT" }, FIREFOX_INSTALL_CERTIFICATE_MESSAGE],
      [{ code: "ERR_TLS_CERT_ALTNAME_INVALID" }, FIREFOX_INSTALL_CERTIFICATE_MESSAGE],
      [{ code: "ENOSPC" }, FIREFOX_INSTALL_DISK_FULL_MESSAGE],
      [{ code: "EACCES" }, FIREFOX_INSTALL_WRITE_MESSAGE],
      [{ code: "EPERM" }, FIREFOX_INSTALL_WRITE_MESSAGE],
      [{ status: 502 }, "The download failed (502). Try again, or run the command below."],
      [{ code: "EIO" }, "The download failed (EIO). Try again, or run the command below."],
    ]
    for (const [failure, expected] of cases) {
      expect(firefoxInstallFailureMessage(failure)).toBe(expected)
    }

    const address = "http://alice:hunter2@proxy.test:3128/secret/path"
    const statusFailure = describeInstallError(new Error(`Download failed: server returned code 404 body 'nope'. URL: ${address}`))
    expect(statusFailure).toEqual({ status: 404 })
    const statusText = firefoxInstallFailureMessage(statusFailure)
    expect(statusText).toBe("The download failed (404). Try again, or run the command below.")
    expect(statusText).not.toMatch(/alice|hunter2|proxy\.test|http:|secret/)

    const unknownText = firefoxInstallFailureMessage(describeInstallError(new Error(`timed out contacting ${address}`)))
    expect(unknownText).not.toMatch(/alice|hunter2|proxy\.test|http:|secret/)
  })
})

describe("BrowserInstaller", () => {
  it("signs in to a proxy through the loopback relay and keeps the login out of the host environment", async () => {
    const browsersDir = tempDir()
    const installer = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({ proxy: "http://alice:hunter2@proxy.corp:3128", noProxy: "localhost" }),
      onStatus: () => undefined,
    })

    expect(installer.install()).toEqual({ state: "installing", percent: 0 })
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    const message = hosts[0]?.posted[0] as { readonly type: string; readonly env: Readonly<Record<string, string>> }
    expect(message.type).toBe("install")
    expect(message.env["HTTPS_PROXY"]).toBe("http://127.0.0.1:4567")
    expect(message.env["NO_PROXY"]).toBe("localhost,.localhost")
    expect(JSON.stringify(message)).not.toContain("hunter2")
    expect(JSON.stringify(message)).not.toContain("alice")
    expect(relayMock.startProxyRelay).toHaveBeenCalledWith(
      expect.objectContaining({ server: "http://proxy.corp:3128", username: "alice", password: "hunter2" }),
      undefined,
    )

    await installer.shutdown()
    expect(relayMock.close).toHaveBeenCalled()
  })

  it("keeps a raw host failure message out of the status and starts no second install", async () => {
    const browsersDir = tempDir()
    const statuses: FirefoxInstallStatus[] = []
    const installer = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({}),
      onStatus: (status) => statuses.push(status),
    })

    expect(installer.install()).toEqual({ state: "installing", percent: 0 })
    expect(installer.install()).toEqual({ state: "installing", percent: 0 })
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    hosts[0]?.reply({
      type: "failed",
      code: "ENOTFOUND",
      message: "getaddrinfo ENOTFOUND http://alice:hunter2@download.test/firefox.zip",
    })

    await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ state: "failed", message: FIREFOX_INSTALL_NETWORK_MESSAGE }))
    expect(JSON.stringify(statuses)).not.toMatch(/alice|hunter2|download\.test/)
    expect(hosts).toHaveLength(1)
    await installer.shutdown()
  })
})
