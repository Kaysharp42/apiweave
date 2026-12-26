import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { parseArgs } from "node:util"
import { Agent, type Dispatcher } from "undici"
import { z } from "zod"
import { logText } from "../runner/log_text"
import { NetworkDispatchers, loadCaCertificates } from "../runner/network"
import { createSecretMasker } from "../runner/secret_masker"
import { isSameJob } from "./ci_context"
import type { CliIo } from "./cli"
import { readProxy } from "./proxy"
import { digestFile, readManifest, readPart, stampOf, type UploadManifest } from "./upload_file"
import { UPLOAD_TIMING, UploadEnd, createUploadServer, problemOf, refusal, type Answer, type UploadServer, type UploadTiming } from "./upload_server"

/**
 * `apiweave upload <bundle>...`: sends run bundles to a server that receives
 * them. Create, put the parts the server does not have, complete, then wait a
 * short while for the import, so that a refused bundle shows in the CI log.
 *
 * Exit codes: 0 sent, or not taken only because the server is read-only; 2
 * refused, or wrong use; 4 not sent. With several bundles 2 wins over 4, and 4
 * over 0.
 */

const UPLOAD_USAGE = logText`Usage: apiweave upload <bundle>... [options]

Sends run bundles (apiweave run --bundle) to a server that receives them. The
token is read from APIWEAVE_TOKEN. Sending a bundle again is safe, and goes on
where a broken upload stopped.

Exit codes: 0 sent, or not taken only because the server is read-only;
2 refused, or a set-up error; 4 not sent (no answer, or stopped).

Options:
      --server <url>     Server address, https (default: APIWEAVE_SERVER_URL)
      --ca-cert <file>   Also trust this CA certificate, PEM (repeatable)
      --untrusted        Mark the results as untrusted
  -h, --help             Show this help
`

const PARTS_AT_ONCE = 4
const MAX_PARTS = 10_000
const MAX_LINE = 1000
const LINE_BREAKS = /[\n\r\v\f\u0085\u2028\u2029]+/g

/** What every answer about an upload holds. An answer that does not is not one, whatever its status. */
const UploadSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  state: z.enum(["receiving", "importing", "imported", "rejected", "expired"]),
  partSize: z.number().int().positive(),
  partCount: z.number().int().positive().max(MAX_PARTS),
  partsReceived: z.array(z.number().int()),
  pipelineRun: z.object({ url: z.string().max(2000).optional() }).nullish(),
  rejection: z.object({ code: z.string(), detail: z.string().optional() }).nullish(),
  // A fact the line may add, not a part of the answer: a value that is not a whole number is left out, not refused.
  planLeftOut: z.number().int().nonnegative().optional().catch(undefined),
})

type Upload = z.infer<typeof UploadSchema>
interface UploadSetup {
  readonly files: readonly string[]
  readonly server: URL
  readonly token: string
  readonly caCerts: readonly string[]
  readonly untrusted: boolean
}

/** One bundle on its way. */
interface Sending {
  readonly server: UploadServer
  readonly file: string
  readonly manifest: UploadManifest
  readonly stamp: Awaited<ReturnType<typeof stampOf>>
  readonly sha256: string
  readonly signal: AbortSignal
}

