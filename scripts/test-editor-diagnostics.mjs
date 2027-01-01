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
  'import { readFileSync } from "node:fs";',
  "const expectedCount: number = 'not a number';",
  "const unusedValue = 42;",
  "const server = createServer((_request, response) => {",
  "  response.end(readFileSync('hello.txt').toString());",
  "});",
  "server.close();",
  "console.log(expectedCount);",
  ""
].join("\n");

const bridge = {
  listFiles() {
    return JSON.stringify({
      ok: true,
      files: [{ path: "main.ts", name: "main.ts", isDirectory: false }]
    });
  },
  readFile(relativePath) {
    if (relativePath === "main.ts") return JSON.stringify({ ok: true, content: source });
    return JSON.stringify({ ok: false, message: "File not found." });
  },
  listTypeFiles() {
    return JSON.stringify({ ok: true, files: typeFiles });
  },
  readTypeFile(relativePath) {
    const filePath = path.resolve(typeRoot, relativePath);
    if (!filePath.startsWith(typeRoot + path.sep) || !fs.existsSync(filePath)) {
      return JSON.stringify({ ok: false, message: "Type file not found." });
    }
    return JSON.stringify({ ok: true, content: fs.readFileSync(filePath, "utf8") });
  },
  listProjectTypeFiles() {
    return JSON.stringify({ ok: true, files: [] });
  }
};

const tabs = [{ path: "main.ts", content: source, dirty: false }];
let reportedStatus = null;
const lint = createWorkspaceDiagnostics({
  bridge,
  getOpenTabs: () => tabs,
  getActivePath: () => "main.ts",
  onStatus: (status) => { reportedStatus = status; }
});

const diagnostics = lint({
  state: { doc: { toString: () => source } }
});

const typeError = diagnostics.find((item) =>
  item.severity === "error" && item.message.includes("not assignable")
);
assert.ok(typeError, "TypeScript should report the string-to-number assignment error.");

const unresolvedNodeImport = diagnostics.find((item) =>
  item.message.includes("Cannot find module 'node:")
);
assert.equal(
  unresolvedNodeImport,
  undefined,
  "Official Node.js module declarations should resolve node: imports."
);

const unusedWarning = diagnostics.find((item) =>
  item.message.toLowerCase().includes("unusedvalue")
);
assert.ok(unusedWarning, "TypeScript should report the unused local variable.");
assert.ok(reportedStatus?.errors >= 1, "The editor should count at least one error.");
assert.ok(reportedStatus?.warnings >= 1, "The editor should count at least one warning.");

function queryCompletion(snippet) {
  source = [
    'import type { ServerResponse } from "node:http";',
    "declare const response: ServerResponse;",
    "response." + snippet,
    ""
  ].join("\n");
  tabs[0].content = source;
  const state = { doc: { toString: () => source } };
  lint({ state });
  const position = source.indexOf("response.") + "response.".length + snippet.length;
  return lint.complete({
    pos: position,
    state,
    matchBefore: () => ({
      from: position - snippet.length,
      to: position,
      text: snippet
    })
  });
}

const completionW = queryCompletion("");
assert.ok(
  completionW?.options?.some((item) => item.label === "writeHead"),
  "TypeScript IntelliSense should suggest ServerResponse.writeHead. Received: " +
    (completionW?.options?.map((item) => item.label).slice(0, 30).join(", ") || "no completions")
);

const completionE = queryCompletion("e");
assert.ok(
  completionE?.options?.some((item) => item.label === "end"),
  "TypeScript IntelliSense should suggest ServerResponse.end. Received: " +
    (completionE?.options?.map((item) => item.label).slice(0, 30).join(", ") || "no completions")
);

source = [
  "export function greet(name: string): string { return name; }",
  'const message = greet("TS Studio");',
  "console.log(message);",
  ""
].join("\n");
tabs[0].content = source;
const navigationState = { doc: { toString: () => source } };
lint({ state: navigationState });
const usagePosition = source.indexOf("greet(", source.indexOf("export") + 10);
const definition = lint.definition({ state: navigationState }, usagePosition);
assert.equal(definition?.path, "main.ts", "Go to Definition should resolve local project symbols.");
assert.equal(definition?.from, source.indexOf("greet"), "Definition should point to the declaration.");
const references = lint.references({ state: navigationState }, usagePosition);
assert.ok(references.length >= 2, "Find References should include declaration and call sites.");

console.log("PASS: Node.js types, diagnostics, IntelliSense, Go to Definition and Find References.");
