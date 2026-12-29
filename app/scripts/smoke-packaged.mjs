// Launch the packaged app electron-builder left in release/ with --smoke-test
// (see electron/smoke_test.ts) in a throwaway profile, and exit with its code.
// It also fails if the app's Playwright Firefox install-and-launch log line is
// missing, so skipping that check can never pass CI, and if the app is a
// development build. On macOS every packaged bundle's signature must verify, and the app is started
// twice over one profile: the second start reads the secret the first one stored, which the keychain
// allows only to a sealed bundle. Run after `npm run build:release -- --dir`, or without
// `--dir`: both leave the unpacked app in release/. On Linux it needs a display — `xvfb-run` in CI.
import { spawn, spawnSync } from "node:child_process"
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

/** A bundle that macOS would call damaged, or refuse its keychain item. */
function verifySignatures() {
  for (const dir of appDirectories(releaseEntries(), APP_LAYOUT.darwin)) {
    const bundle = path.join(releaseDir, dir, "APIWeave.app")
    if (!existsSync(bundle)) continue
    const checked = spawnSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", bundle], { stdio: "inherit" })
    if (checked.status !== 0) {
      console.error(`[smoke] the signature of ${bundle} does not verify`)
      process.exit(1)
    }
  }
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
if (process.platform === "darwin") verifySignatures()
const userData = mkdtempSync(path.join(tmpdir(), "apiweave-smoke-"))
// The CI runners have no unprivileged user namespaces for Chromium's sandbox.
const args = ["--smoke-test", `--user-data-dir=${userData}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])]

function exitLabel(code, signal) {
  return code ?? signal
}

/** One start of the app over the profile: its exit code and everything it wrote. */
function start() {
  console.log(`[smoke] ${binary} ${args.join(" ")}`)
  return new Promise((resolve) => {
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
    const decide = (code, signal) => {
      if (decided) return
      decided = true
      clearTimeout(timer)
      clearTimeout(closeTimer)
      console.log(`[smoke] exited with ${exitLabel(code, signal)}`)
      resolve({ code, output })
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
  })
}

/** What one start has to show, or why it failed. */
function fault({ code, output }, secret) {
  if (code !== 0) return "the app did not exit with 0"
  // A development build ignores --user-data-dir. Users must never be shipped one.
  if (!existsSync(path.join(userData, "apiweave.db"))) {
    return "the app did not use the given profile: it was not bundled with build:app:release"
  }
  if (!output.includes("Playwright Firefox installed and launched")) {
    return "the Playwright Firefox install and launch check did not run or report success"
  }
  if (!output.includes(`stored secret: ${secret}`)) return `the secret was not ${secret}`
  return undefined
}

let failure = fault(await start(), "stored")
if (failure === undefined && process.platform === "darwin") failure = fault(await start(), "read")
rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
if (failure !== undefined) console.error(`[smoke] ${failure}`)
process.exit(failure === undefined ? 0 : 1)
