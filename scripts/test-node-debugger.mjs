import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerPath = path.join(repositoryRoot, "app/src/main/assets/node-runtime/run-worker.cjs");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "tsstudio-debugger-test-"));
const fixture = path.join(temporary, "breakpoint-fixture.cjs");
await fs.writeFile(fixture, [
  "const initial = 1;",
  "const result = initial + 1;",
  "console.log('debug-result:' + result);",
  ""
].join("\n"));

const worker = new Worker(workerPath, {
  workerData: {
    entry: fixture, root: temporary, runId: "debug-test",
    argv: [process.execPath, fixture], env: {}, debug: true
  }
});
const pending = new Map();
let nextId = 1;
let paused = false;
let socket;

function send(method, params = {}) {
  const id = nextId++;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
}

try {
  const ready = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timed out waiting for Inspector endpoint.")), 10000);
    worker.on("message", (message) => {
      if (message.type === "debug_ready") {
        clearTimeout(timeout);
        resolve(message);
      } else if (message.type === "error") {
        clearTimeout(timeout);
        reject(new Error(message.text || "Debugger worker failed."));
      }
    });
    worker.once("error", reject);
  });
  assert.match(ready.url, /^ws:\/\/127\.0\.0\.1:\d+\/[A-Fa-f0-9-]{24,64}$/,
    "Inspector must bind to loopback and use a random path.");
  assert.equal(ready.entryUrl, pathToFileURL(fixture).href);
  assert.equal(ready.rootUrl, pathToFileURL(temporary + path.sep).href);

  socket = new WebSocket(ready.url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.addEventListener("message", async (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result || {});
    }
    if (message.method === "Debugger.paused") {
      paused = true;
      assert.equal(message.params.callFrames[0].location.lineNumber, 1);
      await send("Debugger.resume");
    }
  });

  await send("Debugger.enable");
  await send("Runtime.enable");
  const breakpoint = await send("Debugger.setBreakpointByUrl", {
    url: pathToFileURL(fixture).href, lineNumber: 1, columnNumber: 0
  });
  assert.ok(breakpoint.breakpointId);
  worker.postMessage({ type: "debug_start" });
  const finished = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Debuggee did not resume and finish.")), 10000);
    worker.on("message", (message) => {
      if (message.type === "loaded") {
        clearTimeout(timeout);
        resolve(message);
      } else if (message.type === "error") {
        clearTimeout(timeout);
        reject(new Error(message.text || "Debuggee failed."));
      }
    });
    worker.once("error", reject);
  });
  assert.ok(finished);
  assert.equal(paused, true, "Worker should pause at a breakpoint and resume through the Inspector.");
  await new Promise((resolve) => worker.once("exit", resolve));
} finally {
  socket?.close();
  await worker.terminate().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true });
}
console.log("PASS: Node Inspector loopback WebSocket, source breakpoint, pause and resume.");
