import { z } from "zod"
import type { AppInfo } from "@shared/types/AppInfo"
import { AppInfoSchema } from "@shared/zod-schemas"
import { PAGE_MEMORY_KEY, PAGE_MEMORY_MAX_VALUE } from "@shared/constants/pageMemory"
import type { IpcRouter } from "../router"
import { NoInput } from "./common"

/**
 * What About needs from the process it is running in. Injected rather than
 * imported so the handler module stays Electron-free like every other domain.
 */
export interface AppHandlerDeps {
  readonly info: AppInfo
  /** Open the data folder in the OS file manager. */
  readonly revealDataFolder: () => void
  /** For a host that keeps what the page remembers. Without it the browser does, and there is no such call. */
  readonly remember?: (key: string, value: string | null) => void
}

/**
 * Facts about the running app, plus the one file-manager action About offers
 * and, for a host that asks for it, the page's memory.
 */
export function registerAppHandlers(router: IpcRouter, deps: AppHandlerDeps): void {
  router.register("app", "info", {
    input: NoInput,
    output: AppInfoSchema,
    handle: () => deps.info,
  })

  router.register("app", "revealDataFolder", {
    input: NoInput,
    output: z.null(),
    handle: () => {
      deps.revealDataFolder()
      return null
    },
  })

  const { remember } = deps
  if (remember === undefined) return
  router.register("app", "remember", {
    input: z.object({ key: z.string().regex(PAGE_MEMORY_KEY), value: z.string().max(PAGE_MEMORY_MAX_VALUE).nullable() }).strict(),
    output: z.null(),
    handle: ({ key, value }) => {
      remember(key, value)
      return null
    },
  })
}