export async function runUpload(argv: readonly string[], io: CliIo, timing: UploadTiming = UPLOAD_TIMING): Promise<number> {
  let mask = <T>(value: T): T => value
  // One line for each message, however many the server's text holds. Masked first: `logText` changes characters.
  const say = (stream: CliIo["stdout"], message: string): void => {
    stream.write(logText`apiweave: ${mask(message).replace(LINE_BREAKS, " ").slice(0, MAX_LINE)}\n`)
  }
  let setup: UploadSetup | "help"
  let dispatcher: Dispatcher
  try {
    const token = io.env["APIWEAVE_TOKEN"]?.trim() ?? ""
    if (token !== "") mask = createSecretMasker([token])
    io.onMask?.(mask)
    setup = readSetup(argv, token, io)
    if (setup === "help") {
      io.stdout.write(UPLOAD_USAGE)
      return 0
    }
    dispatcher = dispatcherOf(setup, io)
  } catch (error) {
    say(io.stderr, `upload: ${errorMessage(error)}`)
    return 2
  }

  const limit = AbortSignal.timeout(timing.totalMs)
  const signal = io.stop === undefined ? limit : AbortSignal.any([io.stop, limit])
  let current = ""
  let noticed = ""
  const base = `${setup.server.origin}${setup.server.pathname.replace(/\/+$/, "")}/api/v1`
  const server = createUploadServer({ base, token: setup.token, dispatcher, timing }, (message) => {
    if (noticed === current) return
    noticed = current
    say(io.stderr, `${current}: ${message}`)
  })
  let worst = 0
  try {
    for (const file of setup.files) {
      current = file
      try {
        for (const line of await send(server, path.resolve(io.cwd, file), setup.untrusted, io.env, signal)) say(io.stdout, `${file}: ${line}`)
      } catch (error) {
        const end = endOf(error, signal, io.stop, timing)
        say(io.stderr, `${file}: ${end.message}`)
        worst = end.exit === 2 || worst === 2 ? 2 : Math.max(worst, end.exit)
      }
    }
  } finally {
    // Not close(), which waits for connections that are still being opened: nothing is left to wait for.
    await dispatcher.destroy()
  }
  return worst
}

function readSetup(argv: readonly string[], token: string, io: CliIo): UploadSetup | "help" {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      server: { type: "string" },
      "ca-cert": { type: "string", multiple: true },
      untrusted: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
  if (values.help === true) return "help"
  if (positionals.length === 0) throw new Error("missing <bundle> to send (apiweave upload --help)")
  // The value is never quoted: it is a token, or nearly one.
  if (token === "") throw new Error("no token. Set APIWEAVE_TOKEN (a pull request from a fork gets none)")
  if (!/^[\x21-\x7e]+$/.test(token)) throw new Error("APIWEAVE_TOKEN holds a space, a line break or another character a token cannot have")
  // Node would accept any certificate, which is what --insecure does.
  if (io.env["NODE_TLS_REJECT_UNAUTHORIZED"] === "0") throw new Error("NODE_TLS_REJECT_UNAUTHORIZED=0 turns certificate checks off. Unset it for upload")
  return {
    files: positionals,
    server: serverAddress(values.server ?? io.env["APIWEAVE_SERVER_URL"]),
    token,
    caCerts: (values["ca-cert"] ?? []).map((file) => path.resolve(io.cwd, file)),
    untrusted: values.untrusted === true,
  }
}

/** The address is not quoted in an error: it may hold a password. */
function serverAddress(value: string | undefined): URL {
  if (value === undefined || value.trim() === "") throw new Error("no server. Pass --server <url> or set APIWEAVE_SERVER_URL")
  const url = URL.canParse(value.trim()) ? new URL(value.trim()) : undefined
  if (url === undefined || !isSafeAddress(url) || url.search !== "" || url.hash !== "") {
    throw new Error("the server address must be https://host, without a user, query or fragment. http:// is accepted for localhost only")
  }
  return url
}

/** https, or http that stays on this machine; never with a login in it. */
function isSafeAddress(url: URL): boolean {
  if (url.username !== "" || url.password !== "") return false
  return url.protocol === "https:" || (url.protocol === "http:" && isThisMachine(url.hostname))
}

const isThisMachine = (host: string): boolean => host === "localhost" || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host)

/**
 * Our own connections, never undici's global ones: with NODE_USE_ENV_PROXY
 * those send a plain http request, token and all, to the proxy.
 */
function dispatcherOf({ server, caCerts }: UploadSetup, io: CliIo): Dispatcher {
  const proxy = server.protocol === "http:" ? {} : readProxy(undefined, io.env)
  return new NetworkDispatchers({ ...proxy, ca: loadCaCertificates(caCerts) }).dispatcherFor(server.href, true) ?? new Agent()
}

