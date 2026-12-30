import ts from "typescript";

const MAX_SOURCE_LENGTH = 256 * 1024;
const sendToHost = self.postMessage.bind(self);

function send(type, payload = {}) {
  sendToHost({ type, ...payload });
}

function formatValue(value) {
  if (typeof value === "string") return value;
  if (typeof value === "undefined") return "undefined";
  if (typeof value === "bigint") return value.toString() + "n";
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "function") return "[Function " + (value.name || "anonymous") + "]";
  if (value instanceof Error) return value.stack || (value.name + ": " + value.message);

  try {
    const seen = new WeakSet();
    const json = JSON.stringify(value, (_key, item) => {
      if (typeof item === "bigint") return item.toString() + "n";
      if (typeof item === "function") return "[Function " + (item.name || "anonymous") + "]";
      if (item && typeof item === "object") {
        if (seen.has(item)) return "[Circular]";
        seen.add(item);
      }
      return item;
    }, 2);
    return json === undefined ? String(value) : json;
  } catch {
    try {
      return String(value);
    } catch {
      return "[Unprintable value]";
    }
  }
}

function createConsole() {
  const counters = new Map();
  const timers = new Map();

  const write = (level, args) => {
    send("output", {
      level,
      text: args.map(formatValue).join(" ")
    });
  };

  return {
    log: (...args) => write("log", args),
    info: (...args) => write("info", args),
    debug: (...args) => write("info", args),
    warn: (...args) => write("warning", args),
    error: (...args) => write("error", args),
    dir: (value) => write("log", [value]),
    table: (value) => write("log", [value]),
    trace: (...args) => write("info", ["Trace:", ...args]),
    assert(condition, ...args) {
      if (!condition) write("error", ["Assertion failed:", ...args]);
    },
    count(label = "default") {
      const key = String(label);
      const value = (counters.get(key) || 0) + 1;
      counters.set(key, value);
      write("info", [key + ": " + value]);
    },
    countReset(label = "default") {
      counters.set(String(label), 0);
    },
    time(label = "default") {
      timers.set(String(label), performance.now());
    },
    timeLog(label = "default", ...args) {
      const key = String(label);
      if (!timers.has(key)) {
        write("warning", ["Timer '" + key + "' does not exist"]);
        return;
      }
      write("info", [key + ": " + (performance.now() - timers.get(key)).toFixed(2) + " ms", ...args]);
    },
    timeEnd(label = "default") {
      const key = String(label);
      if (!timers.has(key)) {
        write("warning", ["Timer '" + key + "' does not exist"]);
        return;
      }
      write("info", [key + ": " + (performance.now() - timers.get(key)).toFixed(2) + " ms"]);
      timers.delete(key);
    },
    clear() {
      send("clear");
    },
    group: (...args) => write("info", args),
    groupCollapsed: (...args) => write("info", args),
    groupEnd() {}
  };
}

function formatDiagnostic(diagnostic, fileName) {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
  if (diagnostic.file && diagnostic.start !== undefined) {
    const position = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    return fileName + ":" + (position.line + 1) + ":" + (position.character + 1) +
      " - TS" + diagnostic.code + ": " + message;
  }
  return "TS" + diagnostic.code + ": " + message;
}

function containsModuleSyntax(sourceFile) {
  return sourceFile.statements.some((statement) => {
    if (
      ts.isImportDeclaration(statement) ||
      ts.isImportEqualsDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement)
    ) {
      return true;
    }

    if (ts.canHaveModifiers(statement)) {
      const modifiers = ts.getModifiers(statement) || [];
      return modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    }

    return false;
  });
}

async function runProgram(data) {
  const startedAt = performance.now();
  const fileName = String(data.fileName || "main.ts");
  const source = String(data.source || "");

  if (source.length > MAX_SOURCE_LENGTH) {
    send("diagnostic", {
      level: "error",
      text: "The source file exceeds the 256 KB execution limit."
    });
    send("done", { exitCode: 1, durationMs: 0 });
    return;
  }

  send("status", { text: "Compiling TypeScript..." });

  try {
    const scriptKind = /\.(js|cjs|mjs)$/i.test(fileName)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;

    const sourceFile = ts.createSourceFile(
      fileName,
      source,
      ts.ScriptTarget.Latest,
      true,
      scriptKind
    );

    if (containsModuleSyntax(sourceFile)) {
      send("diagnostic", {
        level: "error",
        text: "This runtime version executes single-file programs. Static imports and exports are not supported yet."
      });
      send("done", { exitCode: 1, durationMs: Math.round(performance.now() - startedAt) });
      return;
    }

    const result = ts.transpileModule(source, {
      fileName,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        strict: false,
        allowJs: true,
        checkJs: false,
        sourceMap: false,
        inlineSourceMap: false,
        removeComments: false,
        jsx: ts.JsxEmit.Preserve
      }
    });

    const diagnostics = (result.diagnostics || []).filter((item) => {
      // Top-level await is wrapped in an async function by the runtime.
      return item.category === ts.DiagnosticCategory.Error && item.code !== 1375;
    });

    if (diagnostics.length > 0) {
      for (const diagnostic of diagnostics.slice(0, 80)) {
        send("diagnostic", {
          level: "error",
          text: formatDiagnostic(diagnostic, fileName)
        });
      }
      send("done", { exitCode: 1, durationMs: Math.round(performance.now() - startedAt) });
      return;
    }

    send("status", { text: "Running..." });

    const runtimeConsole = createConsole();
    const unavailableRequire = (specifier) => {
      throw new Error(
        "Module '" + String(specifier) +
        "' is not available in this runtime. Node.js and npm modules are not supported yet."
      );
    };

    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const execute = new AsyncFunction(
      "console",
      "require",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "queueMicrotask",
      "URL",
      "URLSearchParams",
      "TextEncoder",
      "TextDecoder",
      "AbortController",
      '"use strict";\nreturn await (async () => {\n' +
        result.outputText +
        "\n})();"
    );

    const previousConsole = self.console;
    self.console = runtimeConsole;

    try {
      await execute(
        runtimeConsole,
        unavailableRequire,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        queueMicrotask,
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        AbortController
      );
    } finally {
      self.console = previousConsole;
    }

    send("done", {
      exitCode: 0,
      durationMs: Math.round(performance.now() - startedAt)
    });
  } catch (error) {
    send("diagnostic", {
      level: "error",
      text: error?.stack || error?.message || String(error)
    });
    send("done", {
      exitCode: 1,
      durationMs: Math.round(performance.now() - startedAt)
    });
  }
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "run") return;
  runProgram(data);
});
