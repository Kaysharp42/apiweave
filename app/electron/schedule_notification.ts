import { app, Notification } from "electron"

/** Held until it is gone: a collected notification loses its click. */
const shown = new Set<Notification>()

/** The system's notification that a scheduled run failed; a click calls `open`. */
export function notifyScheduleFailed(projectName: string, appId: string, icon: string, open: () => void): void {
  if (!Notification.isSupported()) return
  // Windows shows none for an app that has not named itself. The installer's shortcut carries the same id.
  if (process.platform === "win32") app.setAppUserModelId(appId)
  const notification = new Notification({ title: `${projectName} failed on schedule`, icon })
  shown.add(notification)
  notification.on("click", () => {
    shown.delete(notification)
    open()
  })
  notification.on("close", () => shown.delete(notification))
  notification.show()
}
