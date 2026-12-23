import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import type { JsonValue } from "@shared/types/JsonValue"

export interface Write {
  readonly path: string
  readonly row: string | null
  readonly body: JsonValue
}

export interface FixtureServer {
  readonly base: string
  writes(): readonly Write[]
  ignored(): number
  reset(): void
  setOrder(ids: readonly string[]): void
  ignore(on: boolean): void
  serve(path: string, html: (order: readonly string[]) => string): void
  servePost(path: string, html: (body: URLSearchParams) => string): void
  close(): Promise<void>
}

const SELECTIVE_POST_PATHS: ReadonlySet<string> = new Set(["/zone", "/close", "/selected", "/save"])

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk)
    })
    request.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"))
    })
    request.on("error", reject)
  })
}

function parseBody(raw: string): JsonValue {
  const trimmed = raw.trim()
  if (trimmed === "") return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return parsed as JsonValue
  } catch {
    return trimmed
  }
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const recordedWrites: Write[] = []
  let ignoredCount = 0
  const pages = new Map<string, (order: readonly string[]) => string>()
  const postPages = new Map<string, (body: URLSearchParams) => string>()
  let order: readonly string[] = []
  let ignoring = false

  // fallow-ignore-next-line complexity -- small test-server route handler; CRAP is a coverage estimate.
  const handlePost = async (request: IncomingMessage, response: ServerResponse, path: string): Promise<void> => {
    const raw = await readBody(request)
    const rowMatch = /^\/rows\/([^/]+)$/.exec(path)
    const mapMatch = /^\/map\/([^/]+)$/.exec(path)
    const renderPost = postPages.get(path)
    if (rowMatch === null && mapMatch === null && !SELECTIVE_POST_PATHS.has(path) && renderPost === undefined) {
      response.writeHead(404).end()
      return
    }
    if (rowMatch !== null || mapMatch !== null || SELECTIVE_POST_PATHS.has(path)) {
      const row = rowMatch === null ? null : decodeURIComponent(rowMatch[1] ?? "")
      if (ignoring) ignoredCount += 1
      else recordedWrites.push({ path, row, body: parseBody(raw) })
    }
    if (renderPost === undefined) response.writeHead(204).end()
    else response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(renderPost(new URLSearchParams(raw)))
  }

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    if (request.method === "POST") {
      await handlePost(request, response, url.pathname)
      return
    }
    if (request.method !== "GET") {
      response.writeHead(405).end()
      return
    }
    const render = pages.get(url.pathname)
    if (render === undefined) response.writeHead(404).end()
    else response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(render(order))
  }

  const server = createServer((request, response) => {
    void handle(request, response).catch(() => {
      if (response.headersSent) response.end()
      else response.writeHead(500).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as AddressInfo).port

  return {
    base: `http://127.0.0.1:${port}`,
    writes: () => [...recordedWrites],
    ignored: () => ignoredCount,
    reset: () => {
      recordedWrites.length = 0
      ignoredCount = 0
      order = []
      ignoring = false
    },
    setOrder: (ids) => {
      order = [...ids]
    },
    ignore: (on) => {
      ignoring = on
    },
    serve: (path, html) => {
      pages.set(path, html)
    },
    servePost: (path, html) => {
      postPages.set(path, html)
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
