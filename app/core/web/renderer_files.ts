import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"

/** What the built interface consists of. A browser runs a script only when it is served as one. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".woff2": "font/woff2",
}

/** A file as a plain Node.js host serves it. */
export async function diskFile(filePath: string): Promise<Response> {
  const type = CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream"
  return new Response(await readFile(filePath), { headers: { "Content-Type": type } })
}

/**
 * One file of the renderer bundle, for the `app://` handler and the web
 * interface alike. A path without an extension is the page itself, which
 * carries the caller's Content-Security-Policy.
 */
export async function rendererFile(
  distDir: string,
  encodedPathname: string,
  contentSecurityPolicy: string,
  read: (filePath: string) => Promise<Response>,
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
  // accessible to this process.
  const baseDir = path.resolve(distDir)
  const filePath = path.resolve(baseDir, `.${pathname}`)
  if (!filePath.startsWith(baseDir + path.sep) || !existsSync(filePath)) {
    return new Response(null, { status: 404 })
  }

  const response = await read(filePath)
  // Local files behind a privileged scheme get heuristically cached by
  // Electron, pinning index.html to stale asset hashes after a rebuild
  // ("restarted dev, UI didn't change"). Reading from disk is cheap, so
  // never cache.
  const headers = new Headers(response.headers)
  headers.set("Cache-Control", "no-store")
  // By the file, not by how its path was written; a filesystem may not tell capitals apart.
  if (path.relative(baseDir, filePath).toLowerCase() === "index.html") {
    headers.set("Content-Security-Policy", contentSecurityPolicy)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}