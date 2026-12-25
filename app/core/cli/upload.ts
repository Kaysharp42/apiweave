import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { parseArgs } from "node:util"
import { z } from "zod"
import { loadCaCertificates } from "../runner/network"
import { SafeHttp } from "../runner/safe_http"
import { createSecretMasker } from "../runner/secret_masker"
import { isSameJob } from "./ci_context"
import type { CliIo } from "./cli"
import { readProxy } from "./proxy"
import { digestFile, readManifest, type UploadManifest } from "./upload_file"
import { UPLOAD_TIMING, UploadEnd, createUploadServer, problemOf, refusal, rejection, type Answer, type UploadServer, type UploadTiming } from "./upload_server"

/**
 * `apiweave upload <bundle>...`: sends run bundles to a server that receives
 * them. Create, put the parts the server does not have, complete, then wait a
 * short while for the import, so that a refused bundle shows in the CI log.
 *
 * Exit codes: 0 sent, or not taken only because the server is read-only; 2
 * refused, or wrong use; 4 not sent. With several bundles 2 wins over 4, and 4
 * over 0.
 */

const UPLOAD_USAGE = `Usage: apiweave upload <bundle>... [options]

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

const UploadSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  /** A word the CLI does not know means "not finished yet". */
  state: z.string().optional(),
  partSize: z.number().int().positive().optional(),
  partCount: z.number().int().positive().max(MAX_PARTS).optional(),
  partsReceived: z.array(z.number().int()).optional(),
  pipelineRun: z.object({ url: z.string().max(2000).optional() }).nullish(),
  rejection: z.object({ code: z.string(), detail: z.string().optional() }).nullish(),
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
  readonly size: number
  readonly sha256: string
  readonly signal: AbortSignal
}

export async function runUpload(argv: readonly string[], io: CliIo, timing: UploadTiming = UPLOAD_TIMING): Promise<number> {
  let mask = <T>(value: T): T => value
  // Every line starts with our own word, so that no text in it can begin a CI command.
  const say = (stream: CliIo["stdout"], message: string): void => {
    stream.write(`apiweave: ${mask(logLine(message)).slice(0, MAX_LINE)}\n`)
  }
  let setup: UploadSetup | "help"
  let http: SafeHttp
  try {
    const token = io.env["APIWEAVE_TOKEN"]?.trim() ?? ""
    if (token !== "") mask = createSecretMasker([token])
    setup = readSetup(argv, token, io)
    if (setup === "help") {
      io.stdout.write(UPLOAD_USAGE)
      return 0
    }
    http = httpFor(setup, io)
  } catch (error) {
    say(io.stderr, `upload: ${errorMessage(error)}`)
    return 2
  }

  const limit = AbortSignal.timeout(timing.totalMs)
  const signal = io.stop === undefined ? limit : AbortSignal.any([io.stop, limit])
  let current = ""
  let noticed = ""
  const server = createUploadServer({ base: `${setup.server.href.replace(/\/+$/, "")}/api/v1`, token: setup.token, http, timing }, (message) => {
    if (noticed === current) return
    noticed = current
    say(io.stderr, `${current}: ${message}`)
  })
  let worst = 0
  try {
    for (const file of setup.files) {
      current = file
      try {
        say(io.stdout, `${file}: ${await send(server, path.resolve(io.cwd, file), setup.untrusted, io.env, signal)}`)
      } catch (error) {
        const end = endOf(error, signal, io.stop, timing)
        say(io.stderr, `${file}: ${end.message}`)
        worst = end.exit === 2 || worst === 2 ? 2 : Math.max(worst, end.exit)
      }
    }
  } finally {
    await http.close()
  }
  return worst
}

function readSetup(argv: readonly string[], token: string, io: CliIo): UploadSetup | "help" {
  if (argv.some((argument) => argument === "-k" || argument.split("=")[0] === "--insecure")) {
    throw new Error("--insecure is for test runs: the token is only sent to a verified server. For a private certificate authority use --ca-cert <file>")
  }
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

function httpFor({ server, caCerts }: UploadSetup, io: CliIo): SafeHttp {
  // A proxy would get a plain http request, token and all.
  const proxy = server.protocol === "http:" ? {} : readProxy(undefined, io.env)
  return new SafeHttp({ network: { ...proxy, ca: loadCaCertificates(caCerts) } })
}

/** One line of a CI log out of text nobody here wrote: no line break, no terminal code, no Azure or GitHub `##` command. */
function logLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/##(?=\[|vso\[)/gi, "# #")
}

