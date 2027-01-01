import * as ts from "typescript";

const PROJECT_ROOT = "/__ts_studio_project__";
const LIB_ROOT = PROJECT_ROOT + "/__typescript_lib__";
const NODE_ROOT = PROJECT_ROOT + "/node_modules/@types/node";
const UNDICI_ROOT = PROJECT_ROOT + "/node_modules/undici-types";

function parse(raw) {
  try { return JSON.parse(raw); } catch { return { ok: false }; }
}
function normalize(name) {
  return String(name || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "");
}
function sourceFile(name) {
  return /\.(?:[cm]?tsx?|jsx?)$/i.test(name) && !/\.d\.ts$/i.test(name);
}
function relativeName(name) {
  const normalized = normalize(name);
  return normalized.startsWith(PROJECT_ROOT + "/")
    ? normalized.slice(PROJECT_ROOT.length + 1) : "";
}
function virtualName(relative) {
  return normalize(PROJECT_ROOT + "/" + relative);
}
function diagnosticRecord(item) {
  const file = item.file;
  const position = file && item.start !== undefined
    ? file.getLineAndCharacterOfPosition(item.start) : null;
  return {
    file: file ? relativeName(file.fileName) || normalize(file.fileName) : "tsconfig.json",
    line: position ? position.line + 1 : 1,
    column: position ? position.character + 1 : 1,
    code: item.code,
    severity: item.category === ts.DiagnosticCategory.Error ? "error"
      : item.category === ts.DiagnosticCategory.Warning ? "warning" : "info",
    message: ts.flattenDiagnosticMessageText(item.messageText, "\n")
  };
}
function globExpression(pattern) {
  const value = normalize(pattern).replace(/^\/+/, "");
  let output = "^";
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (char === "*" && value[i + 1] === "*") {
      i += 1;
      if (value[i + 1] === "/") {
        i += 1;
        output += "(?:.*/)?";
      } else {
        output += ".*";
      }
    } else if (char === "*") {
      output += "[^/]*";
    } else if (char === "?") {
      output += "[^/]";
    } else if (char === "{") {
      const end = value.indexOf("}", i + 1);
      if (end > i) {
        output += "(?:" + value.slice(i + 1, end).split(",").map((part) =>
          part.replace(/[.*+?^$()|[\]\\]/g, "\\$&")
        ).join("|") + ")";
        i = end;
      } else output += "\\{";
    } else {
      output += char.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(output + "$", "i");
}

export function createProjectCompiler({ bridge, getOpenTabs = () => [], onProgress }) {
  let lastProgram = null;
  let lastConfig = null;

  function callBridge(name, ...args) {
    if (!bridge || typeof bridge[name] !== "function") {
      throw new Error("Android project bridge does not implement " + name + "().");
    }
    return parse(bridge[name](...args));
  }

  function createFileSystem() {
    const index = new Set();
    const directories = new Set([PROJECT_ROOT]);
    const tabs = new Map();
    const bundledFiles = new Set();

    for (const tab of getOpenTabs()) {
      if (tab && typeof tab.path === "string") {
        tabs.set(normalize(tab.path), String(tab.content ?? ""));
      }
    }

    const projectResult = callBridge("listFiles");
    if (!projectResult.ok || !Array.isArray(projectResult.files)) {
      throw new Error(projectResult.message || "Unable to list project files.");
    }
    for (const item of projectResult.files) {
      if (!item || typeof item.path !== "string") continue;
      const relative = normalize(item.path);
      if (!relative || relative.startsWith("/") || relative.split("/").includes("..")) continue;
      if (item.isDirectory) {
        directories.add(virtualName(relative));
        continue;
      }
      index.add(relative);
      let parent = relative;
      while (parent.includes("/")) {
        parent = parent.slice(0, parent.lastIndexOf("/"));
        directories.add(virtualName(parent));
      }
    }

    const projectTypes = callBridge("listProjectTypeFiles");
    if (projectTypes.ok && Array.isArray(projectTypes.files)) {
      for (const item of projectTypes.files) {
        if (typeof item !== "string") continue;
        const relative = normalize(item);
        if (!relative.startsWith("node_modules/") || relative.split("/").includes("..")) continue;
        index.add(relative);
        let parent = relative;
        while (parent.includes("/")) {
          parent = parent.slice(0, parent.lastIndexOf("/"));
          directories.add(virtualName(parent));
        }
      }
    }

    const bundled = callBridge("listTypeFiles");
    if (bundled.ok && Array.isArray(bundled.files)) {
      for (const asset of bundled.files) {
        if (typeof asset !== "string" || asset.startsWith("/") || asset.split("/").includes("..")) continue;
        bundledFiles.add(asset);
        const virtual = asset.startsWith("node/")
          ? NODE_ROOT + "/" + asset.slice(5)
          : asset.startsWith("undici-types/")
            ? UNDICI_ROOT + "/" + asset.slice(13)
            : asset.startsWith("lib/")
              ? LIB_ROOT + "/" + asset.slice(4) : null;
        if (!virtual) continue;
        let parent = virtual;
        while (parent.includes("/")) {
          parent = parent.slice(0, parent.lastIndexOf("/"));
          directories.add(parent);
        }
      }
    }

    function readBundled(assetPath) {
      if (!bundledFiles.has(assetPath)) return undefined;
      const result = callBridge("readTypeFile", assetPath);
      return result.ok && typeof result.content === "string" ? result.content : undefined;
    }

    function readFile(fileName) {
      const name = normalize(fileName);
      if (name.startsWith(LIB_ROOT + "/")) return readBundled("lib/" + name.slice(LIB_ROOT.length + 1));
      if (name.startsWith(NODE_ROOT + "/")) return readBundled("node/" + name.slice(NODE_ROOT.length + 1));
      if (name.startsWith(UNDICI_ROOT + "/")) return readBundled("undici-types/" + name.slice(UNDICI_ROOT.length + 1));

      const relative = relativeName(name);
      if (!relative) return undefined;
      if (tabs.has(relative)) return tabs.get(relative);
      if (!index.has(relative)) return undefined;
      const result = callBridge("readFile", relative);
      return result.ok && typeof result.content === "string" ? result.content : undefined;
    }

    function directoryExists(directory) {
      const name = normalize(directory);
      if (directories.has(name)) return true;
      const prefix = name + "/";
      for (const file of index) if (virtualName(file).startsWith(prefix)) return true;
      for (const file of bundledFiles) {
        const virtual = file.startsWith("node/") ? NODE_ROOT + "/" + file.slice(5)
          : file.startsWith("undici-types/") ? UNDICI_ROOT + "/" + file.slice(13)
            : file.startsWith("lib/") ? LIB_ROOT + "/" + file.slice(4) : "";
        if (virtual.startsWith(prefix)) return true;
      }
      return false;
    }

    function getDirectories(directory) {
      const prefix = normalize(directory).replace(/\/$/, "") + "/";
      const results = new Set();
      const allFiles = [...index].map(virtualName);
      for (const asset of bundledFiles) {
        if (asset.startsWith("node/")) allFiles.push(NODE_ROOT + "/" + asset.slice(5));
        else if (asset.startsWith("undici-types/")) allFiles.push(UNDICI_ROOT + "/" + asset.slice(13));
        else if (asset.startsWith("lib/")) allFiles.push(LIB_ROOT + "/" + asset.slice(4));
      }
      for (const file of allFiles) {
        if (!file.startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash > 0) results.add(rest.slice(0, slash));
      }
      return [...results];
    }

    function readDirectory(directory, extensions, excludes, includes, depth) {
      const root = normalize(directory).replace(/\/$/, "") + "/";
      const rootRelative = root.startsWith(PROJECT_ROOT + "/")
        ? root.slice(PROJECT_ROOT.length + 1) : "";
      const allowed = Array.isArray(extensions) && extensions.length
        ? extensions.map((item) => String(item).toLowerCase()) : null;
      const includeMatchers = Array.isArray(includes) && includes.length
        ? includes.map((item) => globExpression(String(item).replace(PROJECT_ROOT + "/", "")))
        : [globExpression("**/*")];
      const excludeMatchers = [
        globExpression("**/node_modules/**"),
        globExpression("**/bower_components/**"),
        globExpression("**/jspm_packages/**"),
        ...(Array.isArray(excludes) ? excludes.map((item) =>
          globExpression(String(item).replace(PROJECT_ROOT + "/", ""))
        ) : [])
      ];
      const maxDepth = Number.isFinite(depth) ? depth : Infinity;
      const results = [];
      for (const relative of index) {
        if (rootRelative && !relative.startsWith(rootRelative)) continue;
        const tail = rootRelative ? relative.slice(rootRelative.length) : relative;
        if ((tail.match(/\//g) || []).length > maxDepth) continue;
        const full = virtualName(relative);
        if (allowed && !allowed.some((extension) => full.toLowerCase().endsWith(extension))) continue;
        if (!includeMatchers.some((matcher) => matcher.test(relative))) continue;
        if (excludeMatchers.some((matcher) => matcher.test(relative))) continue;
        results.push(full);
      }
      return results;
    }

    return { index, readFile, directoryExists, getDirectories, readDirectory };
  }

  function compile({ emit = true } = {}) {
    const fs = createFileSystem();
    const defaultOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      strict: true,
      skipLibCheck: true,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      noEmit: false,
      noEmitOnError: true,
      types: ["node"],
      typeRoots: [PROJECT_ROOT + "/node_modules/@types"],
      rootDir: PROJECT_ROOT,
      outDir: PROJECT_ROOT + "/dist"
    };

    const configPath = virtualName("tsconfig.json");
    let rootNames = [...fs.index]
      .filter((file) => sourceFile(file) && !file.startsWith("node_modules/") &&
        !file.startsWith("dist/") && !file.startsWith("build/"))
      .map(virtualName);
    let options = defaultOptions;
    let projectReferences;
    const configDiagnostics = [];
    const configText = fs.readFile(configPath);

    const parseHost = {
      useCaseSensitiveFileNames: true,
      readDirectory: fs.readDirectory,
      fileExists: (name) => fs.readFile(name) !== undefined,
      readFile: fs.readFile,
      directoryExists: fs.directoryExists,
      getDirectories: fs.getDirectories,
      getCurrentDirectory: () => PROJECT_ROOT,
      onUnRecoverableConfigFileDiagnostic: (item) => configDiagnostics.push(item)
    };

    if (configText !== undefined) {
      const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, parseHost);
      if (!parsed) {
        configDiagnostics.push(...[]);
      } else {
        configDiagnostics.push(...(parsed.errors || []));
        rootNames = parsed.fileNames;
        options = { ...defaultOptions, ...parsed.options };
        if (parsed.options.moduleResolution === undefined && parsed.options.module !== undefined) {
          if (parsed.options.module === ts.ModuleKind.Node16) {
            options.moduleResolution = ts.ModuleResolutionKind.Node16;
          } else if (parsed.options.module === ts.ModuleKind.NodeNext) {
            options.moduleResolution = ts.ModuleResolutionKind.NodeNext;
          } else {
            options.moduleResolution = ts.ModuleResolutionKind.Node10;
            options.ignoreDeprecations = options.ignoreDeprecations || "6.0";
          }
        }
        projectReferences = parsed.projectReferences;
        if (!options.rootDir) options.rootDir = PROJECT_ROOT;
        if (!options.outDir && options.noEmit !== true) options.outDir = PROJECT_ROOT + "/dist";
      }
    }
    lastConfig = { options, rootNames, projectReferences };

    const outputFiles = [];
    const host = ts.createCompilerHost(options, true);
    host.getCurrentDirectory = () => PROJECT_ROOT;
    host.getCanonicalFileName = (name) => normalize(name);
    host.useCaseSensitiveFileNames = () => true;
    host.getNewLine = () => "\n";
    host.fileExists = (name) => fs.readFile(name) !== undefined;
    host.readFile = fs.readFile;
    host.directoryExists = fs.directoryExists;
    host.getDirectories = fs.getDirectories;
    host.readDirectory = fs.readDirectory;
    host.realpath = normalize;
    host.getDefaultLibLocation = () => LIB_ROOT;
    host.getDefaultLibFileName = (compilerOptions) =>
      LIB_ROOT + "/" + ts.getDefaultLibFileName(compilerOptions);
    host.getSourceFile = (fileName, languageVersion, onError) => {
      const content = fs.readFile(fileName);
      if (content === undefined) {
        if (onError) onError("File not found: " + fileName);
        return undefined;
      }
      const name = fileName.toLowerCase();
      const kind = name.endsWith(".tsx") ? ts.ScriptKind.TSX
        : name.endsWith(".jsx") ? ts.ScriptKind.JSX
        : /\.(?:js|mjs|cjs)$/.test(name) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
      return ts.createSourceFile(fileName, content, languageVersion, true, kind);
    };
    host.writeFile = (fileName, content, _bom, _onError, sourceFiles) => {
      outputFiles.push({ fileName: normalize(fileName), content, sourceFiles: sourceFiles || [] });
    };

    onProgress?.({ phase: "create-program", files: rootNames.length });
    const program = ts.createProgram({ rootNames, options, host, projectReferences });
    lastProgram = program;

    const diagnostics = [
      ...configDiagnostics,
      ...program.getOptionsDiagnostics(),
      ...program.getGlobalDiagnostics(),
      ...program.getSyntacticDiagnostics(),
      ...program.getSemanticDiagnostics()
    ];
    const unique = new Map();
    for (const item of diagnostics) {
      const record = diagnosticRecord(item);
      const key = [record.file, record.line, record.column, record.code, record.message].join("|");
      unique.set(key, record);
    }
    const records = [...unique.values()];
    const errors = records.filter((item) => item.severity === "error");
    const warnings = records.filter((item) => item.severity === "warning");

    let emitSkipped = true;
    const written = [];
    let writeError = null;
    if (emit && errors.length === 0 && options.noEmit !== true) {
      onProgress?.({ phase: "emit", files: rootNames.length });
      const result = program.emit();
      emitSkipped = result.emitSkipped;
      for (const output of outputFiles) {
        const relative = relativeName(output.fileName);
        if (!relative || !relative.startsWith("dist/") ||
            relative.split("/").includes("..") || relative.startsWith("node_modules/")) {
          writeError = "Compiler output was outside the protected dist/ directory: " + output.fileName;
          break;
        }
        const saved = parse(bridge.saveFile(relative, output.content));
        if (!saved.ok) {
          writeError = saved.message || "Unable to write compiled output: " + relative;
          break;
        }
        written.push(relative);
      }
      if (result.emitSkipped && !writeError) writeError = "TypeScript skipped output generation.";
    }

    return {
      ok: errors.length === 0 && !writeError &&
        (!emit || options.noEmit === true || !emitSkipped),
      mode: emit ? "build" : "check",
      config: configText === undefined ? null : "tsconfig.json",
      compilerVersion: ts.version,
      files: rootNames.length,
      errors: errors.length + (writeError ? 1 : 0),
      warnings: warnings.length,
      emitSkipped,
      written,
      writeError,
      diagnostics: records
    };
  }

  return {
    compile,
    check: () => compile({ emit: false }),
    build: () => compile({ emit: true }),
    getProgram: () => lastProgram,
    getConfig: () => lastConfig,
    getCompilerVersion: () => ts.version
  };
}
