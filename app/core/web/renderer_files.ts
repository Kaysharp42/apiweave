import { net } from "electron"
import { existsSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

/**
 * One file of the renderer bundle, for the `app://` handler and the web
 * interface alike. A path without an extension is the page itself, which
 * carries the caller's Content-Security-Policy.
 */
export async function rendererFile(
  distDir: string,
  encodedPathname: string,
  contentSecurityPolicy: string,
): Promise<Response> {
  let pathname: string
  try {
    pathname = decodeURIComponent(encodedPathname)
  } catch {
    // Malformed percent-encoding — reject rather than serve anything.
    return new Response(null, { status: 400 })
  }

  if (!path.extname(pathname)) pathname = "/index.html"

  // Confine the served file to the renderer bundle. Encoded separators or
  // dot segments could otherwise escape distDir and read arbitrary files
  // accessible to the Electron process.
  const baseDir = path.resolve(distDir)
  const filePath = path.resolve(baseDir, `.${pathname}`)
  if (!filePath.startsWith(baseDir + path.sep) || !existsSync(filePath)) {
    return new Response(null, { status: 404 })
  }

  const response = await net.fetch(pathToFileURL(filePath).toString())
  // Local files behind a privileged scheme get heuristically cached by
  // Electron, pinning index.html to stale asset hashes after a rebuild
  // ("restarted dev, UI didn't change"). Reading from disk is cheap, so
  // never cache.
  const headers = new Headers(response.headers)
  headers.set("Cache-Control", "no-store")
  if (pathname === "/index.html") {
    headers.set("Content-Security-Policy", contentSecurityPolicy)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}