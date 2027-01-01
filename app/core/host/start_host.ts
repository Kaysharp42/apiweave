import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { isSupportedNode, LOWEST_NODE } from "../cli/node_version"
import { initDatabase } from "../db"
import { resolveDatabasePath } from "../db/connection"
import { backupsDirectory, cleanUpDatabase } from "../db/maintenance"
import { readDatabaseUsageFromFile } from "../db/usage"
import { AGENT_WRITE_CHANNEL } from "../ipc/channels"
import { IpcRouter } from "../ipc/router"
import { getLogger } from "../logging/logger"
import { AppSettingsRepository } from "../repositories"
import type { OpenedRepository } from "@shared/types"
import type { WorkspaceGitMode } from "@shared/types/WorkspaceGitMode"
import { setAppName } from "@shared/utils/appName"
import { openKeyfile } from "../secrets/keyfile"
import { machineBrowserSettings } from "../services/machine_browser_settings"
import { WebHost, localhostName, type InterfaceClient } from "../web"
import { WEB_CONTENT_SECURITY_POLICY } from "../web/content_security"
import { diskFile, rendererFile } from "../web/renderer_files"
import { INTERRUPTED } from "../runner/scheduler"
import { pageMemory, type HostMemory } from "./page_memory"
import { createCore, type Core } from "./create_core"
import { registerHistoryHandlers } from "./git_sync"
import { PrivilegedCalls } from "./privileged_calls"
import { hostMayTell, hostRunFiles, type HostRunFiles } from "./run_files_rule"

const log = getLogger("host")

/** The port last used and the hashes of signed-in browsers' tokens. */
const STATE_SETTING = "web.state"

/** What runs the web interface without the desktop app: a Node.js program. */
export interface HostOptions {
  /**
   * Everything the host stores. There is no default, so it is never the desktop app's folder by accident. One host at a time per folder.
   * A folder that is not there is made for this user alone. One that is there keeps its mode; what in it holds data is made private.
   */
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
  readonly openFolder?: (folder: string) => Promise<void>
  /**
   * Whether the browsers that open the page run on this computer. Then a user may type the path of a
   * certificate file under Settings > Network. Otherwise the interface takes no certificate file path
   * and no git remote URL that is read from this computer's disk, and a run tells nothing of what is
   * at a path outside the repository folder.
   */
  readonly browserOnThisComputer: boolean
  /**
   * Which files on this computer a run may send. Absent: nothing is asked and every file is refused.
   * A file in the data folder is refused whatever this says, unless it belongs to
   * the checkout of the run's own repository.
   */
  readonly runFiles?: HostRunFiles
  /**
   * A place for what the page remembers, such as the chosen environment and the
   * tips already seen. Absent: the browser keeps it, by host name. The theme among
   * it is also written into the page a browser gets before it is signed in.
   */
  readonly memory?: HostMemory
  /**
   * Sign-ins last only while the host runs: they are held in memory and never written, so each one
   * ends with the process, however that ends, and after 30 days at the latest. Absent: a sign-in
   * lasts 30 days, also over a restart on the same port.
   */
  readonly signInsEndWithHost?: boolean
  /**
   * `manual`: a workspace starts with **Commit automatically** off, and tracking
   * or opening one makes no commit and no push. Absent: `auto`, as in the desktop app.
   */
  readonly gitStart?: WorkspaceGitMode
  /**
   * A name for the product, of at most 60 characters, and the path of an SVG file of at most 1 MB
   * that stands for its logo and icon. Absent: APIWeave's. The name holds for the whole process,
   * so one process runs hosts of one brand only.
   */
  readonly brand?: { readonly name: string; readonly logo: string }
}

/** Where the built interface has its logo and its icon. */
const LOGO_PATHS: readonly string[] = ["/apiweave.svg", "/apiweave-small.svg", "/apiweave.png", "/favicon.ico"]

const LOGO_HEADERS = {
  "Content-Type": "image/svg+xml",
  // Opened by its address the logo is a document of the interface's own origin, where it may do nothing.
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
}

const MAX_NAME_CHARACTERS = 60
const MAX_LOGO_BYTES = 1024 * 1024

/** The logo's bytes, once the name and the file are ones the pages can carry. */
function readBrand({ name, logo }: NonNullable<HostOptions["brand"]>) {
  if (name.trim() === "" || [...name].length > MAX_NAME_CHARACTERS || /\p{Cc}/u.test(name)) {
    throw new Error(`brand.name must be 1 to ${MAX_NAME_CHARACTERS} characters, not only spaces, and without control characters`)
  }
  const bytes = readFileSync(logo)
  // The program that hosts is trusted: this only catches the wrong file.
  if (bytes.length > MAX_LOGO_BYTES || !bytes.includes("<svg")) throw new Error(`brand.logo must be an SVG file of at most 1 MB: ${logo}`)
  return bytes
}

export interface Host {
  /**
   * A link that signs in whichever browser opens it first, for one minute. A
   * host may add a `#/…` place of the interface to it, which the browser is on
   * once signed in.
   */
  signInUrl(): string
  /**
   * Opens a repository with the user's own git, as `GitSyncService.openRepository` describes.
   * The call commits and pushes nothing. Call it before the link is handed out: a page
   * that is open already does not list a new workspace until it is reloaded.
   */
  openRepository(url: string, branch?: string): Promise<OpenedRepository>
  /** The handlers the interface calls. */
  readonly router: IpcRouter
  /**
   * Ends what is running as `interrupted`, git that waits for a remote too, and closes everything.
   * An import from an address that does not answer ends by itself within 30 seconds.
   */
  stop(): Promise<void>
}

