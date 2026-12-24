/**
 * Running without a window: the tray icon, and starting at login.
 *
 * Login items are the OS's own record, read back from it rather than mirrored
 * in app_settings, so a user who removes one in Task Manager or System
 * Settings is never contradicted. Electron manages them on Windows and macOS;
 * Linux has no such API, so there it is an XDG autostart entry, which GNOME,
 * KDE, XFCE, Cinnamon and systemd's xdg-autostart-generator (Hyprland or Sway
 * under uwsm) all honour. A bare compositor reads neither: its own config needs
 * `exec-once = apiweave --hidden`, or the equivalent.
 */
import { app, Menu, nativeImage, Tray } from "electron"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { HIDDEN_ARG } from "../core/mcp/launcher/contract"
import { isDevBuild, refuseInDevBuild } from "./dev_profile"

/** The argument a login launch — or the MCP launcher — carries, so the window stays in the tray. */
export { HIDDEN_ARG }

function autostartFile(): string {
  const config = process.env["XDG_CONFIG_HOME"] || path.join(os.homedir(), ".config")
  return path.join(config, "autostart", "apiweave.desktop")
}

/** Quoted per the Desktop Entry spec, where `"`, `` ` ``, `$` and `\` need escaping. */
export function autostartEntry(executable: string): string {
  const quoted = `"${executable.replace(/["`$\\]/g, "\\$&")}"`
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Name=APIWeave",
    `Exec=${quoted} ${HIDDEN_ARG}`,
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n")
}

export function getOpenAtLogin(): boolean {
  if (isDevBuild()) return false
  if (process.platform === "linux") return existsSync(autostartFile())
  return app.getLoginItemSettings({ args: [HIDDEN_ARG] }).openAtLogin
}

export function setOpenAtLogin(enabled: boolean): void {
  refuseInDevBuild("open at login")
  if (process.platform !== "linux") {
    app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_ARG] })
    return
  }
  const file = autostartFile()
  if (!enabled) {
    rmSync(file, { force: true })
    return
  }
  mkdirSync(path.dirname(file), { recursive: true })
  // An AppImage's execPath is inside its temporary mount; APPIMAGE is the file the user has.
  writeFileSync(file, autostartEntry(process.env["APPIMAGE"] || process.execPath))
}

/** macOS passes no arguments to a login item, so it reports the launch instead. */
export function launchedHidden(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true
  return process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin === true
}

interface TrayActions {
  readonly open: () => void
  /** Offered while the web interface is on. */
  readonly openInBrowser?: (() => void) | undefined
  readonly quit: () => void
}

/** Linux AppIndicator trays deliver no clicks, only this menu, so Open must be in it. */
export function setTrayMenu(tray: Tray, actions: TrayActions): void {
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open APIWeave", click: actions.open },
      ...(actions.openInBrowser === undefined ? [] : [{ label: "Open in browser", click: actions.openInBrowser }]),
      { type: "separator" },
      { label: "Quit APIWeave", click: actions.quit },
    ]),
  )
}

/**
 * Some Linux desktops (stock GNOME) show no tray at all. The icon is then
 * simply invisible, and launching APIWeave again brings the window back
 * through `second-instance` — so hiding never strands the user.
 */
export function createTray(iconPath: string, actions: TrayActions): Tray {
  // `iconPath` is the 16px optical small mark; its `@2x` sibling (32px) is the
  // retina representation, which nativeImage picks up from the file name alone.
  const image = nativeImage.createFromPath(iconPath)
  const tray = new Tray(image)
  tray.setToolTip("APIWeave")
  setTrayMenu(tray, actions)
  tray.on("click", actions.open)
  return tray
}
