import assert from "node:assert/strict";
import { createWorkspaceDiagnostics } from "../editor/src/diagnostics.js";

const source = [
  "const expectedCount: number = 'not a number';",
  "const unusedValue = 42;",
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
    if (relativePath === "main.ts") {
      return JSON.stringify({ ok: true, content: source });
    }
    return JSON.stringify({ ok: false, message: "File not found." });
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
  state: {
    doc: {
      toString: () => source
    }
  }
});

const typeError = diagnostics.find((item) =>
  item.severity === "error" && item.message.includes("not assignable")
);
assert.ok(typeError, "TypeScript should report the string-to-number assignment error.");

const unusedWarning = diagnostics.find((item) =>
  item.message.toLowerCase().includes("unusedvalue")
);
assert.ok(unusedWarning, "TypeScript should report the unused local variable.");

assert.ok(reportedStatus, "The diagnostics status callback should be called.");
assert.ok(reportedStatus.errors >= 1, "The editor should count at least one error.");
assert.ok(reportedStatus.warnings >= 1, "The editor should count at least one warning.");

console.log("PASS: live diagnostics detect a type error and an unused-variable warning.");