/**
 * The database, the copies taken of it and git's clones hold responses and
 * variables as they are: only this user may read them. SQLite gives its write
 * log the database's mode.
 */
function keepPrivate(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const database = resolveDatabasePath(dataDir)
  closeSync(openSync(database, "a", 0o600))
  chmodSync(database, 0o600)
  for (const folder of [backupsDirectory(database), path.join(dataDir, "git")]) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(folder, 0o700)
  }
}

/**
 * Serves the web interface from plain Node.js. It has workflows, runs,
 * recording and version history. It has no coding agents, updates or git
 * accounts: what is not registered here cannot be called.
 */
export async function startHost(options: HostOptions): Promise<Host> {
  // Refused before anything is written.
  localhostName(options.name)
  // Older ones would start, then leave every network setting unapplied.
  if (!isSupportedNode()) throw new Error(`A host needs ${LOWEST_NODE}; this is Node.js ${process.versions.node}.`)
  const logo = options.brand === undefined ? undefined : readBrand(options.brand)
  const dataDir = path.resolve(options.dataDir)
  const isNewProfile = !existsSync(resolveDatabasePath(dataDir))
  keepPrivate(dataDir)
  const database = initDatabase({ userDataPath: dataDir, log: (message) => log.info(message) })
  const stopping = new AbortController()
  let core: Core | null = null
  let web: WebHost | null = null

  const close = async (): Promise<void> => {
    stopping.abort(INTERRUPTED)
    // Before the tabs are cut off: the one that records saves its last steps.
    await core?.recordingService.shutdown().catch((error: unknown) => log.warn("could not end the recording", error))
    await web?.stop({ signOut: false })
    if (core !== null) {
      core.schedules.dispose()
      const { scheduler, gitSync, pendingLayouts, storageService, http } = core
      await Promise.allSettled([scheduler.shutdown(2000), gitSync.dispose()])
      // After the runs have ended. A request that still waits for its answer is cut: the program that embeds us goes on.
      await http.destroy().catch((error: unknown) => log.warn("could not close the connections", error))
      pendingLayouts.flush()
      storageService.dispose()
    }
    cleanUpDatabase(database.database, (message) => log.warn(message))
    database.close()
  }

  // Not before the folder is open, so that a start that is refused changes nothing of a host that runs.
  const nameBefore = setAppName(options.brand?.name)
  try {
    const publish = (channel: string, value: unknown): void => web?.publish(channel, value)
    const router = new IpcRouter({
      reportError: ({ domain, action, code, message }) => log.error(`${domain}.${action} rejected (${code}): ${message}`),
      onAgentWrite: (event) => publish(AGENT_WRITE_CHANNEL, event),
    })
    // There is no window: what would be its calls are only a browser's.
    const noWindow: InterfaceClient = { kind: "window", isOpen: () => false, send: () => undefined }
    const calls = new PrivilegedCalls({ handle: () => undefined }, noWindow)
    const memory = options.memory === undefined ? undefined : pageMemory(options.memory)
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
        ...(memory === undefined ? {} : { remember: memory.remember }),
        revealDataFolder: () => {
          if (options.openFolder === undefined) throw new Error("this host cannot show a folder")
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
      allowFiles: () => hostRunFiles(options.runFiles, dataDir),
      certificatePaths: options.browserOnThisComputer,
      ...(options.browserOnThisComputer ? {} : { mayTellAbout: hostMayTell(options.runFiles, dataDir) }),
      hostCli: null,
      ...(options.gitStart === undefined ? {} : { gitStart: options.gitStart }),
      stop: stopping.signal,
    })
    if (core === null) throw new Error("the secrets key could not be opened")
    const { gitSync } = core
    registerHistoryHandlers(calls, gitSync, options.openExternal, (event) => publish(AGENT_WRITE_CHANNEL, event), options.browserOnThisComputer)

    const settings = new AppSettingsRepository(database.kvStore)
    const interfaceDir = path.resolve(options.interfaceDir)
    web = new WebHost({
      router,
      calls: { call: (client, channel, args) => calls.call(client, channel, args), closed: () => undefined },
      serveFile: async (pathname) =>
        logo !== undefined && LOGO_PATHS.includes(pathname)
          ? new Response(logo, { headers: LOGO_HEADERS })
          : rendererFile(interfaceDir, pathname, WEB_CONTENT_SECURITY_POLICY, diskFile),
      state: { read: () => settings.get(STATE_SETTING), write: (state) => settings.set(STATE_SETTING, state) },
      name: options.name,
      signedOutText: options.signedOutText,
      signInsEndWithHost: options.signInsEndWithHost === true,
      ...(memory === undefined ? {} : { remembered: memory.all, theme: memory.theme }),
      // What a host registers never varies, so the page's other features are all absent.
      offers: [
        ...(options.gitStart === "manual" ? [] : (["auto-commit-start"] as const)),
        ...(options.openFolder === undefined ? [] : (["folder-window"] as const)),
        ...(options.runFiles === undefined ? [] : (["run-files"] as const)),
        ...(options.browserOnThisComputer ? (["local-paths"] as const) : []),
      ],
      // No port of its own: 80 and 47280 are the desktop app's, and its browsers are signed out when its port changes.
      ports: [],
    })
    await web.start()
    void gitSync.start().catch((error: unknown) => log.warn("version history sync could not start", error))
    core.schedules.start()

    const started = web
    let stopped: Promise<void> | null = null
    return {
      router,
      signInUrl: () => started.signInUrl(),
      openRepository: (url, branch) => gitSync.openRepository(url, branch),
      stop: () => (stopped ??= close()),
    }
  } catch (error) {
    await close()
    setAppName(nameBefore)
    throw error
  }
}
