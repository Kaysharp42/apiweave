/**
 * Settings > Browser's Playwright Firefox download state. After a successful
 * install the status returns to `idle`, and the panel checks browsers again.
 */
export type FirefoxInstallStatus =
  | { readonly state: "idle" }
  | { readonly state: "installing"; readonly percent: number }
  | { readonly state: "failed"; readonly message: string; readonly missingLibraries?: boolean }
