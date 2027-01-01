import * as ts from "typescript";

const PROJECT_ROOT = "/__ts_studio_project__";
const TYPE_ROOT = PROJECT_ROOT + "/node_modules/@types";
const NODE_ROOT = TYPE_ROOT + "/node";
const UNDICI_ROOT = PROJECT_ROOT + "/node_modules/undici-types";
const LIB_ROOT = PROJECT_ROOT + "/__typescript_lib__";

function parse(raw) {
  try { return JSON.parse(raw); } catch { return { ok: false }; }
}
function normalize(name) {
  return String(name || "").replace(/\\/g, "/").replace(/\/+/g, "/");
}
function isSource(name) {
  return /\.(?:[cm]?tsx?|jsx?|d\.ts)$/i.test(name);
}
function assetPathFor(fileName) {
  const name = normalize(fileName);
  if (name.startsWith(NODE_ROOT + "/")) return "node/" + name.slice(NODE_ROOT.length + 1);
  if (name.startsWith(UNDICI_ROOT + "/")) return "undici-types/" + name.slice(UNDICI_ROOT.length + 1);
  if (name.startsWith(LIB_ROOT + "/")) return "lib/" + name.slice(LIB_ROOT.length + 1);
  return null;
}
function virtualPathForAsset(assetPath) {
  if (assetPath.startsWith("node/")) return NODE_ROOT + "/" + assetPath.slice(5);
  if (assetPath.startsWith("undici-types/")) return UNDICI_ROOT + "/" + assetPath.slice(13);
  if (assetPath.startsWith("lib/")) return LIB_ROOT + "/" + assetPath.slice(4);
  return null;
}

