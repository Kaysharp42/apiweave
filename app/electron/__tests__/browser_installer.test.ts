import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FirefoxInstallStatus } from "@shared/types/FirefoxInstallStatus"
import { firefoxInstallFolder } from "../../core/runner/browser/installed_firefox"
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

const detectMock = vi.hoisted(() => ({ invalidateInstalledBrowsers: vi.fn() }))

vi.mock("../../core/runner/browser/proxy_relay", () => ({ startProxyRelay: relayMock.startProxyRelay }))
vi.mock("../../core/runner/browser/detect", () => detectMock)

class FakeHost {
  public readonly posted: unknown[] = []
  public readonly stdout = { resume: (): void => undefined }
  public readonly stderr = { resume: (): void => undefined }
  public killed = false
  private readonly listeners = new Map<string, Array<(payload: never) => void>>()

  public constructor(private spawned = true) {}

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
    if (!this.spawned) return false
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
  public spawn(): void {
    this.spawned = true
    for (const listener of this.listeners.get("spawn") ?? []) {
      ;(listener as () => void)()
    }
  }
}

let hosts: FakeHost[] = []
let spawnHostImmediately = true

vi.mock("electron", () => ({
  utilityProcess: {
    fork: () => {
      const host = new FakeHost(spawnHostImmediately)
      hosts.push(host)
      return host
    },
  },
}))

import { BrowserInstaller } from "../browser_installer"

const tempDirs: string[] = []

