import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bootstrapPath = path.join(repositoryRoot, "app/src/main/assets/node-runtime/bootstrap.cjs");
const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ts-studio-node-test-"));
const workspace = path.join(temporaryRoot, "workspace");
const workspaceAlias = path.join(temporaryRoot, "workspace-alias");
const ipc = path.join(temporaryRoot, "ipc");
const commands = path.join(ipc, "commands");
const eventsFile = path.join(ipc, "events.ndjson");
const statusFile = path.join(ipc, "status.json");
const npmCli = path.join(temporaryRoot, "npm-cli-placeholder.js");

await fs.mkdir(workspace, { recursive: true });
await fs.symlink(workspace, workspaceAlias, "dir");
await fs.mkdir(commands, { recursive: true });
await fs.writeFile(eventsFile, "");
await fs.writeFile(npmCli, "// placeholder: npm run is handled by the Node bootstrap\n");

await fs.writeFile(path.join(workspace, "package.json"), JSON.stringify({
  name: "ts-studio-runtime-test",
  version: "1.0.0",
  private: true,
  scripts: {
    hello: "node hello.js"
  }
}, null, 2));

await fs.writeFile(path.join(workspace, "stdin.js"), [
  'process.stdin.setEncoding("utf8");',
  'let input = "";',
  'process.stdin.on("data", (chunk) => {',
  '  input += chunk;',
  '  if (input.includes("\\n")) {',
  '    console.log("stdin-line:" + input.trim());',
  '    setTimeout(() => process.exit(0), 30);',
  '  }',
  '});',
  ''
].join("\n"));

await fs.writeFile(path.join(workspace, "hello.js"), [
  'console.log("npm-run:" + process.env.npm_lifecycle_event + ":" + process.argv[2]);',
  ''
].join("\n"));

const child = spawn(process.execPath, [
  bootstrapPath,
  workspaceAlias,
  ipc,
  npmCli,
  statusFile
], {
  cwd: workspace,
  stdio: ["ignore", "ignore", "pipe"]
});

let stderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => { stderr += chunk; });

let commandCounter = 0;
async function queue(command) {
  const id = String(Date.now()) + "-" + (++commandCounter);
  const temporary = path.join(commands, id + ".tmp");
  const ready = path.join(commands, id + ".cmd");
  await fs.writeFile(temporary, JSON.stringify(command) + "\n");
  await fs.rename(temporary, ready);
}

async function readEvents() {
  try {
    const content = await fs.readFile(eventsFile, "utf8");
    return content.split("\n").filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

async function waitForEvent(predicate, description, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const events = await readEvents();
    const found = events.find(predicate);
    if (found) return found;
    if (child.exitCode !== null) {
      throw new Error("Node bootstrap exited before " + description + ". " + stderr);
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("Timed out waiting for " + description + ". " + stderr);
}

try {
  await waitForEvent((event) => event.type === "runtime_ready", "runtime_ready event");

  await queue({ action: "run", entry: "stdin.js", args: [] });
  const stdinStarted = await waitForEvent(
    (event) => event.type === "run_started" && event.entry === "stdin.js",
    "stdin test process to start"
  );
  await queue({ action: "stdin", text: "hello from CI\n" });

  await waitForEvent(
    (event) => event.type === "run_output" && String(event.text).includes("stdin-line:hello from CI"),
    "process.stdin data to reach the project worker"
  );
  await waitForEvent(
    (event) => event.type === "run_finished" && event.runId === stdinStarted.runId && event.code === 0,
    "stdin test process to exit successfully"
  );

  await queue({ action: "npm", operation: "run", packages: ["hello", "42"] });
  await waitForEvent(
    (event) => event.type === "npm_started" && event.operation === "run",
    "npm run to start"
  );
  await waitForEvent(
    (event) => event.type === "run_output" && String(event.text).includes("npm-run:hello:42"),
    "npm run script to receive lifecycle environment and arguments"
  );
  await waitForEvent(
    (event) => event.type === "npm_finished" && event.code === 0,
    "npm run to finish successfully"
  );

  // These npm commands must be accepted even when no package names are supplied.
  for (const operation of ["install", "ci", "update", "outdated"]) {
    const requestedAt = Date.now();
    await queue({ action: "npm", operation, packages: [] });
    await waitForEvent(
      (event) => event.type === "npm_started" &&
        event.operation === operation && event.timestamp >= requestedAt,
      "npm " + operation + " to start"
    );
    await waitForEvent(
      (event) => event.type === "npm_finished" && event.timestamp >= requestedAt,
      "npm " + operation + " to finish"
    );
  }

  // A long-running npm worker must be terminated and must produce one stop result.
  await fs.writeFile(npmCli, [
    'const gate = new Int32Array(new SharedArrayBuffer(4));',
    'Atomics.wait(gate, 0, 0, 15000);',
    ''
  ].join("\n"));
  const stopRequestedAt = Date.now();
  await queue({ action: "npm", operation: "install", packages: [] });
  await waitForEvent(
    (event) => event.type === "npm_started" &&
      event.operation === "install" && event.timestamp >= stopRequestedAt,
    "long-running npm install to start"
  );
  await queue({ action: "stop" });
  const stopped = await waitForEvent(
    (event) => event.type === "npm_finished" &&
      event.code === 130 && event.timestamp >= stopRequestedAt,
    "npm worker to stop with code 130"
  );
  assert.equal(stopped.code, 130);

  console.log("PASS: process.stdin, npm run, npm install/ci/update/outdated and npm worker cancellation.");
} finally {
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", resolve);
    setTimeout(resolve, 1000);
  });
  await fs.rm(temporaryRoot, { recursive: true, force: true });
}
