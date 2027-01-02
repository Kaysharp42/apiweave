// fallow-ignore-file unused-file -- node_alone.test.ts bundles this file by its path and runs it
/**
 * A host of the web interface as small as one can be, for `node_alone.test.ts`,
 * which bundles it and runs it with Node.js. It takes its folders as arguments,
 * prints its sign-in link and stops when its input says so, or closes. It keeps
 * what its page remembers in a file beside its data folder.
 */
import fs from "node:fs"
import { startHost } from "../start_host"

const [dataDir, interfaceDir, gitWorkerFile] = process.argv.slice(2)
const memoryFile = `${dataDir}.memory.json`
const logoFile = `${dataDir}.logo.svg`
// With a script and an outside address, which the walk sees do nothing when the logo is opened by itself.
const script = '<script>document.documentElement.setAttribute("data-ran", localStorage.getItem("apiweave.session"))</script>'
const outside = '<image href="http://outside.invalid/x.png" width="1" height="1"/>'
fs.writeFileSync(logoFile, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8">${script}${outside}<circle cx="4" cy="4" r="4"/></svg>`)

void startHost({
  dataDir: dataDir!,
  interfaceDir: interfaceDir!,
  gitWorkerFile: gitWorkerFile!,
  // A release version, so that a new host opens on the setup steps as a released one would.
  version: "1.2.3",
  name: "node-host",
  signedOutText: "Run the program again.",
  browserOnThisComputer: false,
  signInsEndWithHost: process.env.HOST_SIGN_INS_END_WITH_HOST === "1",
  openExternal: async () => undefined,
  // A name of its own shows a test where the page says another one. Without it the page says its own.
  ...(process.env.HOST_BRAND === "none" ? {} : { brand: { name: "Zed", logo: logoFile } }),
  memory: {
    read: () => (fs.existsSync(memoryFile) ? fs.readFileSync(memoryFile, "utf8") : undefined),
    write: (text) => fs.writeFileSync(memoryFile, text),
  },
}).then((host) => {
  const stop = (): void => {
    process.stdin.off("data", stop).off("end", stop)
    // Nothing here ends the process: it ends when the host has left nothing running.
    process.stdin.destroy()
    void host.stop().then(() => process.stdout.write("STOPPED\n"))
  }
  // A test that fails, or is killed, never asks: its end closes the input.
  process.stdin.once("data", stop).once("end", stop)
  process.stdout.write(`SIGN_IN ${host.signInUrl()}\n`)
})