function endOf(error: unknown, signal: AbortSignal, stop: AbortSignal | undefined, timing: UploadTiming): UploadEnd {
  if (error instanceof UploadEnd) return error
  if (signal.aborted) {
    return new UploadEnd(4, stop?.aborted === true ? "not sent: stopped. Sending it again goes on where this stopped" : `not sent: the upload took longer than ${Math.round(timing.totalMs / 60_000)} minutes`)
  }
  return new UploadEnd(2, errorMessage(error))
}

/** Sends one bundle, and says how it went. Throws an {@link UploadEnd} for one that is not on the server. */
async function send(server: UploadServer, file: string, untrusted: boolean, env: CliIo["env"], signal: AbortSignal): Promise<string> {
  const sending = await openBundle(server, file, signal)
  const create = (): Promise<Upload> => createUpload(sending, untrusted, env)
  let upload = await create()
  const wasThere = upload.state === "imported"
  for (let round = 0; upload.state === "receiving"; round += 1) {
    if (round === 3) throw new UploadEnd(4, "not sent: the server keeps asking for parts that were sent")
    // False: the server no longer has this upload as it was. Ask again what there is.
    upload = (await sendParts(sending, upload)) ? await complete(sending, upload) : await create()
  }
  return outcome(await waitForImport(sending, upload), wasThere)
}

async function openBundle(server: UploadServer, file: string, signal: AbortSignal): Promise<Sending> {
  try {
    const manifest = await readManifest(file)
    const { sha256, size } = await digestFile(file, signal)
    return { server, file, manifest, size, sha256: sha256.toString("hex"), signal }
  } catch (error) {
    signal.throwIfAborted()
    const why = error instanceof z.ZodError ? "its manifest is not a run bundle's" : errorMessage(error)
    throw new UploadEnd(2, `cannot read it as a run bundle: ${why}`)
  }
}

/** The answer's upload, over what is already known of it: not every answer repeats everything. */
function uploadOf(answer: Answer, known: Upload = {}): Upload {
  if (!answer.ok) throw refusal(answer)
  const parsed = UploadSchema.safeParse(answer.body)
  if (!parsed.success) throw new UploadEnd(2, "refused: the server's answer is not an upload. Check --server")
  return { ...known, ...parsed.data }
}

async function createUpload({ server, manifest, size, sha256, signal }: Sending, untrusted: boolean, env: CliIo["env"]): Promise<Upload> {
  const { bundleId, version: formatVersion, pipeline, context } = manifest
  const answer = await server.request("POST", "/uploads", {
    signal,
    json: {
      bundleId,
      formatVersion,
      size,
      sha256,
      sentAt: new Date().toISOString(),
      sameJob: isSameJob(env, context.ci),
      ...(untrusted ? { trust: "untrusted" } : {}),
      pipeline,
      context,
    },
  })
  const upload = uploadOf(answer)
  // A repeat of an imported bundle may come back with its pipeline run and no state.
  return upload.state === undefined && upload.pipelineRun ? { ...upload, state: "imported" } : upload
}

