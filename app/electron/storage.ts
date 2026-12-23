import type { IpcMain, IpcMainInvokeEvent } from "electron"
import { STORAGE_CHANNELS } from "../core/ipc/channels"
import type { StorageService } from "../core/services"

type Guard = <Args extends unknown[], R>(
  handler: (...args: Args) => R,
) => (event: IpcMainInvokeEvent, ...args: Args) => R | Promise<never>

/**
 * Settings > Storage. Off the router like network:*: how long history is kept
 * and purging it are the user's call, never an agent's.
 */
export function registerStorageHandlers(ipcMain: IpcMain, requireTrustedSender: Guard, storage: StorageService): void {
  ipcMain.handle(STORAGE_CHANNELS.getSettings, requireTrustedSender(() => storage.getSettings()))
  ipcMain.handle(STORAGE_CHANNELS.saveSettings, requireTrustedSender((settings: unknown) => storage.saveSettings(settings)))
  ipcMain.handle(STORAGE_CHANNELS.usage, requireTrustedSender(() => storage.usage()))
  ipcMain.handle(STORAGE_CHANNELS.preview, requireTrustedSender((settings: unknown) => storage.preview(settings)))
  ipcMain.handle(STORAGE_CHANNELS.purge, requireTrustedSender((kind: unknown) => storage.purge(kind)))
  ipcMain.handle(STORAGE_CHANNELS.compact, requireTrustedSender(() => storage.compact()))
}
