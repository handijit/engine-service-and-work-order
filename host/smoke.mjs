// The host's spawn smoke test (program-docs ORTAK.md section 18): Electron starts the host, which
// reports the window, the bridge and the data process and quits by itself.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const electron = createRequire(import.meta.url)("electron");
const root = fileURLToPath(new URL(".", import.meta.url));
const TIMEOUT_MS = 120_000;

// A shell that runs Electron as Node (ELECTRON_RUN_AS_NODE, set by some tools) would not start
// the program at all.
const { ELECTRON_RUN_AS_NODE: _asNode, ...env } = process.env;
const child = spawn(electron, [root, "--use-mock-keychain"], {
  env: { ...env, HOST_SMOKE: "1", ELECTRON_ENABLE_LOGGING: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (chunk) => (output += chunk));
child.stderr.on("data", (chunk) => (output += chunk));
const timer = setTimeout(() => {
  child.kill("SIGKILL");
  console.error(`host smoke: no answer in ${TIMEOUT_MS} ms\n${output}`);
  process.exit(1);
}, TIMEOUT_MS);
child.on("exit", (code) => {
  clearTimeout(timer);
  const line = output
    .split("\n")
    .find((text) => text.includes("HOST_SMOKE_OK"));
  if (code !== 0 || line === undefined) {
    console.error(`host smoke: exit ${code}\n${output}`);
    process.exit(1);
  }
  console.log(line.trim());
});
