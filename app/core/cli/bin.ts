import { EXIT_FAILED, runCli } from "./cli"

/** One Ctrl+C can arrive twice: from the terminal, and forwarded by `npx`. */
const SAME_PRESS_MS = 500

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

// Entry point of dist/cli/apiweave.cjs. exitCode rather than exit(), so
// stdout is flushed when it is a pipe.
void runCli(process.argv.slice(2), { env: process.env, cwd: process.cwd(), stdout: process.stdout, stderr: process.stderr, stop: stop.signal }).then((code) => {
  process.exitCode = code
  // A cancelled CI job has seconds left: do not wait for the browser to tidy up. Playwright kills it on exit.
  if (stop.signal.aborted) process.stdout.write("", () => process.stderr.write("", () => process.exit(code)))
})
