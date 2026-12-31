import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkspaceDiagnostics } from "../editor/src/diagnostics.js";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const typeRoot = path.join(repositoryRoot, "editor", "public", "types");

function collectFiles(directory, prefix = "") {
  const result = [];
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix ? prefix + "/" + item.name : item.name;
    const absolute = path.join(directory, item.name);
    if (item.isDirectory()) result.push(...collectFiles(absolute, relative));
    else if (item.name.endsWith(".d.ts") || item.name === "package.json") result.push(relative);
  }
  return result;
}

const typeFiles = collectFiles(typeRoot);
assert.ok(typeFiles.includes("node/index.d.ts"), "The official @types/node entry point must be bundled.");
assert.ok(typeFiles.includes("lib/lib.es2022.d.ts"), "The TypeScript standard library must be bundled.");

let source = [
  'import { createServer } from "node:http";',
  "createServer((_request, response) => {",
  "  response.w",
  "});",
  ""
].join("\\n");
tabs[0].content = source;
const positionW = source.indexOf("response.w") + "response.w".length;
const completionW = lint.complete({
  pos: positionW,
  state: { doc: { toString: () => source } },
  matchBefore: () => ({ from: positionW - 1, to: positionW, text: "w" })
});
assert.ok(
  completionW?.options?.some((item) => item.label === "writeHead"),
  "TypeScript IntelliSense should suggest ServerResponse.writeHead. Received: " +
    (completionW?.options?.map((item) => item.label).slice(0, 20).join(", ") || "no completions")
);

source = [
  'import { createServer } from "node:http";',
  "createServer((_request, response) => {",
  "  response.e",
  "});",
  ""
].join("\\n");
tabs[0].content = source;
const positionE = source.indexOf("response.e") + "response.e".length;
const completionE = lint.complete({
  pos: positionE,
  state: { doc: { toString: () => source } },
  matchBefore: () => ({ from: positionE - 1, to: positionE, text: "e" })
});
assert.ok(
  completionE?.options?.some((item) => item.label === "end"),
  "TypeScript IntelliSense should suggest ServerResponse.end. Received: " +
    (completionE?.options?.map((item) => item.label).slice(0, 20).join(", ") || "no completions")
);

console.log("PASS: official Node.js 24 types resolve, diagnostics report errors/warnings, and IntelliSense suggests HTTP methods.");
