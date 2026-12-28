// fallow-ignore-file unused-file -- node_alone.test.ts bundles this file by its path and runs it
/**
 * A host of the web interface as small as one can be, for `node_alone.test.ts`,
 * which bundles it and runs it with Node.js. It takes its folders as arguments,
 * prints its sign-in link and stops when its input says so.
 */
import { startHost } from "../start_host"

const [dataDir, interfaceDir, gitWorkerFile] = process.argv.slice(2)

void startHost({
  dataDir: dataDir!,
  interfaceDir: interfaceDir!,
  gitWorkerFile: gitWorkerFile!,
  // A release version, so that a new host opens on the setup steps as a released one would.
  version: "1.2.3",
  name: "node-host",
  signedOutText: "Run the program again.",
  openExternal: async () => undefined,
}).then((host) => {
  process.stdin.once("data", () => {
    // Nothing here ends the process: it ends when the host has left nothing running.
    process.stdin.destroy()
    void host.stop().then(() => process.stdout.write("STOPPED\n"))
  })
  process.stdout.write(`SIGN_IN ${host.signInUrl()}\n`)
})