/** Sends what the server does not have, a few at a time. False when the server no longer takes parts for this upload. */
async function sendParts(sending: Sending, upload: Upload): Promise<boolean> {
  const { id, partSize, partCount } = upload
  if (id === undefined || partSize === undefined || partCount !== Math.ceil(sending.size / partSize)) {
    throw new UploadEnd(2, "refused: the server's parts do not fit the file")
  }
  const received = new Set(upload.partsReceived)
  const missing = Array.from({ length: partCount }, (_, index) => index + 1).filter((number) => !received.has(number))
  const halt = new AbortController()
  const signal = AbortSignal.any([sending.signal, halt.signal])
  let isTaken = true
  let failure: unknown
  const worker = async (): Promise<void> => {
    for (let number = missing.shift(); number !== undefined && isTaken && !signal.aborted; number = missing.shift()) {
      const start = (number - 1) * partSize
      if (!(await sendPart(sending, `/uploads/${id}/parts/${number}`, start, Math.min(start + partSize, sending.size) - 1, signal))) isTaken = false
    }
  }
  await Promise.all(Array.from({ length: PARTS_AT_ONCE }, () => worker().catch((error: unknown) => {
    failure ??= error
    halt.abort()
  })))
  if (failure !== undefined) throw failure
  sending.signal.throwIfAborted()
  return isTaken
}

async function sendPart({ server, file }: Sending, route: string, start: number, end: number, signal: AbortSignal): Promise<boolean> {
  for (let attempt = 1; ; attempt += 1) {
    const { sha256, size } = await digestFile(file, signal, { start, end })
    if (size !== end - start + 1) throw new UploadEnd(2, "not sent: the file changed while it was being sent")
    const answer = await server.request("PUT", route, { signal, part: { file, start, end, sha256 }, timeoutMs: server.timing.partMs })
    if (answer.ok) return true
    if (answer.status === 404 || answer.status === 409) return false
    // Damaged on the way: this part, once more.
    if (attempt === 3 || problemOf(answer).code !== "digest_mismatch") throw refusal(answer)
  }
}

async function complete({ server, signal }: Sending, upload: Upload): Promise<Upload> {
  const route = `/uploads/${upload.id}`
  const answer = await server.request("POST", `${route}/complete`, { signal, timeoutMs: server.timing.partMs })
  // The answer to an earlier try was lost, or another job sent the same bundle: see what there is.
  if (answer.status === 409) {
    const now = await server.request("GET", route, { signal })
    const found = now.ok ? uploadOf(now, upload) : undefined
    // Still waiting with every part there: the refusal says why.
    if (found !== undefined && (found.state !== "receiving" || found.partsReceived?.length !== found.partCount)) return found
  }
  return { ...uploadOf(answer, upload), ...(answer.status === 202 ? { state: "importing" } : {}) }
}

const FINAL_STATES: ReadonlySet<string | undefined> = new Set(["imported", "rejected", "expired"])

/** The bundle is on the server now, so nothing that goes wrong here makes it unsent. */
async function waitForImport({ server, signal }: Sending, upload: Upload): Promise<Upload> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(server.timing.importMs)])
  let now = upload
  try {
    for (let pause = server.timing.pollMs; !FINAL_STATES.has(now.state) && now.id !== undefined; pause = Math.min(pause * 2, 5000)) {
      await sleep(pause, undefined, { signal: limit })
      now = uploadOf(await server.request("GET", `/uploads/${now.id}`, { signal: limit }), now)
    }
  } catch {
    // The line that follows says that the result is not known.
  }
  return now
}

function outcome({ state, pipelineRun, rejection: refused }: Upload, wasThere: boolean): string {
  const link = linkOf(pipelineRun?.url)
  const result = link === undefined ? "" : ` Result: ${link}`
  if (state === "imported") return `${wasThere ? "already uploaded" : "uploaded"}.${result}`
  if (state === "rejected") throw refusedAtImport(refused)
  if (state === "expired") throw new UploadEnd(4, "not sent: the server let the upload expire. Send it again")
  return `sent, but the server has not said yet whether it takes it.${result}`
}

function refusedAtImport(refused: Upload["rejection"]): UploadEnd {
  return rejection(refused?.code ?? "rejected", refused?.detail ?? "no reason given")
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
