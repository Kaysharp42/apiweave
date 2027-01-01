// fallow-ignore-file code-duplication -- the agents registry table is the typed routing surface of this process: every row names a channel and forwards to its service method, so any channel gained clones every other by construction (same reasoning as `src/utils/apiweaveClient.ts`); fallow 2.104 has no range form, so file-level is the only single-justification form available
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, session, shell } from "electron"
import type { MenuItemConstructorOptions, Tray } from "electron"
import path from "node:path"
import os from "node:os"
import { existsSync, renameSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { IpcRouter, attachIpcRouter } from "../core/ipc/index"
import { isTrustedSender } from "../core/ipc/register"
import { WebInterface, registerWebInterfaceHandlers, webPageMemory } from "./web_interface"
import { rendererFile } from "../core/web/renderer_files"
import type { InterfaceClient } from "../core/web"
import type { InitializedDatabase } from "../core/db"
import { resolveDatabasePath } from "../core/db/connection"
import { readStorageUsage, startDatabase } from "./database_startup"
import { createCore, reportCount } from "../core/host/create_core"
import { STORAGE_LIMIT_CHOICES } from "@shared/constants/storageLimits"
import { cleanUpDatabase } from "../core/db/maintenance"
import { AppSettingsRepository, SecretRepository, WorkspaceRepository } from "../core/repositories"
import type { GitSyncService } from "../core/git/git_sync_service"
import { HostCliService } from "../core/git/accounts/host_cli_service"
import { cancelSignInWhenDocumentGoes, createCodeLink, registerGitHandlers, type GitSignIns } from "../core/host/git_sync"
import { EditsSettler } from "./edits_settle"
import { AgentOutputStreams } from "./agent_output_streams"
import { PrivilegedCalls } from "../core/host/privileged_calls"
import { KeyfileLocked, KeyfileMissing, openKeyfile, type Keyfile } from "../core/secrets/keyfile"
import { osKeyProtector } from "./key_protector"
import { AgentService, BrowserRecordingService, StorageService } from "../core/services"
import { machineBrowserSettings } from "../core/services/machine_browser_settings"
import { RunScheduler } from "../core/runner"
import type { AgentRunApprovalDecision, AgentRunApprovalRequest, SchedulerDeps } from "../core/runner/scheduler"
import type { AppHandlerDeps } from "../core/ipc/handlers/app"
import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import { installedFirefox } from "../core/runner/browser/installed_firefox"
import { BrowserInstaller } from "./browser_installer"
import { McpHost } from "../core/mcp"
import { DEFAULT_MCP_PORT } from "../core/mcp/host"
import type { PendingLayouts } from "../core/mcp/pendingLayouts"
import { AgentEventBroker } from "../core/agents/agent_event_broker"
import { commandInterpreter, searchProgramsOnPathOnly } from "../core/agents/executable"
import { hydratePathFromLoginShell } from "../core/agents/login_path"
import { AgentProcessManager } from "./agent_process_manager"
import type { AgentDefinition } from "@shared/types/AgentDefinition"
import type { AgentScope } from "@shared/types/AgentScope"
import type { AgentEmbeddedLaunchRequest, AgentLaunchRequest } from "@shared/types/AgentsBridge"
import type { McpStatus } from "@shared/types/McpStatus"
import type { AgentWriteEvent } from "@shared/types/AgentWriteEvent"
import type { RunInputsMissingEvent } from "@shared/types/RunInputsMissingEvent"
import {
  AGENT_CHANNELS,
  AGENT_OUTPUT_PORT_CHANNEL,
  AGENT_SESSION_CHANGED_CHANNEL,
  AGENT_STREAM_CHANNELS,
  AGENT_WRITE_CHANNEL,
  BROWSER_CHANNELS,
  BROWSER_INSTALL_STATUS_CHANNEL,
  GIT_EDITS_SETTLE_REPLY_CHANNEL,
  NETWORK_CHANNELS,
  RUN_INPUTS_MISSING_CHANNEL,
  SCHEDULE_OPEN_CHANNEL,
  SCREEN_READER_ARG,
  UPDATE_STATUS_CHANGED_CHANNEL,
  WINDOW_CLOSE_ACK_CHANNEL,
  WINDOW_CLOSE_REPLY_CHANNEL,
  WINDOW_CLOSE_REQUEST_CHANNEL,
} from "../core/ipc/channels"
import { UpdateManager } from "./updater"
import { CONTENT_SECURITY_POLICY, isAppUrl, restrictPermissions, WEB_CONTENT_SECURITY_POLICY } from "./web_security"
import { getLogger } from "../core/logging/logger"
import { initLogging, ipcLog, logFilePath, revealLogFile, setLogRetentionDays } from "./logging"
import { startupFailureMessage } from "./startup_failure"
import { runSmokeTest, SMOKE_TEST_SWITCH, storeOrReadSecret } from "./smoke_test"
import { launchBrowser, loadBrowserDriver } from "../core/runner/browser/session"
import {
  AGENT_RUN_APPROVAL_BUTTONS,
  AGENT_RUN_APPROVAL_TIMEOUT_MS,
  agentRunApprovalDecision,
  agentRunApprovalText,
} from "./agent_run_approval"
import { RUN_FILES_TIMEOUT_MS, runFilesDecision, runFilesQuestions } from "./run_files_question"
import { RunFilePermissions, type RunFilesDecision, type RunFilesRequest } from "../core/services/run_file_permissions"
import {
  askRendererToClose,
  askTabsThenWindow,
  createQuitCoordinator,
  createQuitGate,
  type CloseRequestTarget,
} from "./close_handshake"
import { RunInputsNoticeThrottle } from "./run_inputs_notice"
import { HIDDEN_ARG, createTray, getOpenAtLogin, launchedHidden, setOpenAtLogin, setTrayMenu } from "./background"
import { devProfile, enterDevProfile, isDevBuild } from "./dev_profile"
import { notifyScheduleFailed } from "./schedule_notification"
import type { ProjectScheduleService } from "../core/services/project_schedule_service"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { ScheduleOpenEvent } from "@shared/types/ScheduleOpenEvent"
import { findLaunchNode } from "../core/mcp/connect/node_runtime"
import { codexEntry } from "../core/agents/mcp_ask"
import { installMcpLauncher } from "./mcp_launcher"
import { registerAgentConnectionHandlers } from "./mcp_agent_connections"
import { MCP_CATALOG_FILE, MCP_TOKEN_FILE } from "../core/mcp/launcher/contract"
import type { BackgroundSettings } from "@shared/types/BackgroundSettings"
import type { WindowChromeState } from "@shared/types/WindowChromeState"
import type { ThemePreference } from "@shared/types/ThemePreference"
import {
  isWindowChromeRequest,
  NATIVE_CONTROLS_HEIGHT,
  overlayColors,
  windowColors,
} from "./window_chrome"
import {
  initialWindowTheme,
  storedWindowPreference,
  WINDOW_THEME_SETTING,
} from "./window_theme"
import type { UpdatePolicy, UpdateStatus } from "@shared/types/UpdateStatus"
import { isUpdatePolicy } from "@shared/types/UpdateStatus"
import type { AppInfo } from "@shared/types/AppInfo"

enterDevProfile()

const bootstrapLog = getLogger("bootstrap")
const isSmokeTest = app.commandLine.hasSwitch(SMOKE_TEST_SWITCH)
const rendererLog = getLogger("renderer")
const mcpLog = getLogger("mcp")
const agentsLog = getLogger("agents")

// Bind the logging system before anything else in this file runs: the
// single-instance and canonicalisation lines below are the first records of a
// session, and the ones a crash report most needs to see.
initLogging()
if (isDevBuild()) bootstrapLog.info(`development build; everything it stores is in ${devProfile()}`)

// Before anything is started.
searchProgramsOnPathOnly()

// Before anything resolves an executable: a GUI-launched app inherits the
// desktop session's PATH, not the user's. See hydratePathFromLoginShell.
const hydratedPath = hydratePathFromLoginShell()
if (hydratedPath !== null) {
  bootstrapLog.info(`PATH hydrated from ${process.env["SHELL"]}`)
}

// The single request channel. The composition root (whenReady) constructs the
// services and calls registerAllHandlers onto it before attaching; the MCP host
// exposes the same router as a second transport. Every rejected dispatch is
// reported to the daily log file, so a refused workflow save leaves a
// line that names the domain, action, error code and message.
const ipcRouter = new IpcRouter({
  reportError: ({ domain, action, code, message, details }) => {
    ipcLog.error(`${domain}.${action} rejected (${code}): ${message}`, details ?? "")
  },
  // Every MCP write, forwarded to the renderer so it can refetch what the agent
  // changed. Only workflow writes announce themselves from the repository layer;
  // this is what covers workspaces, projects, environments and node presets.
  onAgentWrite: (event) => publishDataRefresh(event),
})

/** The desktop window as one of the open interfaces, whichever `BrowserWindow` is behind it now. */
const windowClient: InterfaceClient = {
  kind: "window",
  isOpen: () => mainWindow !== null && !mainWindow.isDestroyed() && !mainWindow.webContents.isCrashed(),
  send: (channel, payload) => {
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
  },
}

/** One event to every open interface: the window, and browsers on the web interface. */
function publishToClients(channel: string, value: unknown): void {
  webInterface?.publish(channel, value)
  windowClient.send(channel, value)
}

const editsSettler = new EditsSettler(() => [windowClient, ...(webInterface?.clients() ?? [])])

/** Tell the renderer to refetch a domain written underneath it: by an agent over MCP, or by an import from a workspace's remote. */
function publishDataRefresh(event: AgentWriteEvent): void {
  publishToClients(AGENT_WRITE_CHANNEL, event)
}

/** A file of the interface, read by Electron, which reads inside app.asar. */
const readAsElectron = (filePath: string): Promise<Response> => net.fetch(pathToFileURL(filePath).toString())

const versionOrUnknown = (version: string | undefined): string => version ?? "unknown"

/** The Settings install check starts Firefox once; a hang must not hold the page or quit for Playwright's 180 s default. */
const FIREFOX_CHECK_TIMEOUT_MS = 60_000

/** A hidden launch is the user's own unless this is the smoke test, which always shows. */
const launchedHiddenOutsideSmokeTest = (): boolean => !isSmokeTest && launchedHidden()

/** The packaged-app smoke test: the window loads, a PTY spawns, the browser driver resolves, Playwright Firefox installs and launches — then the app exits. */
function startSmokeTest(
  windowLoaded: Promise<boolean>,
  agentPtyHost: AgentProcessManager,
  storedSecret: (() => Promise<string>) | undefined,
  installAndLaunchFirefox: (() => Promise<string>) | undefined,
): void {
  if (!isSmokeTest) return
  void runSmokeTest(
    {
      windowLoaded,
      spawnPty: () =>
        agentPtyHost.start({
          sessionId: "smoke-test",
          file: process.platform === "win32" ? commandInterpreter() : "/bin/sh",
          args: process.platform === "win32" ? ["/c", "exit"] : ["-c", "exit 0"],
          cwd: app.getPath("temp"),
          env: {},
          cols: 80,
          rows: 24,
          sessionIdPattern: null,
        }),
      loadBrowserDriver,
      ...(storedSecret === undefined ? {} : { storedSecret }),
      ...(installAndLaunchFirefox === undefined ? {} : { installAndLaunchFirefox }),
    },
    (message) => bootstrapLog.info(message),
  ).then(async (code) => {
    await browserInstaller?.shutdown()
    browserInstaller = null
    database?.close()
    database = null
    app.exit(code)
  })
}

let database: InitializedDatabase | null = null
let scheduler: RunScheduler | null = null
let storage: StorageService | null = null
let mcpHost: McpHost | null = null
let webInterface: WebInterface | null = null
// Layouts an agent has not applied yet; applied before the database closes.
let pendingLayouts: PendingLayouts | null = null
// Module scope for the same reason `mcpHost` is: `before-quit` has to reach it,
// and it is built inside the composition root.
let agentProcesses: AgentProcessManager | null = null
// Module scope for the same reason, and because the repositories built before
// it already report their writes to it.
let gitSync: GitSyncService | null = null
let schedules: ProjectScheduleService | null = null
// A sign-in's gh or glab waits up to 15 minutes for its code; quitting stops it.
let gitSignIns: GitSignIns | null = null
// Quitting closes a recording's browser, waiting briefly for the canvas to save
// its steps and persisting what is still unsaved for the next launch.
let browserRecording: BrowserRecordingService | null = null
// Quitting kills a Playwright Firefox download in progress; nothing is launched without INSTALLATION_COMPLETE.
let browserInstaller: BrowserInstaller | null = null
let isQuitting = false
let preparingDatabase = false
let showAfterStartup = false
// Closing the window hides it to the tray (app_settings background.closeToTray).
let closeToTray = false
// Set once an update install is under way: it closes the window itself, and hiding would stall it.
let installingUpdate = false
let tray: Tray | null = null

if (process.platform === "linux") {
  app.commandLine.appendSwitch("ozone-platform-hint", "auto")
}

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

let mainWindow: BrowserWindow | null = null
/**
 * The appearance the window painted last run, read from `app_settings` at
 * startup and kept current from `window:applyChrome`. It is what a new window
 * opens in, so the launch does not flash the wrong ground first.
 *
 * The preference, not the resolved theme: a `system` user must follow an OS
 * flip that happened while the app was closed, and only "system" can be told
 * apart from an explicit dark choice.
 */
let savedWindowPreference: ThemePreference | null = null

/**
 * The window's side of the quit handshake. A direct `webContents` channel, not
 * the router: only this window's own document may answer, and no MCP client can.
 */
function closeRequestTarget(win: BrowserWindow): CloseRequestTarget {
  const contents = win.webContents
  return {
    alive: () => !win.isDestroyed() && !contents.isCrashed(),
    request: () => contents.send(WINDOW_CLOSE_REQUEST_CHANNEL),
    listen: ({ ack, reply, gone }) => {
      const onAck = (event: Electron.IpcMainEvent): void => {
        if (isTrustedSender(event)) ack()
      }
      const onReply = (event: Electron.IpcMainEvent, proceed: unknown): void => {
        if (isTrustedSender(event)) reply(proceed === true)
      }
      contents.ipc.on(WINDOW_CLOSE_ACK_CHANNEL, onAck)
      contents.ipc.on(WINDOW_CLOSE_REPLY_CHANNEL, onReply)
      contents.on("render-process-gone", gone)
      contents.on("destroyed", gone)
      return () => {
        contents.ipc.removeListener(WINDOW_CLOSE_ACK_CHANNEL, onAck)
        contents.ipc.removeListener(WINDOW_CLOSE_REPLY_CHANNEL, onReply)
        if (contents.isDestroyed()) return
        contents.removeListener("render-process-gone", gone)
        contents.removeListener("destroyed", gone)
      }
    },
  }
}

/** A browser tab cannot be asked, and cannot save once the app has ended, so the app asks its own user. */
async function goOnWithoutTabEdits(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: "Unsaved changes in your browser",
    message: "A browser tab has unsaved changes",
    detail: "Save them in the browser first. After APIWeave has ended, the tab can only download them.",
    buttons: ["Cancel", "Quit anyway"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return response === 1
}

// Closing the window quits the app (`window-all-closed`), so both routes share
// one gate: the renderer flushes pending saves and settles unsaved work first.
const mayQuit = createQuitGate(
  () => askTabsThenWindow(webInterface?.hasUnsavedTabs() === true, goOnWithoutTabEdits, () => {
    if (mainWindow === null) return Promise.resolve(true)
    // Quitting from the tray asks a hidden window, whose unsaved-work prompt
    // nobody could see. Saving usually answers at once; a page still busy
    // after a moment is shown, so a prompt is never asked of an empty screen.
    const win = mainWindow
    const reveal = setTimeout(() => {
      if (!win.isDestroyed() && !win.isVisible()) showMainWindow()
    }, 300)
    return askRendererToClose(closeRequestTarget(win)).finally(() => clearTimeout(reveal))
  }),
  () => app.quit(),
)

function showMainWindow(): void {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    void createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** The tray exists while something can put the window there. */
function syncTray(startedHidden: boolean): void {
  if (closeToTray || startedHidden) {
    const web = webInterface
    const actions = {
      open: showMainWindow,
      openInBrowser: web?.isRunning() === true ? () => void web.openInBrowser() : undefined,
      quit: () => app.quit(),
    }
    if (tray === null) tray = createTray(path.join(__dirname, "tray.png"), actions)
    else setTrayMenu(tray, actions)
    return
  }
  tray?.destroy()
  tray = null
}

function frontendDistDir(): string {
  // A packaged build serves only the renderer it shipped with: honouring the
  // override there would let anything that can set an environment variable
  // swap in a document that inherits the preload bridge.
  if (app.isPackaged) return path.join(process.resourcesPath, "renderer")
  return process.env["APIWEAVE_FRONTEND_DIST"] || path.resolve(app.getAppPath(), "dist/renderer")
}

/**
 * Tell the renderer whether a screen reader is listening.
 *
 * The one consumer is the agent terminal: xterm's `screenReaderMode` mirrors
 * every rendered row into a DOM tree and fires a callback per printed
 * character, which measured at ~2.7x the renderer CPU of the terminal itself
 * under a TUI agent redrawing its whole screen — the difference between an idle
 * app and a laggy one while Claude Code or opencode is running. So it is built
 * when someone needs it and not otherwise, which is the same call VS Code makes
 * for its own terminal.
 *
 * `--force-renderer-accessibility` is honoured beside the detection because
 * detection is Chromium's, and on Linux it depends on an at-spi bridge that a
 * minimal desktop may not be running: the flag is the documented way to say
 * "assistive tech is here" when the automatic answer is wrong.
 *
 * ponytail: read once at window creation, so a screen reader started *after*
 * the app needs a restart to be noticed. `accessibility-support-changed` plus a
 * live `terminal.options.screenReaderMode` flip if that ever comes up.
 */
function screenReaderArgs(): string[] {
  const present =
    app.isAccessibilitySupportEnabled() ||
    app.commandLine.hasSwitch("force-renderer-accessibility")
  return present ? [SCREEN_READER_ARG] : []
}

/**
 * Replaces Electron's default menu. Its accelerators answer any keystroke the
 * renderer does not claim, so Ctrl+R during a run reloaded the window and threw
 * the run's progress away, and Ctrl+W could close the window instead of a tab.
 * The window is frameless, so Windows and Linux never showed that menu anyway:
 * they get none. macOS keeps the role-based minimum it needs for Cmd+C/V/Z,
 * Hide and Quit; none of those roles carries a reload or close accelerator.
 * A development build adds Toggle Developer Tools (Ctrl+Shift+I, or Alt+Cmd+I on macOS).
 */
function installApplicationMenu(): void {
  const developer: MenuItemConstructorOptions[] = isDevBuild()
    ? [{ label: "Developer", submenu: [{ role: "toggleDevTools" }] }]
    : []
  const template: MenuItemConstructorOptions[] = process.platform === "darwin"
    ? [{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }, ...developer]
    : developer
  Menu.setApplicationMenu(template.length > 0 ? Menu.buildFromTemplate(template) : null)
}

/**
 * Paint what the page cannot: the window background for the renderer's theme,
 * and the native controls, dimmed with the page under a dialog. The overlay is
 * Windows/Linux only: macOS shows its traffic lights, which the OS colours.
 */
function applyWindowChrome(win: BrowserWindow, state: WindowChromeState): void {
  if (win.isDestroyed()) return
  win.setBackgroundColor(windowColors(state.theme).background)
  if (process.platform !== "darwin") {
    win.setTitleBarOverlay({
      ...overlayColors(state),
      height: NATIVE_CONTROLS_HEIGHT,
    })
  }
}

/** Resolves whether the window loaded app://local/. */
async function createWindow(show = true): Promise<boolean> {
  // Native controls are drawn over the main column's top row rather than by us: Windows and
  // Linux get titleBarOverlay, which is also what gives Windows 11 its snap
  // layouts on hover, and macOS keeps its traffic lights with hiddenInset.
  // Before the renderer has painted, the appearance the window painted last
  // run is what it will paint again; the OS light/dark guess is only the
  // first-run fallback. A saved `system` preference asks the OS here, so an
  // OS flip while the app was closed still opens in the right ground.
  const colors = windowColors(
    initialWindowTheme(savedWindowPreference, nativeTheme.shouldUseDarkColors),
  )
  const win = new BrowserWindow({
    show,
    width: 1280,
    height: 800,
    // Below the ~1024px the canvas toolbar was sized against, and low enough
    // for 1366×768 at 125% scaling (~1093×614 logical) to open at its real
    // size rather than being clipped. A tiling compositor gives the window the
    // tile it decided on and ignores this hint, but Chromium still keeps the
    // *viewport* at the minimum — so the floor is kept at the smallest desktop
    // shell that still lays out: the 768px compact breakpoint plus room for
    // the rail, and a top row, content and footer that still fit vertically.
    // Below 1024px the shell auto-rails the sidebar to 68px (see
    // `useSidebarChrome`), which is what keeps the canvas toolbar whole at this
    // floor.
    minWidth: 800,
    minHeight: 560,
    backgroundColor: colors.background,
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hiddenInset" as const,
          // Centred in the rail's 40px top row (`--aw-top-row`). The 12px start
          // leaves the three 12px lights ending at x≈66, inside the 68px rail,
          // so no main-column content ever sits under them.
          trafficLightPosition: { x: 12, y: 13 },
        }
      : {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: {
            color: colors.titleBar,
            symbolColor: colors.symbols,
            height: NATIVE_CONTROLS_HEIGHT,
          },
        }),
    // Packaged Windows/macOS builds get the taskbar/dock icon from the exe's
    // embedded resource (electron-builder's build.win/mac.icon), but this is
    // still needed for dev (`npm start`) and for Linux, where windows are
    // identified by this option rather than an embedded icon.
    icon: path.join(__dirname, "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: screenReaderArgs(),
    },
  })

  mainWindow = win

  win.on("close", (event) => {
    if (closeToTray && !isQuitting && !installingUpdate) {
      event.preventDefault()
      win.hide()
      return
    }
    if (!mayQuit()) event.preventDefault()
  })

  win.on("closed", () => {
    mainWindow = null
  })

  // The crash itself is logged by electron-log's event logger (initLogging).
  // Without this the window stays open on a blank page with nothing to click.
  win.webContents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit" || isQuitting || win.isDestroyed()) return
    void dialog
      .showMessageBox(win, {
        type: "error",
        message: "The APIWeave window crashed",
        detail: `Reason: ${details.reason}. Changes made in the last moment before the crash may not have been saved.`,
        buttons: ["Reload", "Quit"],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0 && !win.isDestroyed()) {
          win.reload()
          return
        }
        app.quit()
      })
  })

  cancelSignInWhenDocumentGoes(win.webContents, () => void gitSignIns?.cancelFor(windowClient))

  // Never let the privileged app:// document navigate to attacker-controlled
  // content — that content would inherit the same preload/IPC bridge.
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault()
    }
  })

  // Renderer-created windows (e.g. target="_blank" links) never get the
  // privileged preload. http/https links open in the system browser instead.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      void shell.openExternal(url)
    }
    return { action: "deny" }
  })

  try {
    const rendererUrl = "app://local/"
    await win.loadURL(rendererUrl)
    rendererLog.info(`loaded ${rendererUrl}`)
    return true
  } catch (error) {
    if (error instanceof Error) {
      rendererLog.error(`load failed: ${error.message}`)
      return false
    }

    throw error
  }
}

