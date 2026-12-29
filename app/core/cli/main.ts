import { inspect } from "node:util"
import { searchProgramsOnPathOnly } from "../agents/executable"
import { logText } from "../runner/log_text"
import { EXIT_FAILED, type CliIo } from "./cli"

/** One Ctrl+C can arrive twice: from the terminal, and forwarded by `npx`. */
const SAME_PRESS_MS = 500

/**
 * Runs a command as the whole process: its signals, and what may reach the log.
 * `name` starts the line about an error nobody caught.
 */
export function runAsProcess(name: string, command: (argv: readonly string[], io: CliIo) => Promise<number>): void {
  searchProgramsOnPathOnly()
  const stop = new AbortController()
  let stoppedAt = 0

  /** The first signal cancels the run, and the reports are still written. A later one ends at once. */
  function onSignal(): void {
    if (!stop.signal.aborted) {
      stoppedAt = Date.now()
      stop.abort()
    } else if (Date.now() - stoppedAt > SAME_PRESS_MS) {
      process.exit(EXIT_FAILED)
    }
  }
  process.on("SIGINT", onSignal)
  process.on("SIGTERM", onSignal)

  let mask = (text: string): string => text

  /**
   * Only the command writes to these streams as it likes, through what this
   * returns. Whatever else prints in the process (Node's warnings, a library's
   * log) is masked and made safe.
   */
  function guard(stream: NodeJS.WriteStream): { write: NodeJS.WriteStream["write"]; isTTY: boolean } {
    const write = stream.write.bind(stream)
    stream.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
      const said = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString()
      // One write ends its line, so that two of them cannot make one command.
      return write(said === "" ? "" : logText`${mask(said.replace(/\r?\n$/, ""))}\n`, ...rest)
    }) as NodeJS.WriteStream["write"]
    return { write, isTTY: stream.isTTY }
  }
  const stdout = guard(process.stdout)
  const stderr = guard(process.stderr)

  // Node writes an uncaught error past the streams, as it is. `inspect` keeps what Node shows: causes and inner errors too.
  process.on("uncaughtException", (error) => {
    let said: string
    try {
      // Strings whole: the masker cannot find a secret that was cut.
      said = inspect(error, { breakLength: Infinity, maxStringLength: Infinity })
    } catch {
      // Its own `inspect` threw, and what escapes this handler Node prints raw.
      const { name: kind, message } = error as Error
      said = `an error that cannot be shown: ${kind}: ${message}`
    }
    process.stderr.write(`${name}: ${said}\n`, () => process.exit(EXIT_FAILED))
  })

  // A command that never settles, with nothing left to keep Node alive, must not look like a passed run.
  process.exitCode = EXIT_FAILED
  // exitCode rather than exit(), so stdout is flushed when it is a pipe.
  void command(process.argv.slice(2), { env: process.env, cwd: process.cwd(), stdout, stderr, stop: stop.signal, onMask: (next) => (mask = next) }).then((code) => {
    process.exitCode = code
    // A cancelled CI job has seconds left: do not wait for the browser to tidy up. Playwright kills it on exit.
    if (stop.signal.aborted) stdout.write("", () => stderr.write("", () => process.exit(code)))
  })
}
