// Launch the packaged app electron-builder left in release/ with --smoke-test
// (see electron/smoke_test.ts) in a throwaway profile, and exit with its code.
// It also fails if the app's Playwright Firefox install-and-launch log line is
// missing, so skipping that check can never pass CI, and if the app is a
// development build. Run after `npm run build:release -- --dir`, or without
// `--dir`: both leave the unpacked app in release/. On Linux it needs a display — `xvfb-run` in CI.
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const releaseDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "release")
// The app's smoke test allows itself five minutes for the real Playwright
// Firefox download and launch; wait a little longer so its own timeout message
// reaches the log before this parent gives up.
const TIMEOUT_MS = 330_000

// electron-builder's output layout: the prefix and suffix of the directories
// it leaves behind for a platform, and the executable inside one.
const APP_LAYOUT = {
  linux: { prefix: "linux", suffix: "unpacked", executable: ["apiweave"] },
  win32: { prefix: "win", suffix: "unpacked", executable: ["APIWeave.exe"] },
  darwin: { prefix: "mac", suffix: "", executable: ["APIWeave.app", "Contents", "MacOS", "APIWeave"] },
}

function releaseEntries() {
  return existsSync(releaseDir) ? readdirSync(releaseDir) : []
}

// A combined macOS build leaves both mac/ and mac-arm64/ behind, so the one
// matching the runner's architecture comes before the other.
function appDirectories(dirs, layout) {
  const matches = dirs.filter((dir) => dir.startsWith(layout.prefix) && dir.endsWith(layout.suffix))
  if (process.platform !== "darwin") return matches
  const preferred = process.arch === "arm64" ? "mac-arm64" : "mac"
  return matches.filter((dir) => dir === preferred).concat(matches.filter((dir) => dir !== preferred))
}

function packagedBinary() {
  const layout = APP_LAYOUT[process.platform]
  const candidates = layout === undefined
    ? []
    : appDirectories(releaseEntries(), layout).map((dir) => path.join(releaseDir, dir, ...layout.executable))
  const found = candidates.find((candidate) => existsSync(candidate))
  if (found === undefined) {
    console.error(`[smoke] no packaged app for ${process.platform} in ${releaseDir} — run "npm run build:release -- --dir" first`)
    process.exit(1)
  }
  return found
}

const binary = packagedBinary()
const userData = mkdtempSync(path.join(tmpdir(), "apiweave-smoke-"))
// The CI runners have no unprivileged user namespaces for Chromium's sandbox.
const args = ["--smoke-test", `--user-data-dir=${userData}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])]
console.log(`[smoke] ${binary} ${args.join(" ")}`)

const child = spawn(binary, args, { stdio: ["inherit", "pipe", "pipe"] })
let output = ""
child.stdout.on("data", (chunk) => {
  output += String(chunk)
  process.stdout.write(chunk)
})
child.stderr.on("data", (chunk) => {
  output += String(chunk)
  process.stderr.write(chunk)
})
const timer = setTimeout(() => {
  console.error(`[smoke] no exit after ${TIMEOUT_MS}ms`)
  child.kill("SIGKILL")
}, TIMEOUT_MS)

let decided = false
let closeTimer
function exitLabel(code, signal) {
  return code ?? signal
}
function decide(code, signal) {
  if (decided) return
  decided = true
  clearTimeout(timer)
  clearTimeout(closeTimer)
  const usedProfile = existsSync(path.join(userData, "apiweave.db"))
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
  console.log(`[smoke] exited with ${exitLabel(code, signal)}`)
  if (code !== 0) {
    process.exit(1)
  }
  // A development build ignores --user-data-dir. Users must never be shipped one.
  if (!usedProfile) {
    console.error("[smoke] the app did not use the given profile: it was not bundled with build:app:release")
    process.exit(1)
  }
  if (!output.includes("Playwright Firefox installed and launched")) {
    console.error("[smoke] the Playwright Firefox install and launch check did not run or report success")
    process.exit(1)
  }
  process.exit(0)
}

child.on("error", (error) => {
  console.error(`[smoke] failed to launch: ${error.message}`)
  process.exit(1)
})
// The last log lines may still be in the pipe when the app exits; wait at most
// 5 s for "close" (a leftover child can hold the pipe open), then judge.
child.on("exit", (code, signal) => {
  clearTimeout(timer)
  closeTimer = setTimeout(() => decide(code, signal), 5_000)
  child.once("close", (closeCode, closeSignal) => decide(closeCode ?? code, closeSignal ?? signal))
})