function endOf(error: unknown, signal: AbortSignal, stop: AbortSignal | undefined, timing: UploadTiming): UploadEnd {
  if (error instanceof UploadEnd) return error
  if (signal.aborted) {
    return new UploadEnd(4, stop?.aborted === true ? "not sent: stopped. Sending it again goes on where this stopped" : `not sent: the upload took longer than ${Math.round(timing.totalMs / 60_000)} minutes`)
  }
  return new UploadEnd(2, errorMessage(error))
}

/** Sends one bundle, and says how it went: one line for the outcome, and one more when the server left workflows out. Throws an {@link UploadEnd} for one that is not on the server. */
async function send(server: UploadServer, file: string, untrusted: boolean, env: CliIo["env"], signal: AbortSignal): Promise<string[]> {
  const sending = await openBundle(server, file, signal)
  const create = (): Promise<Upload> => createUpload(sending, untrusted, env)
  let upload = await create()
  const wasThere = upload.state === "imported"
  for (let round = 0; upload.state === "receiving"; round += 1) {
    if (round === 3) throw new UploadEnd(4, "not sent: the server keeps asking for parts that were sent")
    // Where the server no longer has the upload as it was, ask again what there is.
    upload = ((await sendParts(sending, upload)) ? await complete(sending, upload) : undefined) ?? (await create())
  }
  const finished = await waitForImport(sending, upload)
  return [outcome(finished, wasThere), ...leftOutLine(finished)]
}

async function openBundle(server: UploadServer, file: string, signal: AbortSignal): Promise<Sending> {
  try {
    const stamp = await stampOf(file)
    const manifest = await readManifest(file)
    return { server, file, manifest, stamp, sha256: await digestFile(file, signal), signal }
  } catch (error) {
    signal.throwIfAborted()
    const why = error instanceof z.ZodError ? "its manifest is not a run bundle's" : errorMessage(error)
    throw new UploadEnd(2, `cannot read it as a run bundle: ${why}`)
  }
}

const fileChanged = (): UploadEnd => new UploadEnd(2, "not sent: the file changed or went away while it was being sent")

/** The server was told the size and hash of the file as it was. */
async function assertUnchanged({ file, stamp }: Sending): Promise<void> {
  const now = await fs.promises.stat(file).catch(() => undefined)
  if (now?.size !== stamp.size || now.mtimeMs !== stamp.mtimeMs) throw fileChanged()
}

function uploadOf(answer: Answer): Upload {
  if (!answer.ok) throw refusal(answer)
  const parsed = UploadSchema.safeParse(answer.body)
  if (!parsed.success) throw new UploadEnd(2, "refused: the server's answer is not an upload. Check --server")
  return parsed.data
}

/** The answer for an upload that takes nothing more, which creating it again repairs. */
const isGone = (answer: Answer): boolean => answer.status === 404 || problemOf(answer).code === "upload_closed"

async function createUpload({ server, manifest, stamp, sha256, signal }: Sending, untrusted: boolean, env: CliIo["env"]): Promise<Upload> {
  const { bundleId, version: formatVersion, pipeline, context } = manifest
  const json = (): unknown => ({
    bundleId,
    formatVersion,
    size: stamp.size,
    sha256,
    sentAt: new Date().toISOString(),
    sameJob: isSameJob(env, context.ci),
    ...(untrusted ? { trust: "untrusted" } : {}),
    pipeline,
    context,
  })
  return uploadOf(await server.request("POST", "/uploads", { signal, json }))
}

