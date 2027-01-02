/**
 * The interface as a user runs it, for tests that are written as workflows and
 * know nothing of Playwright. Each visit to `/` starts an app of its own with an
 * empty data folder and sends the browser there, signed in: no test sees what
 * another one left. Needs `npm run build:renderer` first.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { bundleHost, startHostProgram, type HostProgram } from "../../core/host/__tests__/host_program";

const PORT = 4700;
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-live-")));
const programs: HostProgram[] = [];

const server = http.createServer((req, res) => {
  if (req.url !== "/") {
    res.writeHead(req.url === "/ready" ? 200 : 404).end();
    return;
  }
  startHostProgram(dir, path.join(dir, `data-${programs.length}`), path.resolve("dist/renderer"), { HOST_BRAND: "none" }).then(
    (program) => {
      programs.push(program);
      res.writeHead(303, { Location: program.link }).end();
    },
    (error: unknown) => {
      console.error(error);
      res.writeHead(500).end();
    },
  );
});

async function stop(): Promise<void> {
  server.close();
  for (const program of programs) program.stop();
  await Promise.all(programs.map((program) => program.exited));
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit();
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

void bundleHost(dir).then(() => server.listen(PORT, "127.0.0.1", () => process.stdout.write(`http://127.0.0.1:${PORT}\n`)));
