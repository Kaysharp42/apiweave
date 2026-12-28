import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { initDatabase } from "../db"
import { resolveDatabasePath } from "../db/connection"
import { cleanUpDatabase } from "../db/maintenance"
import { readDatabaseUsageFromFile } from "../db/usage"
import { AGENT_WRITE_CHANNEL } from "../ipc/channels"
import { IpcRouter } from "../ipc/router"
import { getLogger } from "../logging/logger"
import { AppSettingsRepository } from "../repositories"
import { openKeyfile } from "../secrets/keyfile"
import { machineBrowserSettings } from "../services/machine_browser_settings"
import { WebHost, localhostName, type InterfaceClient } from "../web"
import { WEB_CONTENT_SECURITY_POLICY } from "../web/content_security"
import { diskFile, rendererFile } from "../web/renderer_files"
import { INTERRUPTED } from "../runner/scheduler"
import { createCore, type Core } from "./create_core"
import { registerHistoryHandlers } from "./git_sync"
import { offeredBy } from "./offers"
import { PrivilegedCalls } from "./privileged_calls"
import { hostRunFiles, type HostRunFiles } from "./run_files_rule"

const log = getLogger("host")

/** The port last used and the hashes of signed-in browsers' tokens. */
const STATE_SETTING = "web.state"

/** What runs the web interface without the desktop app: a Node.js program. */
export interface HostOptions {
  /** Everything the host stores. There is no default, so it is never the desktop app's folder by accident. One host at a time per folder. */
  readonly dataDir: string
  /** The built interface, as `npm run build:renderer` leaves it. */
  readonly interfaceDir: string
  /** The built git worker, `git-worker.cjs`. */
  readonly gitWorkerFile: string
  readonly version: string
  /** The interface lives at `http://<name>.localhost`: letters, digits and hyphens, at most 63. */
  readonly name: string
  /** What a browser that is not signed in is told to do, as plain text. */
  readonly signedOutText: string
  /** Opens a web page in the user's browser. */
  readonly openExternal: (url: string) => Promise<void>
  /** Shows a folder to the user. */
  readonly openFolder: (folder: string) => Promise<void>
  /** Which files on this computer a run may send. Absent: nothing is asked and every file is refused. */
  readonly runFiles?: HostRunFiles
  /** Tried in order before the port used last and any free one. */
  readonly ports?: readonly number[]
}

export interface Host {
  /** A link that signs in whichever browser opens it first, for one minute. */
  signInUrl(): string
  /** The handlers the interface calls. */
  readonly router: IpcRouter
  /** Ends what is running as `interrupted` and closes everything. */
  stop(): Promise<void>
}

/**
 * Serves the web interface from plain Node.js. It has workflows, runs,
 * recording and version history. It has no coding agents, updates or git
 * accounts: what is not registered here cannot be called.
 */
export async function startHost(options: HostOptions): Promise<Host> {
  // Refused before anything is written.
  localhostName(options.name)
  const dataDir = path.resolve(options.dataDir)
  const isNewProfile = !existsSync(resolveDatabasePath(dataDir))
  const database = initDatabase({ userDataPath: dataDir, log: (message) => log.info(message) })
  const stopping = new AbortController()
  let core: Core | null = null
  let web: WebHost | null = null

  const close = async (): Promise<void> => {
    stopping.abort(INTERRUPTED)
    await web?.stop({ signOut: false })
    if (core !== null) {
      const { scheduler, recordingService, gitSync, pendingLayouts, storageService } = core
      await Promise.allSettled([scheduler.shutdown(2000), recordingService.shutdown(), gitSync.dispose()])
      pendingLayouts.flush()
      storageService.dispose()
    }
    cleanUpDatabase(database.database, (message) => log.warn(message))
    database.close()
  }

  try {
    const publish = (channel: string, value: unknown): void => web?.publish(channel, value)
    const router = new IpcRouter({
      reportError: ({ domain, action, code, message }) => log.error(`${domain}.${action} rejected (${code}): ${message}`),
      onAgentWrite: (event) => publish(AGENT_WRITE_CHANNEL, event),
    })
    // There is no window: what would be its calls are only a browser's.
    const noWindow: InterfaceClient = { kind: "window", isOpen: () => false, send: () => undefined }
    const calls = new PrivilegedCalls({ handle: () => undefined }, noWindow)
    core = createCore({
      database,
      userData: dataDir,
      gitWorkerFile: path.resolve(options.gitWorkerFile),
      logsDir: path.join(dataDir, "logs"),
      version: options.version,
      isNewProfile,
      setLogRetentionDays: () => undefined,
      readStorageUsage: async (databasePath) => readDatabaseUsageFromFile(databasePath),
      // No keychain without the desktop app: the key is a file that only this user can read.
      openSecretsKey: (secrets) => openKeyfile(path.join(dataDir, "keyfile.json"), null, secrets.countSealed()).masterKek,
      appHandlers: {
        info: {
          version: options.version,
          electron: "unknown",
          chromium: "unknown",
          node: process.versions.node,
          platform: process.platform,
          arch: process.arch,
          osVersion: os.release(),
          dataFolder: dataDir,
        },
        revealDataFolder: () => {
          void options.openFolder(dataDir).catch((error: unknown) => log.warn("could not show the data folder", error))
        },
      },
      ipcRouter: router,
      calls,
      publishToClients: publish,
      openExternal: options.openExternal,
      focusClient: () => undefined,
      machine: () => {
        const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions()
        return machineBrowserSettings([locale], locale, timeZone)
      },
      allowFiles: () => hostRunFiles(options.runFiles),
      hostCli: null,
      stop: stopping.signal,
    })
    if (core === null) throw new Error("the secrets key could not be opened")
    const { gitSync } = core
    registerHistoryHandlers(calls, gitSync, options.openExternal, (event) => publish(AGENT_WRITE_CHANNEL, event))

    const settings = new AppSettingsRepository(database.kvStore)
    const interfaceDir = path.resolve(options.interfaceDir)
    web = new WebHost({
      router,
      calls: { call: (client, channel, args) => calls.call(client, channel, args), closed: () => undefined },
      serveFile: (pathname) => rendererFile(interfaceDir, pathname, WEB_CONTENT_SECURITY_POLICY, diskFile),
      state: { read: () => settings.get(STATE_SETTING), write: (state) => settings.set(STATE_SETTING, state) },
      name: options.name,
      signedOutText: options.signedOutText,
      offers: offeredBy(calls),
      // No port of its own: 80 and 47280 are the desktop app's, and its browsers are signed out when its port changes.
      ports: options.ports ?? [],
    })
    await web.start()
    void gitSync.start().catch((error: unknown) => log.warn("version history sync could not start", error))

    const started = web
    let stopped: Promise<void> | null = null
    return { router, signInUrl: () => started.signInUrl(), stop: () => (stopped ??= close()) }
  } catch (error) {
    await close()
    throw error
  }
}
