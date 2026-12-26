import { inspect } from "node:util"
import { logText } from "../runner/log_text"
import { EXIT_FAILED, runCli } from "./cli"

let mask = (text: string): string => text

/**
 * Only `runCli` writes to these streams as it likes, through what this returns.
 * Whatever else prints in the process (Node's warnings, a library's log) is
 * masked and made safe.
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
    const { name, message } = error as Error
    said = `an error that cannot be shown: ${name}: ${message}`
  }
  process.stderr.write(`apiweave: ${said}\n`, () => process.exit(EXIT_FAILED))
})

// Entry point of dist/cli/apiweave.cjs. exitCode rather than exit(), so
// stdout is flushed when it is a pipe.
void runCli(process.argv.slice(2), { env: process.env, cwd: process.cwd(), stdout, stderr, onMask: (next) => (mask = next) }).then((code) => {
  process.exitCode = code
})