/** Sends what the server does not have, a few at a time. False when the server no longer takes parts for this upload. */
async function sendParts(sending: Sending, { id, partSize, partCount, partsReceived }: Upload): Promise<boolean> {
  const { size } = sending.stamp
  if (partCount !== Math.ceil(size / partSize)) throw new UploadEnd(2, "refused: the server's parts do not fit the file")
  const received = new Set(partsReceived)
  const missing = Array.from({ length: partCount }, (_, index) => index + 1).filter((number) => !received.has(number))
  const halt = new AbortController()
  const signal = AbortSignal.any([sending.signal, halt.signal])
  let isTaken = true
  let failure: unknown
  const worker = async (): Promise<void> => {
    for (let number = missing.shift(); number !== undefined && isTaken && !signal.aborted; number = missing.shift()) {
      const start = (number - 1) * partSize
      const bytes = await readPart(sending.file, start, Math.min(partSize, size - start)).catch(() => {
        throw fileChanged()
      })
      if (!(await sendPart(sending.server, `/uploads/${id}/parts/${number}`, bytes, signal))) isTaken = false
    }
  }
  await Promise.all(Array.from({ length: PARTS_AT_ONCE }, () => worker().catch((error: unknown) => {
    failure ??= error
    halt.abort()
  })))
  if (failure !== undefined) throw failure
  sending.signal.throwIfAborted()
  // Parts read before and after a change do not make the file the server was told about.
  await assertUnchanged(sending)
  return isTaken
}

async function sendPart(server: UploadServer, route: string, bytes: Buffer, signal: AbortSignal): Promise<boolean> {
  const part = { bytes, sha256: createHash("sha256").update(bytes).digest("base64") }
  for (let resent = 0; ; resent += 1) {
    const answer = await server.request("PUT", route, { signal, part })
    if (answer.ok) return true
    if (isGone(answer)) return false
    // Damaged on the way: this part, again.
    if (resent === 3 || problemOf(answer).code !== "digest_mismatch") throw refusal(answer)
  }
}

/** Completes the upload. Undefined when the server no longer has it as it was. */
async function complete({ server, signal }: Sending, { id }: Upload): Promise<Upload | undefined> {
  let answer = await server.request("POST", `/uploads/${id}/complete`, { signal })
  // It names the parts it has, and the others are sent next.
  if (problemOf(answer).code === "parts_missing") answer = await server.request("GET", `/uploads/${id}`, { signal })
  return isGone(answer) ? undefined : uploadOf(answer)
}

/** The bundle is on the server now, so nothing that goes wrong here makes it unsent. */
async function waitForImport({ server, signal }: Sending, upload: Upload): Promise<Upload> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(server.timing.importMs)])
  let now = upload
  try {
    while (now.state === "importing") {
      await sleep(server.timing.pollMs, undefined, { signal: limit })
      now = uploadOf(await server.request("GET", `/uploads/${now.id}`, { signal: limit }))
    }
  } catch {
    // The line that follows says that the result is not known.
  }
  return now
}

function outcome(upload: Upload, wasThere: boolean): string {
  if (upload.state === "rejected") throw refusedAtImport(upload.rejection)
  if (upload.state === "expired") throw new UploadEnd(4, "not sent: the server let the upload expire. Send it again")
  const link = linkOf(upload.pipelineRun?.url)
  const result = link === undefined ? "" : ` Result: ${link}`
  if (upload.state !== "imported") return `sent, but the server has not said yet whether it takes it.${result}`
  return `${wasThere ? "already uploaded" : "uploaded"}.${result}`
}

/** The workflows of the plan that the server did not store, which only an imported bundle says. */
function leftOutLine({ state, planLeftOut }: Upload): string[] {
  const left = state === "imported" ? (planLeftOut ?? 0) : 0
  if (left === 0) return []
  if (left === 1) return ["1 planned workflow was not stored: this token does not cover its project."]
  return [`${left} planned workflows were not stored: this token does not cover their project.`]
}

function refusedAtImport(rejection: Upload["rejection"]): UploadEnd {
  return new UploadEnd(2, `refused (${rejection?.code ?? "rejected"}): ${rejection?.detail ?? "no reason given"}`)
}
/** The server's address of the result, if it is one that may be shown as a link. */
function linkOf(address: string | undefined): string | undefined {
  if (address === undefined || !URL.canParse(address)) return undefined
  const url = new URL(address)
  return isSafeAddress(url) ? url.href : undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