beforeEach(() => {
  hosts = []
  spawnHostImmediately = true
  relayMock.close.mockClear()
  relayMock.startProxyRelay.mockClear()
  detectMock.invalidateInstalledBrowsers.mockClear()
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

    expect(describeInstallError(new Error(`Request to ${address} timed out after 500ms`))).toEqual({ code: "ETIMEDOUT" })
    expect(describeInstallError(new Error(`Download failed: server closed connection. URL: ${address}`))).toEqual({ code: "ECONNRESET" })
    expect(firefoxInstallFailureMessage({ code: "ETIMEDOUT" })).toBe(FIREFOX_INSTALL_NETWORK_MESSAGE)
    expect(firefoxInstallFailureMessage({ code: "ECONNRESET" })).toBe(FIREFOX_INSTALL_NETWORK_MESSAGE)
    const unknownText = firefoxInstallFailureMessage(describeInstallError(new Error(`something else ${address}`)))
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
      verify: async () => undefined,
    })

    expect(installer.install()).toEqual({ state: "installing", percent: 0 })
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    const message = hosts[0]?.posted[0] as { readonly type: string; readonly env: Readonly<Record<string, string>> }
    expect(message.type).toBe("install")
    expect(message.env["HTTPS_PROXY"]).toBe("http://127.0.0.1:4567")
    expect(message.env["https_proxy"]).toBe("http://127.0.0.1:4567")
    expect(message.env["HTTP_PROXY"]).toBe("http://127.0.0.1:4567")
    expect(message.env["http_proxy"]).toBe("http://127.0.0.1:4567")
    expect(message.env["NO_PROXY"]).toBe("localhost,.localhost")
    expect(message.env["no_proxy"]).toBe("localhost,.localhost")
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
      verify: async () => undefined,
    })

    expect(installer.install()).toEqual({ state: "installing", percent: 0 })
    expect(installer.install()).toEqual({ state: "installing", percent: 0 })
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    hosts[0]?.reply({
      type: "failed",
      code: "ENOTFOUND",
      message: "getaddrinfo ENOTFOUND http://alice:hunter2@download.test/firefox.zip",
    })
    hosts[0]?.exit(0)

    await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ state: "failed", message: FIREFOX_INSTALL_NETWORK_MESSAGE }))
    expect(JSON.stringify(statuses)).not.toMatch(/alice|hunter2|download\.test/)
    expect(hosts).toHaveLength(1)
    await installer.shutdown()
  })

  it("removes a damaged copy before installing and reports a failed launch check", async () => {
    const browsersDir = tempDir()
    const folder = firefoxInstallFolder(browsersDir)
    expect(folder).toBeDefined()
    fs.mkdirSync(folder!, { recursive: true })
    fs.writeFileSync(path.join(folder!, "INSTALLATION_COMPLETE"), "")
    const message = 'Browser step: Playwright Firefox could not be started: this machine is missing system libraries it needs. Install them with "npx playwright@1.64.1 install-deps firefox".'
    const verify = vi.fn(async () => {
      throw new Error(message)
    })
    const installer = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({}),
      onStatus: () => undefined,
      verify,
    })

    installer.install()
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    expect(fs.existsSync(folder!)).toBe(false)
    const settled = installer.settled()
    hosts[0]?.reply({ type: "installed" })
    hosts[0]?.exit(0)
    await expect(settled).resolves.toEqual({ state: "failed", message })
    expect(verify).toHaveBeenCalledTimes(1)
    expect(detectMock.invalidateInstalledBrowsers).not.toHaveBeenCalled()
    await installer.shutdown()
  })

  it("invalidates browser detection after a verified install", async () => {
    const browsersDir = tempDir()
    const verify = vi.fn(async () => undefined)
    const installer = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({}),
      onStatus: () => undefined,
      verify,
    })

    installer.install()
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    const settled = installer.settled()
    hosts[0]?.reply({ type: "installed" })
    hosts[0]?.exit(0)
    await expect(settled).resolves.toEqual({ state: "idle" })
    expect(verify).toHaveBeenCalledTimes(1)
    expect(detectMock.invalidateInstalledBrowsers).toHaveBeenCalledTimes(1)
    await installer.shutdown()
  })

  it("waits for the launch check on cancel and quit", async () => {
    const browsersDir = tempDir()
    let finishVerify!: () => void
    const verify = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishVerify = resolve
        }),
    )
    const statuses: FirefoxInstallStatus[] = []
    const installer = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({}),
      onStatus: (status) => statuses.push(status),
      verify,
    })

    installer.install()
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    const settled = installer.settled()
    hosts[0]?.reply({ type: "installed" })
    hosts[0]?.exit(0)
    await vi.waitFor(() => expect(verify).toHaveBeenCalledTimes(1))
    installer.cancel()
    expect(installer.status()).toEqual({ state: "installing", percent: 0 })
    finishVerify()
    await expect(settled).resolves.toEqual({ state: "idle" })
    expect(statuses.at(-1)).toEqual({ state: "idle" })
    expect(detectMock.invalidateInstalledBrowsers).not.toHaveBeenCalled()
    await installer.shutdown()

    let finishQuitVerify!: () => void
    let closedOnQuit = false
    const quitInstaller = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({}),
      onStatus: () => undefined,
      verify: async () => {
        await new Promise<void>((resolve) => {
          finishQuitVerify = resolve
        })
        closedOnQuit = true
      },
    })
    quitInstaller.install()
    await vi.waitFor(() => expect(hosts).toHaveLength(2))
    const quitSettled = quitInstaller.settled()
    hosts[1]?.reply({ type: "installed" })
    hosts[1]?.exit(0)
    await vi.waitFor(() => expect(finishQuitVerify).toBeDefined())
    const shuttingDown = quitInstaller.shutdown()
    finishQuitVerify()
    await shuttingDown
    expect(closedOnQuit).toBe(true)
    await expect(quitSettled).resolves.toEqual({ state: "idle" })
  })

  it("stays installing when cancelled before the host spawned and kills it on spawn", async () => {
    const browsersDir = tempDir()
    spawnHostImmediately = false
    const statuses: FirefoxInstallStatus[] = []
    const installer = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({}),
      onStatus: (status) => statuses.push(status),
      verify: async () => undefined,
    })

    installer.install()
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    installer.cancel()
    expect(installer.status()).toEqual({ state: "installing", percent: 0 })
    expect(hosts[0]?.killed).toBe(false)
    expect(installer.install()).toEqual({ state: "installing", percent: 0 })
    expect(hosts).toHaveLength(1)
    hosts[0]?.spawn()
    await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ state: "idle" }))
    expect(hosts[0]?.killed).toBe(true)
    expect(hosts).toHaveLength(1)
  })

  it("removes an unpacked partial folder after the host exited when install did not succeed", async () => {
    const browsersDir = tempDir()
    const installer = new BrowserInstaller({
      hostEntryPath: "/dist/desktop/browser-install-host.cjs",
      browsersDir,
      network: () => ({}),
      onStatus: () => undefined,
      verify: async () => undefined,
    })

    installer.install()
    await vi.waitFor(() => expect(hosts).toHaveLength(1))
    const folder = firefoxInstallFolder(browsersDir)!
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, "partial.bin"), "x")
    const settled = installer.settled()
    hosts[0]?.reply({ type: "failed", code: "ENOSPC" })
    expect(fs.existsSync(folder)).toBe(true)
    hosts[0]?.exit(1)
    await expect(settled).resolves.toEqual({ state: "failed", message: FIREFOX_INSTALL_DISK_FULL_MESSAGE })
    expect(fs.existsSync(folder)).toBe(false)
    await installer.shutdown()
  })
})