/**
 * Open the secrets keyfile, or ask the user what to do when the secrets in the
 * database cannot be opened: the keyfile is missing (a database restored
 * without it), or the OS keychain that seals it will not open it (locked, or a
 * data folder copied from another machine or user). Quitting (the default)
 * changes nothing, so the keyfile can still be put back or the keychain
 * unlocked; the other choice deletes the secrets that can no longer be opened
 * and starts with a new keyfile — an unopenable one is set aside, never
 * deleted. Returns `null` when the user chose to quit.
 */
function openKeyfileAtStartup(keyfilePath: string, secrets: SecretRepository): Keyfile | null {
  const os = osKeyProtector()
  if (os.protector === null) {
    bootstrapLog.warn(`secrets keyfile is stored unencrypted: ${os.reason}`)
  }
  try {
    return openKeyfile(keyfilePath, os.protector, secrets.countSealed())
  } catch (error) {
    if (!(error instanceof KeyfileMissing || error instanceof KeyfileLocked)) throw error
    if (isSmokeTest) {
      // Nobody is there to answer the question.
      bootstrapLog.error(error.message)
      return null
    }
    const choice = dialog.showMessageBoxSync({
      type: "error",
      title: "APIWeave secrets key is missing",
      message: "Your stored secrets cannot be decrypted",
      detail: `${error.message}\n\nData folder: ${app.getPath("userData")}`,
      buttons: ["Quit", "Delete stored secrets and continue"],
      defaultId: 0,
      cancelId: 0,
    })
    if (choice !== 1) return null
    const deleted = secrets.deleteAll()
    if (error instanceof KeyfileLocked) {
      renameSync(keyfilePath, `${keyfilePath}.unopenable-${Date.now()}`)
    }
    bootstrapLog.warn(`${error.name}: deleted ${deleted} undecryptable secret(s) at the user's request`)
    return openKeyfile(keyfilePath, os.protector, 0)
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()
bootstrapLog.info(`single-instance-lock=${hasSingleInstanceLock}`)

if (!hasSingleInstanceLock) {
  bootstrapLog.info("second instance rejected; quitting")
  app.quit()
} else {
  app.on("second-instance", (_event, argv) => {
    // The MCP launcher starts the app hidden whenever it cannot reach the MCP
    // server — including while this instance runs with the server off. That
    // is not the user asking for the window.
    if (argv.includes(HIDDEN_ARG)) {
      bootstrapLog.info("second-instance event from a hidden launch; leaving the window as it is")
      return
    }
    bootstrapLog.info("second-instance event; showing existing window")
    // Also the way back to a window hidden on a desktop that shows no tray.
    if (mainWindow !== null) showMainWindow()
    else showAfterStartup = true
  })

  app.whenReady().then(async () => {
    installApplicationMenu()
    restrictPermissions(session.defaultSession)
    const startedHidden = launchedHiddenOutsideSmokeTest()
    // Asked before startup creates the file: only then is this a new profile.
    const isNewProfile = !existsSync(resolveDatabasePath(app.getPath("userData")))
    preparingDatabase = true
    const startup = await startDatabase(app.getPath("userData"), startedHidden || isSmokeTest)
    preparingDatabase = false
    database = startup.database
    const userData = app.getPath("userData")
    const logsDir = app.getPath("logs")
    const version = app.getVersion()
    const openExternal = (url: string): Promise<void> => shell.openExternal(url)
    const openSecretsKey = (secrets: SecretRepository): Uint8Array | null =>
      openKeyfileAtStartup(path.join(userData, "keyfile.json"), secrets)?.masterKek ?? null
    // fallow-ignore-next-line complexity -- one question after the other, with a window or without; the decisions are tested in run_files_question.test.ts.
    const askRunFiles = async (request: RunFilesRequest, signal: AbortSignal): Promise<RunFilesDecision> => {
      let decision: RunFilesDecision = "always"
      for (const question of runFilesQuestions(request)) {
        if (decision === "deny") break
        const options: Electron.MessageBoxOptions = {
          type: "warning",
          ...question,
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          // Closed as cancelled, a no, on timeout or when the run is cancelled.
          signal: AbortSignal.any([signal, AbortSignal.timeout(RUN_FILES_TIMEOUT_MS)]),
        }
        // On its own when the window is in the tray: a browser may have started the run.
        const win = mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : null
        if (win !== null && !win.isFocused()) win.flashFrame(true)
        const { response } = win === null ? await dialog.showMessageBox(options) : await dialog.showMessageBox(win, options)
        if (win !== null && !win.isDestroyed()) win.flashFrame(false)
        const answer = runFilesDecision(response)
        if (answer !== "always") decision = answer
      }
      return decision
    }
    const allowFiles = (workspaces: WorkspaceRepository): NonNullable<SchedulerDeps["allowFiles"]> => {
      const runFiles = new RunFilePermissions(workspaces, askRunFiles)
      return (request, signal) => runFiles.allow(request, signal)
    }
    const approveAgentRun = async (request: AgentRunApprovalRequest, signal: AbortSignal): Promise<AgentRunApprovalDecision> => {
      if (readAutoApproveAgentRuns()) {
        mcpLog.info(`agent run ${request.runId}: secrets auto-approved by the MCP setting`)
        return signal.aborted ? "deny" : "once"
      }
      const win = mainWindow
      if (win === null || win.isDestroyed()) return "deny"
      if (!win.isFocused()) win.flashFrame(true)
      const { message, detail } = agentRunApprovalText(request)
      const { response } = await dialog.showMessageBox(win, {
        type: "warning",
        title: "Allow an agent to use your secrets?",
        message,
        detail,
        buttons: [...AGENT_RUN_APPROVAL_BUTTONS],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        // Closed as cancelled — a deny — on timeout or when the run is cancelled.
        signal: AbortSignal.any([signal, AbortSignal.timeout(AGENT_RUN_APPROVAL_TIMEOUT_MS)]),
      })
      if (!win.isDestroyed()) win.flashFrame(false)
      const decision = agentRunApprovalDecision(response)
      mcpLog.info(
        `agent run ${request.runId}: secrets ${decision === "deny" ? "denied" : `allowed (${decision})`} by the user`,
      )
      return decision
    }
    // An agent retrying a refused run in a loop raises the window once per
    // workflow per cooldown, not on every attempt.
    const runInputsNotice = new RunInputsNoticeThrottle()
    const agentRunRefused = (refusal: RunInputsRefusal, agent: string): void => {
      mcpLog.info(`agent ${refusal.target.kind} run of '${refusal.target.name}' refused: values not set`)
      if (!runInputsNotice.admit(refusal)) return
      if (mainWindow !== null && !mainWindow.isDestroyed() && !mainWindow.isFocused()) mainWindow.flashFrame(true)
      publishToClients(RUN_INPUTS_MISSING_CHANNEL, { agent, refusal } satisfies RunInputsMissingEvent)
    }
    const appSettings = new AppSettingsRepository(database.kvStore)
    const webMemory = webPageMemory(appSettings)
    // About describes this process; none of it is configurable from there.
    const appHandlers: AppHandlerDeps = {
      info: {
        version,
        electron: versionOrUnknown(process.versions.electron),
        chromium: versionOrUnknown(process.versions.chrome),
        node: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        osVersion: os.release(),
        dataFolder: userData,
      } satisfies AppInfo,
      revealDataFolder: () => {
        void shell.openPath(userData)
      },
      remember: webMemory.remember,
    }
    const machine = (): WorkflowBrowserSettings => machineBrowserSettings(
      app.getPreferredSystemLanguages(),
      app.getLocale(),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    )

    // The appearance the window painted last run. Read here, before
    // `createWindow`, so the first frame opens in the user's preference rather
    // than guessing from the OS — except for `system`, which asks the OS.
    savedWindowPreference = storedWindowPreference(
      appSettings.get(WINDOW_THEME_SETTING),
    )
    // Whether an agent-started run may use its resolved secrets without the
    // native approval prompt. The MCP settings panel owns the switch; the
    // scheduler still limits an allowed run to the hosts it reported.
    const readAutoApproveAgentRuns = (): boolean =>
      database === null ? false : appSettings.getBoolean("mcp.autoApproveAgentRuns")
    const writeAutoApproveAgentRuns = (enabled: boolean): void => {
      if (database === null) return
      appSettings.setBoolean("mcp.autoApproveAgentRuns", enabled)
    }

    // Everything the window and signed-in browsers may do and an agent may not.
    // Registered here, in `createCore` and in the modules below, never on `ipcRouter`.
    const calls = new PrivilegedCalls(ipcMain, windowClient)
    // After signing in in the browser, back to where the user started. A tab is already there.
    const focusClient = (client: InterfaceClient): void => {
      if (client.kind === "window" && client.isOpen()) mainWindow?.focus()
    }
    const hostCli = new HostCliService()
    // The window alone is asked to open the project: a click on this computer's notification moves no browser tab.
    const scheduledRunFailed = (projectRun: ProjectRun, projectName: string): void => {
      const appId = isDevBuild() ? "com.kaysharp.apiweave.dev" : "com.kaysharp.apiweave"
      notifyScheduleFailed(projectName, appId, path.join(__dirname, "icon.png"), () => {
        const workspace = core?.workspaces.getById(projectRun.workspaceId)
        showMainWindow()
        if (workspace !== undefined) {
          windowClient.send(SCHEDULE_OPEN_CHANNEL, { workspaceSlug: workspace.slug, projectId: projectRun.projectId } satisfies ScheduleOpenEvent)
        }
      })
    }
    const core = createCore({
      database,
      userData,
      logsDir,
      version,
      isNewProfile,
      setLogRetentionDays,
      readStorageUsage,
      openSecretsKey,
      appHandlers,
      ipcRouter,
      calls,
      publishToClients,
      openExternal,
      focusClient,
      machine,
      allowFiles,
      certificatePaths: true,
      hostCli,
      scheduledRunFailed,
      // Unpacked from app.asar: a worker's entry is read outside Electron's asar shim.
      gitWorkerFile: path.join(__dirname, "git-worker.cjs").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`),
      agents: {
        approveRun: approveAgentRun,
        runRefused: agentRunRefused,
        withWindowEdits: (workspaceId, work) => editsSettler.run(workspaceId, work),
      },
    })
    if (core === null) {
      bootstrapLog.info("keyfile missing with stored secrets; user chose to quit")
      database.close()
      database = null
      app.exit(1)
      return
    }
    const {
      workspaces, collections, workflows, agents, workspaceGit, agentGuard, agentRunApprovals, scopeResolver,
      clock, runEvents, browsersDir, browserLaunch,
    } = core
    scheduler = core.scheduler
    storage = core.storageService
    browserRecording = core.recordingService
    pendingLayouts = core.pendingLayouts
    gitSync = core.gitSync
    schedules = core.schedules

    let verifiedFirefoxVersion = ""
    const verifyFirefox = async (): Promise<void> => {
      const firefoxPath = installedFirefox(browsersDir)
      if (firefoxPath === undefined) throw new Error("Playwright Firefox was not installed. Try again, or run the command below.")
      const launched = await launchBrowser({
        ...browserLaunch(),
        channel: "firefox",
        headless: true,
        firefoxPath,
        timeout: FIREFOX_CHECK_TIMEOUT_MS,
      })
      try {
        verifiedFirefoxVersion = launched.browser.version()
      } finally {
        await launched.browser.close().catch(() => undefined)
      }
    }
    const installer = new BrowserInstaller({
      hostEntryPath: path.join(__dirname, "browser-install-host.cjs"),
      browsersDir,
      network: () => core.networkConfig(),
      onStatus: (status) => publishToClients(BROWSER_INSTALL_STATUS_CHANNEL, status),
      verify: verifyFirefox,
    })
    browserInstaller = installer

    attachIpcRouter(ipcMain, ipcRouter)

    // MCP server control. Off until enabled, but the user's choice is persisted
    // (app_settings.mcp_enabled) so it auto-starts on the next launch. The host
    // exposes the SAME `ipcRouter` as a second (loopback-HTTP) transport, so its
    // tool surface is whatever handlers are registered on the router — no
    // separate tool stack. The per-install token is already persisted, so
    // re-enabling reuses it.
    // A development build leaves the ports the installed app's clients use alone.
    const mcpPort = isDevBuild() ? DEFAULT_MCP_PORT + 1 : DEFAULT_MCP_PORT
    const mcpTokenPath = path.join(app.getPath("userData"), MCP_TOKEN_FILE)
    const mcpCatalogPath = path.join(app.getPath("userData"), MCP_CATALOG_FILE)
    // The stdio launcher agents run, so they can start this app rather than
    // finding its server missing. Copied on every launch, MCP on or off: an
    // agent configured with it is what starts the app the next time.
    const mcpLauncherPath = installMcpLauncher(app.getPath("userData"))
    const mcpStatus = (): McpStatus => ({
      running: mcpHost?.isRunning() ?? false,
      config: mcpHost?.getConfig() ?? null,
      launcherPath: mcpLauncherPath,
      autoApproveAgentRuns: readAutoApproveAgentRuns(),
    })
    const readMcpEnabled = (): boolean => {
      if (database === null) return false
      return appSettings.getBoolean("mcp.enabled")
    }
    const writeMcpEnabled = (enabled: boolean): void => {
      if (database === null) return
      appSettings.setBoolean("mcp.enabled", enabled)
    }
    calls.handleFrom(GIT_EDITS_SETTLE_REPLY_CHANNEL, (client, requestId: unknown, saved: unknown) =>
      editsSettler.answer(client, requestId, saved),
    )
    // The renderer's theme lives in localStorage, which main cannot read, and
    // only the renderer knows when a dialog dims the page. It calls this on
    // either change, so the native controls repaint with the page rather than
    // at the next launch, and dim under a dialog's backdrop with everything
    // else. The renderer also sends its preference, which main remembers so
    // the next launch can ask the OS on a `system` preference.
    // Registered once here, not per window: `ipcMain.handle` throws on a second
    // registration, and a window hidden to the tray can be recreated after it
    // was closed. Not one of `calls`: a browser has no say in how the window looks.
    ipcMain.handle("window:applyChrome", (event, state: unknown): void => {
      if (!isTrustedSender(event) || !isWindowChromeRequest(state)) return
      // Only on a preference change: a dialog opening or closing calls this
      // too, and a row written per backdrop would be one write per dialog.
      if (state.preference !== savedWindowPreference) {
        savedWindowPreference = state.preference
        if (database !== null) {
          appSettings.set(WINDOW_THEME_SETTING, state.preference)
        }
      }
      if (mainWindow === null) return
      applyWindowChrome(mainWindow, state)
    })
    calls.handle("mcp:getStatus", () => mcpStatus())
    calls.handle(
      "mcp:enable",
      async () => {
        if (mcpHost === null) {
          mcpHost = new McpHost({
            router: ipcRouter,
            tokenFilePath: mcpTokenPath,
            catalogFilePath: mcpCatalogPath,
            preferredPort: mcpPort,
            version: app.getVersion(),
            broker: runEvents,
            guard: agentGuard,
          })
        }
        await mcpHost.start()
        writeMcpEnabled(true)
        return mcpStatus()
      },
    )
    calls.handle(
      "mcp:disable",
      async () => {
        await mcpHost?.stop()
        writeMcpEnabled(false)
        return mcpStatus()
      },
    )
    calls.handle(
      "mcp:regenerateToken",
      async () => {
        if (mcpHost === null) throw new Error("The MCP server is not running")
        await mcpHost.regenerateToken()
        return mcpStatus()
      },
    )
    // "Never ask again" answers, listed and revoked from the MCP settings
    // panel. Off the router like every other mcp:* channel: whether an agent
    // may send secrets without asking is the user's decision alone.
    calls.handle("mcp:listAgentApprovals", () => agentRunApprovals.list())
    calls.handle(
      "mcp:revokeAgentApproval",
      (approvalId: string) => agentRunApprovals.delete(approvalId),
    )
    // The "skip the question" switch beside that list. Persisted, and off the
    // router for the same reason: no MCP client can turn it on for you.
    calls.handle(
      "mcp:setAutoApproveAgentRuns",
      (enabled: boolean) => {
        writeAutoApproveAgentRuns(enabled)
        mcpLog.info(`agent run secret auto-approval ${enabled ? "enabled" : "disabled"} by the user`)
        return mcpStatus()
      },
    )
    // Connect your agents: writes the launcher into each MCP client's own user
    // config, only on the user's click. Off the router, like every mcp:* channel.
    registerAgentConnectionHandlers(calls, mcpLauncherPath)
    // Restore the user's persisted MCP choice on launch.
    if (readMcpEnabled()) {
      mcpHost = new McpHost({
        router: ipcRouter,
        tokenFilePath: mcpTokenPath,
        catalogFilePath: mcpCatalogPath,
        preferredPort: mcpPort,
        version: app.getVersion(),
        broker: runEvents,
        guard: agentGuard,
      })
      void mcpHost
        .start()
        .then(() => mcpLog.info("auto-started local MCP server from persisted setting"))
        .catch((error: unknown) => {
          mcpLog.error(`auto-start failed: ${error instanceof Error ? error.message : String(error)}`)
          mcpHost = null
        })
    }

    // The web interface. Off until enabled, and restored like the MCP server.
    const agentStreams = new AgentOutputStreams()
    const web = new WebInterface({
      router: ipcRouter,
      calls,
      onClientClosed: (client) => {
        agentStreams.closed(client)
        editsSettler.closed(client)
        void gitSignIns?.cancelFor(client)
      },
      settings: appSettings,
      memory: webMemory,
      serveFile: (pathname) => rendererFile(frontendDistDir(), pathname, WEB_CONTENT_SECURITY_POLICY, readAsElectron),
      openExternal: (url) => shell.openExternal(url),
      onChange: () => syncTray(startedHidden),
    })
    webInterface = web
    registerWebInterfaceHandlers(calls, web)
    web.restore().catch((error: unknown) => {
      bootstrapLog.error(`web interface did not start: ${error instanceof Error ? error.message : String(error)}`)
    })

    // Update checks. One manager instance owns both the auto-installing path
    // (Windows NSIS / Linux AppImage, via electron-updater) and the
    // notice-only fallback (macOS, deb/rpm/pacman) — see electron/updater.ts.
    // A silent check runs shortly after launch so "new version available"
    // surfaces without the user asking; the Settings > Updates panel also
    // lets them check on demand.
    // How much the updater may do unattended is the user's call, persisted in
    // app_settings alongside mcp.enabled. The default is "notify" rather than
    // "automatic": every update must carry a signature from the key compiled
    // into the app (update_signature.ts), but the user approving a specific
    // version is still the last check before new code runs.
    const readUpdatePolicy = (): UpdatePolicy | null => {
      if (database === null) return null
      const value = appSettings.get("updates.policy")
      return isUpdatePolicy(value) ? value : null
    }
    const writeUpdatePolicy = (policy: UpdatePolicy): void => {
      if (database === null) return
      appSettings.set("updates.policy", policy)
    }
    const updates = new UpdateManager({
      onChange: (status) => publishToClients(UPDATE_STATUS_CHANGED_CHANNEL, status),
      readPolicy: readUpdatePolicy,
      writePolicy: writeUpdatePolicy,
    })
    // Deliberately off the `core/ipc/handlers/` registry, matching the mcp:*
    // handlers above: the registry is also the MCP bridge's handler list
    // (AGENTS.md — "MCP bridge uses the same handlers"), and a local agent
    // being able to trigger a restart-and-install is not something to expose
    // there. A privileged call keeps it to the user's own interfaces.
    calls.handle("updates:getStatus", (): UpdateStatus => updates.getStatus())
    calls.handle("updates:check", (): Promise<UpdateStatus> => updates.check())
    calls.handle(
      "updates:download",
      (): Promise<UpdateStatus> => updates.download(),
    )
    calls.handle(
      "updates:setPolicy",
      (policy: UpdatePolicy): Promise<UpdateStatus> =>
        isUpdatePolicy(policy)
          ? updates.setPolicy(policy)
          : Promise.reject(new Error(`unknown update policy: ${String(policy)}`)),
    )
    calls.handle(
      "updates:restartAndInstall",
      // The installer is launched before electron-updater calls `app.quit()`,
      // so asking about unsaved work in `before-quit` would be too late: the
      // installer can kill the app under the prompt and Cancel stops nothing.
      // Ask first; on Cancel the update stays downloaded and can be retried.
      (): void => {
        const install = (): void => {
          installingUpdate = true
          updates.restartAndInstall()
        }
        if (mayQuit(install)) install()
      },
    )
    calls.handle(
      "updates:openReleasePage",
      (): void => updates.openReleasePage(),
    )
    calls.handle(
      "updates:openLogFile",
      (): void => revealLogFile(),
    )

    // Off the router like updates:*: registering a login item is not something
    // a local agent on the MCP bridge gets to do.
    closeToTray = appSettings.getBoolean("background.closeToTray")
    syncTray(startedHidden)
    const backgroundSettings = (): BackgroundSettings => ({ closeToTray, openAtLogin: getOpenAtLogin() })
    calls.handle("background:get", backgroundSettings)
    calls.handle(
      "background:set",
      (next: BackgroundSettings): BackgroundSettings => {
        if (typeof next?.closeToTray !== "boolean" || typeof next.openAtLogin !== "boolean") {
          throw new Error("invalid background settings")
        }
        if (next.openAtLogin !== getOpenAtLogin()) setOpenAtLogin(next.openAtLogin)
        closeToTray = next.closeToTray
        appSettings.setBoolean("background.closeToTray", closeToTray)
        syncTray(startedHidden)
        return backgroundSettings()
      },
    )

    calls.handleFrom(
      NETWORK_CHANNELS.chooseFile,
      async (client): Promise<string | null> => {
        const options: Electron.OpenDialogOptions = {
          properties: ["openFile"],
          filters: [
            { name: "Certificates and keys", extensions: ["pem", "crt", "cer", "key", "pfx", "p12"] },
            { name: "All files", extensions: ["*"] },
          ],
        }
        // Attached to the window only when the window asked: from a browser it may be hidden in the tray.
        const win = client.kind === "window" ? mainWindow : null
        const result = win !== null && !win.isDestroyed() ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
        return result.canceled ? null : (result.filePaths[0] ?? null)
      },
    )

    calls.handle(BROWSER_CHANNELS.installFirefox, () => installer.install())
    calls.handle(
      BROWSER_CHANNELS.cancelFirefoxInstall,
      () => {
        installer.cancel()
      },
    )
    calls.handle(BROWSER_CHANNELS.firefoxInstallStatus, () => installer.status())

    // The picker runs here, in main, so the path the renderer eventually sees
    // came from the OS rather than from the renderer.
    const pickDirectory = async ({ title, defaultPath }: { readonly title: string; readonly defaultPath?: string }): Promise<string | null> => {
      const { dialog } = await import("electron")
      const result = await dialog.showOpenDialog({
        title,
        properties: ["openDirectory", "createDirectory"],
        ...(defaultPath === undefined ? {} : { defaultPath }),
      })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }
    const codeLink = createCodeLink(app.getPath("userData"), {
      workspaces,
      bindingOf: (workspaceId) => workspaceGit.get(workspaceId),
      agentFolder: (workspaceId) => agents.anyLocalPath(workspaceId),
      pickDirectory,
      hostCli,
    })
    gitSignIns = registerGitHandlers(calls, core.gitSync, hostCli, {
      // Only ever a page gh or glab printed for the host being signed in to.
      openExternal: (url) => shell.openExternal(url),
      focus: focusClient,
    }, (workspaceId) => agentGuard.atWork(workspaceId), codeLink, publishDataRefresh)

    // Coding agents. Off the router for the same reason as mcp:* and updates:*
    // above, and more sharply: the router is the MCP bridge's handler list, so
    // registering "spawn a process with this working directory" there would put
    // it one whitelist entry from being callable by a local agent over loopback
    // HTTP. A fourth privileged preload world makes that structural instead of
    // remembered.
    //
    // The PTY host is forked lazily, on the first embedded launch, and its
    // events land here rather than in the manager: what a session row should
    // say about a dead process is policy, and the manager only knows processes.
    // Order matters — the broker dedupes terminal transitions first, then the
    // one subscriber persists and pushes, so the renderer never sees an event
    // whose row has not been written yet.
    const agentEvents = new AgentEventBroker({ now: () => clock.isoNow() })
    const agentPtyHost = new AgentProcessManager({
      hostEntryPath: path.join(__dirname, "pty-host.cjs"),
      onEvent: (event) => agentEvents.publish(event),
    })
    agentProcesses = agentPtyHost
    const agentService = new AgentService(agents, workflows, collections, scopeResolver, {
      pickDirectory,
      codeFolder: (workspaceId) => workspaces.getCodeFolder(workspaceId),
      getMcpConfig: () => mcpHost?.getConfig() ?? null,
      codexEntry,
      getMcpLauncher: async (cwd) => {
        if (mcpLauncherPath === null) return { missing: "launcher" }
        const node = await findLaunchNode(cwd)
        if (node.path !== null) return { command: node.path, args: [mcpLauncherPath] }
        mcpLog.warn(node.problem ?? "No usable Node.js.")
        return { missing: "node" }
      },
      openBranches: (workspaceId) => {
        const binding = workspaceGit.get(workspaceId)
        return binding === undefined ? null : { open: binding.branch, main: binding.baseBranch }
      },
      bindAgentBranch: (sessionId, workspaceId, branch) => agentGuard.bind(sessionId, workspaceId, branch),
      agentFilesDir: path.join(app.getPath("userData"), "agent-files"),
      pty: agentPtyHost,
    })
    agentEvents.subscribe((event) => {
      agentService.recordProcessEvent(event)
      publishToClients(AGENT_SESSION_CHANGED_CHANNEL, event)
    })
    // Anything still marked live is a leftover from a crash — the process it
    // named did not outlive the app that owned it.
    const orphaned = agents.markOrphanedSessionsFailed()
    reportCount(agentsLog, orphaned, (n) => `marked ${n} orphaned agent session(s) failed`)
    // The same crash leaves scratch files behind, and those can hold secrets.
    // The launch path sweeps too, but only on the next launch — a user who never
    // starts another agent would keep them on disk indefinitely.
    const swept = agentService.sweepScratchFiles()
    reportCount(agentsLog, swept, (n) => `reclaimed ${n} stale agent scratch file(s)`)
    // Adding a channel is a row in this table, not a registration statement.
    const agentHandlers: ReadonlyArray<readonly [channel: string, handler: (...args: never[]) => unknown]> = [
      [AGENT_CHANNELS.listRoster, (workspaceId: string) => agentService.listRoster(workspaceId)],
      [AGENT_CHANNELS.refreshAvailability, (workspaceId: string) => agentService.refreshAvailability(workspaceId)],
      [AGENT_CHANNELS.saveCustomAgent, (workspaceId: string, definition: AgentDefinition) => agentService.saveCustomAgent(workspaceId, definition)],
      [AGENT_CHANNELS.deleteCustomAgent, (workspaceId: string, agentKey: string) => agentService.deleteCustomAgent(workspaceId, agentKey)],
      [AGENT_CHANNELS.getDefaultAgentKey, (workspaceId: string) => agentService.getDefaultAgentKey(workspaceId)],
      [AGENT_CHANNELS.setDefaultAgentKey, (workspaceId: string, agentKey: string) => agentService.setDefaultAgentKey(workspaceId, agentKey)],
      [AGENT_CHANNELS.resolveLocalPath, (workspaceId: string, scope: AgentScope) => agentService.resolveLocalPath(workspaceId, scope)],
      [AGENT_CHANNELS.chooseLocalPath, (workspaceId: string, scope: AgentScope) => agentService.chooseLocalPath(workspaceId, scope)],
      [AGENT_CHANNELS.clearLocalPath, (workspaceId: string, scope: AgentScope) => agentService.clearLocalPath(workspaceId, scope)],
      [AGENT_CHANNELS.listSessions, (workspaceId: string) => agentService.listSessions(workspaceId)],
      [AGENT_CHANNELS.launchExternal, (request: AgentLaunchRequest) => agentService.launchExternal(request)],
      [AGENT_CHANNELS.launchEmbedded, (request: AgentEmbeddedLaunchRequest) => agentService.launchEmbedded(request)],
      [AGENT_CHANNELS.resumeSession, (sessionId: string, cols: number, rows: number) => agentService.resumeSession(sessionId, cols, rows)],
      [AGENT_CHANNELS.write, (sessionId: string, data: string) => agentService.writeToSession(sessionId, data)],
      [AGENT_CHANNELS.resize, (sessionId: string, cols: number, rows: number) => agentService.resizeSession(sessionId, cols, rows)],
      [AGENT_CHANNELS.setPaused, (sessionId: string, paused: boolean) => agentService.setSessionPaused(sessionId, paused)],
      [AGENT_CHANNELS.killSession, (sessionId: string) => agentService.killSession(sessionId)],
      [AGENT_CHANNELS.deleteSession, (sessionId: string) => agentService.deleteSession(sessionId)],
    ]
    agentHandlers.forEach(([channel, handler]) => calls.handle(channel, handler))
    calls.handleFrom(AGENT_STREAM_CHANNELS.attach, async (client, sessionId: string, streamId: string): Promise<boolean> => {
      const { attachable } = await agentService.authorizeSessionRead(sessionId)
      // The tab may have closed meanwhile, and nothing would ever close its port.
      const port = attachable && client.isOpen() ? agentPtyHost.attach(sessionId) : null
      if (port === null) return false
      agentStreams.attach(client, streamId, port)
      return true
    })
    calls.handleFrom(AGENT_STREAM_CHANNELS.detach, (client, streamId: string) => agentStreams.detach(client, streamId))
    // The one agents handler written out rather than wrapped: it has to reply
    // with a `MessagePort`, which cannot be returned through `invoke` at all —
    // only sent in a transfer list. So it needs the event, which `calls` hides
    // from handlers that do not. A browser tab uses `AGENT_STREAM_CHANNELS`.
    ipcMain.handle(AGENT_CHANNELS.attach, async (event, sessionId: string): Promise<boolean> => {
      if (!isTrustedSender(event)) {
        return Promise.reject(new Error("untrusted sender"))
      }
      const { attachable } = await agentService.authorizeSessionRead(sessionId)
      if (!attachable) {
        return false
      }
      const port = agentPtyHost.attach(sessionId)
      if (port === null) {
        return false
      }
      // Straight to the frame that asked, not to the window: another frame is
      // another document, and this port is one document's terminal.
      const frame = event.senderFrame
      if (frame === null || frame === undefined) {
        // The caller navigated away while we were authorizing. Nothing to
        // deliver to, and an unclosed port would keep the host writing into it.
        port.close()
        return false
      }
      try {
        frame.postMessage(AGENT_OUTPUT_PORT_CHANNEL, { sessionId }, [port])
      } catch {
        // `senderFrame` is non-null for a frame object that has already been
        // detached — the document navigated or its window closed while we were
        // awaiting authorization — and posting into one throws. The null check
        // above does not cover it, and an unclosed port would leave the host
        // writing chunks into a channel whose other end nobody holds.
        port.close()
        return false
      }
      return true
    })
    // Owns its own timers: one check just after launch, then one every few
    // hours so a window left open for days still notices a release.
    //
    // Deliberately never paired with updates.dispose() here. The manager lives
    // as long as the process, and calling it on a quit event would remove the
    // "error" listener while electron-updater's install-on-quit hook is still
    // able to emit — an EventEmitter with no error listener throws. Teardown
    // exists for callers that build more than one manager; see its docblock.
    updates.start()

    // The policy, and why each source is in it, lives in web_security.ts.
    protocol.handle("app", (request) =>
      rendererFile(frontendDistDir(), new URL(request.url).pathname, CONTENT_SECURITY_POLICY, readAsElectron),
    )

    const windowLoaded = createWindow(!startedHidden || showAfterStartup)
    startup.progress?.destroy()
    // Only now, so reading the database and starting git do not compete with
    // the first paint. A hidden start loads too, and a failed load still syncs.
    void windowLoaded
      .catch(() => false)
      .then(() => core.gitSync.start())
      .catch((error: unknown) => bootstrapLog.warn("version history sync could not start", error))
    // A hidden start, and one whose window failed to load, run schedules too. After a quit this does nothing.
    void windowLoaded.catch(() => false).then(() => core.schedules.start())
    const hasUserDataDir =
      app.commandLine.hasSwitch("user-data-dir") ||
      process.argv.some((arg) => arg === "--user-data-dir" || arg.startsWith("--user-data-dir="))
    startSmokeTest(
      windowLoaded,
      agentPtyHost,
      hasUserDataDir
        ? async () => {
            // Without the keychain the key is stored as it is, and reading it back would show nothing.
            if (process.platform === "darwin" && osKeyProtector().protector === null) throw new Error("the keychain holds no key for this app")
            return storeOrReadSecret(workspaces, core.secrets)
          }
        : undefined,
      hasUserDataDir
        ? async () => {
            verifiedFirefoxVersion = ""
            installer.install()
            const status = await installer.settled()
            if (status.state === "failed") throw new Error(status.message)
            if (status.state !== "idle") throw new Error("Playwright Firefox installation did not finish")
            return verifiedFirefoxVersion
          }
        : undefined,
    )

    // macOS dock click: also brings back a window hidden to the tray.
    app.on("activate", showMainWindow)
  }).catch((error: unknown) => {
    // Without this a throw above leaves a windowless process holding the
    // single-instance lock, so every relaunch is silently rejected.
    bootstrapLog.error("startup failed", error)
    // The saved log limit may never have been read; the longest choice deletes nothing it would keep.
    setLogRetentionDays(Math.max(...STORAGE_LIMIT_CHOICES.logMaxAgeDays))
    // A modal nobody can dismiss would hang CI instead of failing it.
    if (!isSmokeTest) {
      dialog.showErrorBox(
        "APIWeave could not start",
        startupFailureMessage(error, { logFile: logFilePath(), userData: app.getPath("userData") }),
      )
    }
    database?.close()
    database = null
    // exit, not quit: no run or agent session can exist yet for before-quit to drain.
    app.exit(1)
  })
}

app.on("window-all-closed", () => {
  app.quit()
})

/**
 * Agent processes are the user's own CLIs, running under a PTY this app owns.
 * Quitting without killing them leaves processes attached to a terminal that
 * no longer exists — so disposal is waited on when there are live sessions,
 * and started without waiting when there are none.
 */
function shutdownAgentProcesses(): Promise<unknown>[] {
  if (agentProcesses === null) return []
  const hasLiveSessions = agentProcesses.liveSessionIds().length > 0
  const disposal = agentProcesses.dispose()
  agentProcesses = null
  if (!hasLiveSessions) {
    void disposal
    return []
  }
  return [disposal]
}

/** An active run gets the scheduler's bounded shutdown window. */
function shutdownActiveScheduler(): Promise<unknown>[] {
  if (scheduler === null || scheduler.getActiveCount() <= 0) return []
  return [scheduler.shutdown(2000)]
}

const permitQuit = createQuitCoordinator({
  shutdown: () => {
    // First: nothing starts while the app quits.
    schedules?.dispose()
    schedules = null
    void mcpHost?.stop()
    mcpHost = null
    void webInterface?.stop()
    webInterface = null

    // Two things can now need time before the database may close, so they are
    // collected rather than handled with two copies of the deferred-quit dance.
    const shutdowns = [...shutdownAgentProcesses(), ...shutdownActiveScheduler()]

    // A sign-in's gh or glab is killed, and the quit waits until it has gone.
    if (gitSignIns !== null) {
      shutdowns.push(gitSignIns.cancel())
      gitSignIns = null
    }

    if (browserRecording !== null) {
      shutdowns.push(browserRecording.shutdown())
      browserRecording = null
    }

    if (browserInstaller !== null) {
      shutdowns.push(browserInstaller.shutdown())
      browserInstaller = null
    }

    // A commit in flight still writes its outcome to the database.
    if (gitSync !== null) {
      shutdowns.push(gitSync.dispose())
      gitSync = null
    }

    return shutdowns
  },
  close: closeDatabaseOnQuit,
  quit: () => app.quit(),
})

app.on("before-quit", (event) => {
  if (preparingDatabase) {
    event.preventDefault()
    return
  }
  // Nothing below may start — the database closes at the end of it — until
  // the renderer has saved, or the user has chosen to discard or cancel.
  if (!mayQuit()) {
    event.preventDefault()
    return
  }
  isQuitting = true
  // A repeated before-quit while shutdown is still running must wait as well,
  // or Electron would exit before services settle and the database closes.
  if (!permitQuit()) event.preventDefault()
})

function closeDatabaseOnQuit(): void {
  if (database === null) return
  // The MCP host has stopped, so no agent write can follow this.
  pendingLayouts?.flush()
  pendingLayouts = null
  // A purge still going stops at its next batch.
  storage?.dispose()
  // An installer waiting on this process should not wait for the vacuum too.
  cleanUpDatabase(database.database, (message) => bootstrapLog.warn(message), { vacuum: !installingUpdate })
  database.close()
  database = null
}