export function createWorkspaceDiagnostics({ bridge, getOpenTabs, getActivePath, onStatus }) {
  const diskCache = new Map();
  const typeCache = new Map();
  const versions = new Map();
  const knownFiles = new Set();
  const rootFiles = new Set();
  const metadataFiles = new Set();
  let typeAssetPaths = [];
  let typeAssetsLoaded = false;
  let projectTypePaths = [];
  let projectTypesLoadedAt = 0;
  let revision = 0;

  const options = {
    target: ts.ScriptTarget.ES2022,
    lib: ["es2022"],
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noImplicitAny: false,
    noUnusedLocals: true,
    noUnusedParameters: true,
    noFallthroughCasesInSwitch: true,
    allowJs: true,
    checkJs: false,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    noEmit: true,
    noLib: false,
    skipLibCheck: true,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    types: ["node"],
    typeRoots: [TYPE_ROOT]
  };

  function relativeName(fileName) {
    const name = normalize(fileName);
    return name.startsWith(PROJECT_ROOT + "/") ? name.slice(PROJECT_ROOT.length + 1) : "";
  }
  function virtualName(relative) {
    return normalize(PROJECT_ROOT + "/" + relative);
  }
  function loadTypeAsset(assetPath) {
    if (typeCache.has(assetPath)) return typeCache.get(assetPath);
    const result = parse(bridge.readTypeFile(assetPath));
    const content = result.ok && typeof result.content === "string" ? result.content : undefined;
    typeCache.set(assetPath, content);
    return content;
  }
  function loadText(fileName) {
    const name = normalize(fileName);
    const assetPath = assetPathFor(name);
    if (assetPath) return loadTypeAsset(assetPath);

    const relative = relativeName(name);
    if (!relative || relative.split("/").includes("..")) return undefined;
    const open = getOpenTabs().find((tab) => normalize(tab.path) === relative);
    if (open) return String(open.content ?? "");
    if (diskCache.has(name)) return diskCache.get(name);

    const result = parse(bridge.readFile(relative));
    if (!result.ok || typeof result.content !== "string") return undefined;
    diskCache.set(name, result.content);
    return result.content;
  }
  function loadTypeIndexes() {
    if (!typeAssetsLoaded) {
      typeAssetsLoaded = true;
      const result = parse(bridge.listTypeFiles());
      if (result.ok && Array.isArray(result.files)) {
        typeAssetPaths = result.files.filter((item) => typeof item === "string");
      }
    }

    if (Date.now() - projectTypesLoadedAt > 5000 && typeof bridge.listProjectTypeFiles === "function") {
      projectTypesLoadedAt = Date.now();
      const result = parse(bridge.listProjectTypeFiles());
      if (result.ok && Array.isArray(result.files)) {
        projectTypePaths = result.files.filter((item) => typeof item === "string");
      }
    }
  }
  function refreshFileNames() {
    loadTypeIndexes();
    knownFiles.clear();
    rootFiles.clear();
    metadataFiles.clear();

    const project = parse(bridge.listFiles());
    if (project.ok && Array.isArray(project.files)) {
      for (const item of project.files) {
        if (item && !item.isDirectory && isSource(item.path)) {
          const name = virtualName(item.path);
          knownFiles.add(name);
          rootFiles.add(name);
        }
      }
    }

    for (const tab of getOpenTabs()) {
      if (isSource(tab.path)) {
        const name = virtualName(tab.path);
        knownFiles.add(name);
        rootFiles.add(name);
      }
    }

    for (const relative of projectTypePaths) {
      const name = virtualName(relative);
      if (relative.endsWith(".d.ts")) {
        knownFiles.add(name);
        rootFiles.add(name);
      }
      if (relative.endsWith("package.json")) metadataFiles.add(name);
    }

    for (const assetPath of typeAssetPaths) {
      const name = virtualPathForAsset(assetPath);
      if (!name) continue;
      if (assetPath.endsWith(".d.ts")) knownFiles.add(name);
      if (assetPath.endsWith("package.json")) metadataFiles.add(name);
    }

    const nodeEntry = virtualName("node_modules/@types/node/index.d.ts");
    knownFiles.add(nodeEntry);
    rootFiles.add(nodeEntry);
  }
  function allKnownPaths() {
    return [...knownFiles, ...metadataFiles];
  }
  function directoryExists(directory) {
    const name = normalize(directory).replace(/\/$/, "");
    if (name === PROJECT_ROOT) return true;
    const prefix = name + "/";
    return allKnownPaths().some((file) => file.startsWith(prefix)) ||
      loadText(prefix + "package.json") !== undefined;
  }
  function getDirectories(directory) {
    const prefix = normalize(directory).replace(/\/$/, "") + "/";
    const directories = new Set();
    for (const file of allKnownPaths()) {
      if (!file.startsWith(prefix)) continue;
      const remainder = file.slice(prefix.length);
      const slash = remainder.indexOf("/");
      if (slash > 0) directories.add(remainder.slice(0, slash));
    }
    return [...directories];
  }

  const moduleHost = {
    fileExists: (fileName) => loadText(fileName) !== undefined,
    readFile: loadText,
    directoryExists,
    getDirectories,
    getCurrentDirectory: () => PROJECT_ROOT,
    realpath: normalize,
    useCaseSensitiveFileNames: true
  };
  const host = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...rootFiles],
    getScriptVersion(fileName) {
      const content = loadText(fileName);
      const previous = versions.get(fileName);
      if (!previous || previous.content !== content) {
        versions.set(fileName, { content, version: String(++revision) });
      }
      return versions.get(fileName).version;
    },
    getScriptSnapshot(fileName) {
      const content = loadText(fileName);
      return content === undefined ? undefined : ts.ScriptSnapshot.fromString(content);
    },
    getCurrentDirectory: () => PROJECT_ROOT,
    getDefaultLibFileName: () => LIB_ROOT + "/lib.es2022.d.ts",
    getDefaultLibLocation: () => LIB_ROOT,
    getTypeRoots: () => [TYPE_ROOT],
    fileExists: moduleHost.fileExists,
    readFile: moduleHost.readFile,
    directoryExists: moduleHost.directoryExists,
    getDirectories: moduleHost.getDirectories,
    readDirectory(directory) {
      const prefix = normalize(directory).replace(/\/$/, "") + "/";
      return allKnownPaths().filter((name) => name.startsWith(prefix));
    },
    realpath: moduleHost.realpath,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    resolveModuleNames(moduleNames, containingFile) {
      return moduleNames.map((name) =>
        ts.resolveModuleName(name, containingFile, options, moduleHost).resolvedModule
      );
    },
    getProjectVersion: () => String(revision)
  };

  const service = ts.createLanguageService(host, ts.createDocumentRegistry());

  function syncDocument(state) {
    refreshFileNames();
    const activePath = getActivePath();
    if (!activePath || !isSource(activePath)) return null;
    const fileName = virtualName(activePath);
    const content = state.doc.toString();
    const previousVersion = versions.get(fileName);
    if (!previousVersion || previousVersion.content !== content) {
      versions.set(fileName, {
        content,
        version: String(++revision)
      });
    }
    const tab = getOpenTabs().find((item) => item.path === activePath);
    if (tab) tab.content = content;
    diskCache.delete(fileName);
    return { activePath, fileName, content };
  }

  const lint = (view) => {
    const current = syncDocument(view.state);
    if (!current) {
      onStatus?.({ errors: 0, warnings: 0 });
      return [];
    }
    const diagnostics = [
      ...service.getSyntacticDiagnostics(current.fileName),
      ...service.getSemanticDiagnostics(current.fileName),
      ...service.getSuggestionDiagnostics(current.fileName)
    ];
    const results = diagnostics
      .filter((item) => !item.file || normalize(item.file.fileName) === current.fileName)
      .map((item) => {
        const from = Math.max(0, Math.min(current.content.length, item.start ?? 0));
        const to = Math.max(from, Math.min(current.content.length, from + (item.length ?? 0)));
        return {
          from,
          to,
          severity: item.code === 6133 || item.code === 6196 || item.code === 6192 || item.code === 6198
            ? "warning"
            : item.category === ts.DiagnosticCategory.Error
              ? "error"
              : item.category === ts.DiagnosticCategory.Warning
                ? "warning"
                : "info",
          message: ts.flattenDiagnosticMessageText(item.messageText, "\n"),
          source: "TypeScript TS" + item.code
        };
      });
    const errors = results.filter((item) => item.severity === "error").length;
    const warnings = results.length - errors;
    onStatus?.({ errors, warnings });
    return results;
  };

  function memberCompletionFromTypeChecker(current, context) {
    const beforeCursor = current.content.slice(0, context.pos);
    const match = /([A-Za-z_$][\w$]*)\.([A-Za-z_$]*)$/.exec(beforeCursor);
    if (!match) return null;

    try {
      const program = service.getProgram();
      const sourceFile = program?.getSourceFile(current.fileName);
      if (!program || !sourceFile) return null;

      const expressionName = match[1];
      const typedPrefix = match[2];
      const expressionStart = context.pos - match[0].length;
      let expressionNode = null;

      const findExpression = (node) => {
        if (
          node.kind === ts.SyntaxKind.Identifier &&
          node.text === expressionName &&
          node.getStart(sourceFile) === expressionStart
        ) {
          expressionNode = node;
          return;
        }
        ts.forEachChild(node, findExpression);
      };
      findExpression(sourceFile);
      if (!expressionNode) return null;

      const checker = program.getTypeChecker();
      const type = checker.getTypeAtLocation(expressionNode);
      const properties = checker.getPropertiesOfType(type);
      if (!properties.length) return null;

      const options = properties
        .filter((property) => property.getName().startsWith(typedPrefix))
        .slice(0, 120)
        .map((property) => {
          const declaration = property.valueDeclaration || property.declarations?.[0] || expressionNode;
          const propertyType = checker.getTypeOfSymbolAtLocation(property, declaration);
          const documentation = ts.displayPartsToString(property.getDocumentationComment(checker));
          return {
            label: property.getName(),
            type: property.flags & ts.SymbolFlags.Method ? "method" : "property",
            detail: checker.typeToString(propertyType, declaration, ts.TypeFormatFlags.NoTruncation),
            info: documentation,
            apply: property.getName()
          };
        });
      if (!options.length) return null;

      return {
        from: context.pos - typedPrefix.length,
        to: context.pos,
        options,
        validFor: /^[\w$]*$/
      };
    } catch {
      return null;
    }
  }

  lint.complete = (context) => {
    try {
      const current = syncDocument(context.state);
      if (!current) return null;
      const triggerCharacter = current.content[context.pos - 1] === "." ? "." : undefined;
      const info = service.getCompletionsAtPosition(current.fileName, context.pos, {
        triggerCharacter,
        includeCompletionsWithInsertText: true,
        includeCompletionsForModuleExports: true,
        includeCompletionsWithSnippetText: true
      });
      if (info?.entries?.length) {
        const word = context.matchBefore?.(/[\w$]*/);
        const replacement = info.optionalReplacementSpan;
        const from = replacement?.start ?? word?.from ?? context.pos;
        const to = replacement ? replacement.start + replacement.length : context.pos;
        return {
          from,
          to,
          options: info.entries.slice(0, 120).map((entry) => ({
            label: entry.name,
            type: entry.kind || "text",
            detail: [entry.kind, entry.source].filter(Boolean).join(" · "),
            apply: entry.insertText || entry.name
          })),
          validFor: /^[\w$]*$/
        };
      }
      return memberCompletionFromTypeChecker(current, context);
    } catch {
      return null;
    }
  };

  lint.hover = (view, position) => {
    try {
      const current = syncDocument(view.state);
      if (!current) return null;
      const info = service.getQuickInfoAtPosition(current.fileName, position);
      if (!info) return null;
      const signature = ts.displayPartsToString(info.displayParts);
      const documentation = ts.displayPartsToString(info.documentation || []);
      const tags = (info.tags || []).map((tag) =>
        (tag.name ? "@" + tag.name + " " : "") + ts.displayPartsToString(tag.text || [])
      ).filter(Boolean).join("\n");
      return {
        pos: info.textSpan.start,
        end: info.textSpan.start + info.textSpan.length,
        create() {
          const dom = document.createElement("div");
          dom.className = "cm-ts-hover";
          const heading = document.createElement("div");
          heading.className = "cm-ts-hover-signature";
          heading.textContent = signature;
          dom.append(heading);
          if (documentation || tags) {
            const detail = document.createElement("div");
            detail.className = "cm-ts-hover-documentation";
            detail.textContent = [documentation, tags].filter(Boolean).join("\n\n");
            dom.append(detail);
          }
          return { dom };
        }
      };
    } catch {
      return null;
    }
  };


  function projectLocation(fileName) {
    const relative = relativeName(fileName);
    if (!relative || relative.split("/").includes("..")) return null;
    return relative;
  }

  lint.definition = (view, position) => {
    try {
      const current = syncDocument(view.state);
      if (!current) return null;
      const definitions = service.getDefinitionAtPosition(current.fileName, position) ||
        service.getTypeDefinitionAtPosition(current.fileName, position) || [];
      for (const item of definitions) {
        const path = projectLocation(item.fileName);
        if (!path) continue;
        return {
          path,
          from: item.textSpan.start,
          to: item.textSpan.start + item.textSpan.length
        };
      }
      return null;
    } catch {
      return null;
    }
  };

  lint.references = (view, position) => {
    try {
      const current = syncDocument(view.state);
      if (!current) return [];
      const references = service.getReferencesAtPosition(current.fileName, position) || [];
      return references.map((item) => {
        const path = projectLocation(item.fileName);
        if (!path) return null;
        const content = loadText(item.fileName) || "";
        const start = item.textSpan.start;
        const before = content.slice(0, start);
        const line = (before.match(/\n/g) || []).length + 1;
        const lastLine = before.lastIndexOf("\n");
        return {
          path,
          line,
          column: start - lastLine,
          from: start,
          to: start + item.textSpan.length,
          isDefinition: !!item.isDefinition
        };
      }).filter(Boolean);
    } catch {
      return [];
    }
  };

  return lint;
}
