import * as ts from "typescript";

const PROJECT_ROOT = "/__ts_studio_project__";
const GLOBALS_FILE = PROJECT_ROOT + "/__node_globals__.d.ts";

const NODE_GLOBALS = [
  "interface Object { toString(): string; valueOf(): Object; }",
  "interface Function { apply(thisArg: any, argArray?: any): any; call(thisArg: any, ...args: any[]): any; bind(thisArg: any, ...args: any[]): any; }",
  "interface CallableFunction extends Function {}",
  "interface NewableFunction extends Function {}",
  "interface IArguments { length: number; callee: Function; [index: number]: any; }",
  "interface String { readonly length: number; charAt(pos: number): string; includes(search: string, pos?: number): boolean; startsWith(search: string, pos?: number): boolean; endsWith(search: string, pos?: number): boolean; slice(start?: number, end?: number): string; split(separator: string | RegExp): string[]; toLowerCase(): string; toUpperCase(): string; trim(): string; }",
  "interface Number { toFixed(digits?: number): string; toString(radix?: number): string; }",
  "interface Boolean {}",
  "interface RegExp { test(value: string): boolean; exec(value: string): any; }",
  "interface Array<T> { length: number; [index: number]: T; push(...items: T[]): number; pop(): T | undefined; map<U>(cb: (value: T, index: number, array: T[]) => U): U[]; filter(cb: (value: T, index: number, array: T[]) => unknown): T[]; find(cb: (value: T, index: number, array: T[]) => unknown): T | undefined; findIndex(cb: (value: T, index: number, array: T[]) => unknown): number; forEach(cb: (value: T, index: number, array: T[]) => void): void; includes(value: T): boolean; join(separator?: string): string; slice(start?: number, end?: number): T[]; sort(compare?: (a: T, b: T) => number): this; reverse(): T[]; concat(...items: T[]): T[]; }",
  "interface ReadonlyArray<T> { readonly length: number; readonly [index: number]: T; map<U>(cb: (value: T, index: number, array: readonly T[]) => U): U[]; filter(cb: (value: T, index: number, array: readonly T[]) => unknown): T[]; find(cb: (value: T, index: number, array: readonly T[]) => unknown): T | undefined; forEach(cb: (value: T, index: number, array: readonly T[]) => void): void; includes(value: T): boolean; join(separator?: string): string; }",
  "interface PromiseLike<T> { then<TResult1 = T, TResult2 = never>(ok?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null, fail?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2>; }",
  "interface Promise<T> extends PromiseLike<T> { catch<TResult = never>(fail?: ((reason: any) => TResult | PromiseLike<TResult>) | null): Promise<T | TResult>; finally(callback?: (() => void) | null): Promise<T>; }",
  "interface Iterable<T> { [Symbol.iterator](): Iterator<T>; }",
  "interface Iterator<T> { next(...args: any[]): IteratorResult<T>; }",
  "interface IteratorResult<T> { done?: boolean; value: T; }",
  "interface Map<K, V> { get(key: K): V | undefined; set(key: K, value: V): this; has(key: K): boolean; delete(key: K): boolean; readonly size: number; }",
  "interface Set<T> { add(value: T): this; has(value: T): boolean; delete(value: T): boolean; readonly size: number; }",
  "interface WeakMap<K extends object, V> { get(key: K): V | undefined; set(key: K, value: V): this; has(key: K): boolean; }",
  "interface WeakSet<T extends object> { add(value: T): this; has(value: T): boolean; }",
  "interface Error { name: string; message: string; stack?: string; }",
  "interface TypeError extends Error {} interface RangeError extends Error {} interface SyntaxError extends Error {}",
  "interface PropertyDescriptor { configurable?: boolean; enumerable?: boolean; value?: any; writable?: boolean; get?(): any; set?(value: any): void; }",
  "type PropertyKey = string | number | symbol;",
  "type ThisType<T> = {};",
  "type Partial<T> = { [P in keyof T]?: T[P]; };",
  "type Required<T> = { [P in keyof T]-?: T[P]; };",
  "type Readonly<T> = { readonly [P in keyof T]: T[P]; };",
  "type Pick<T, K extends keyof T> = { [P in K]: T[P]; };",
  "type Record<K extends keyof any, T> = { [P in K]: T; };",
  "type Exclude<T, U> = T extends U ? never : T;",
  "type Extract<T, U> = T extends U ? T : never;",
  "type Omit<T, K extends keyof any> = Pick<T, Exclude<keyof T, K>>;",
  "type NonNullable<T> = T & {};",
  "type Parameters<T extends (...args: any) => any> = T extends (...args: infer P) => any ? P : never;",
  "type ReturnType<T extends (...args: any) => any> = T extends (...args: any) => infer R ? R : any;",
  "type Awaited<T> = T extends PromiseLike<infer U> ? Awaited<U> : T;",
  "interface SymbolConstructor { readonly iterator: unique symbol; }",
  "declare var Symbol: SymbolConstructor;",
  "declare var console: any; declare var process: any; declare var Buffer: any;",
  "declare var __dirname: string; declare var __filename: string; declare var require: (name: string) => any;",
  "declare var module: any; declare var exports: any; declare var fetch: any; declare var URL: any;",
  "declare var URLSearchParams: any; declare var TextEncoder: any; declare var TextDecoder: any;",
  "declare var setTimeout: any; declare var setInterval: any; declare var clearTimeout: any; declare var clearInterval: any;",
  "declare var queueMicrotask: any; declare var globalThis: any; declare var JSON: any; declare var Math: any;",
  "declare var Date: any; declare var Object: any; declare var Array: any; declare var Promise: any;",
  "declare var Map: any; declare var Set: any; declare var Error: any; declare var TypeError: any;",
  "declare var RangeError: any; declare var RegExp: any;",
  "declare module 'node:*' { const value: any; export = value; }",
  "declare module 'node:fs' { const value: any; export = value; }",
  "declare module 'node:path' { const value: any; export = value; }",
  "declare module 'node:http' { const value: any; export = value; }",
  "declare module 'node:https' { const value: any; export = value; }",
  "declare module 'node:crypto' { const value: any; export = value; }",
  "declare module 'node:os' { const value: any; export = value; }",
  "declare module 'node:url' { const value: any; export = value; }",
  "declare module 'node:readline' { const value: any; export = value; }",
  "declare module 'node:events' { const value: any; export = value; }",
  "declare module 'node:stream' { const value: any; export = value; }",
  "declare module 'node:buffer' { const value: any; export = value; }",
  "declare module 'node:assert' { const value: any; export = value; }",
  "declare module 'node:util' { const value: any; export = value; }",
  "declare module 'node:worker_threads' { const value: any; export = value; }",
  "declare module 'node:net' { const value: any; export = value; }",
  "declare module 'node:tls' { const value: any; export = value; }",
  "declare module 'node:zlib' { const value: any; export = value; }"
].join("\n");

function parse(raw) {
  try { return JSON.parse(raw); } catch { return { ok: false }; }
}
function normalize(name) {
  return String(name || "").replace(/\\/g, "/").replace(/\/+/g, "/");
}
function isSource(name) {
  return /\.(?:[cm]?tsx?|jsx?|d\.ts)$/i.test(name);
}

export function createWorkspaceDiagnostics({ bridge, getOpenTabs, getActivePath, onStatus }) {
  const diskCache = new Map();
  const versions = new Map();
  const knownFiles = new Set();
  let revision = 0;

  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext ?? ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext ?? ts.ModuleResolutionKind.Node10,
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
    noLib: true,
    skipLibCheck: true,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    types: []
  };

  function relativeName(fileName) {
    const name = normalize(fileName);
    return name.startsWith(PROJECT_ROOT + "/") ? name.slice(PROJECT_ROOT.length + 1) : "";
  }
  function virtualName(relative) {
    return normalize(PROJECT_ROOT + "/" + relative);
  }
  function loadText(fileName) {
    const name = normalize(fileName);
    if (name === GLOBALS_FILE) return NODE_GLOBALS;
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

  function refreshFileNames() {
    knownFiles.clear();
    const result = parse(bridge.listFiles());
    if (result.ok && Array.isArray(result.files)) {
      for (const item of result.files) {
        if (item && !item.isDirectory && isSource(item.path)) knownFiles.add(virtualName(item.path));
      }
    }
    for (const tab of getOpenTabs()) {
      if (isSource(tab.path)) knownFiles.add(virtualName(tab.path));
    }
    knownFiles.add(GLOBALS_FILE);
  }

  function directoryExists(directory) {
    const name = normalize(directory).replace(/\/$/, "");
    if (name === PROJECT_ROOT) return true;
    const prefix = name + "/";
    for (const file of knownFiles) if (file.startsWith(prefix)) return true;
    return typeof loadText(prefix + "package.json") === "string";
  }

  const moduleHost = {
    fileExists: (fileName) => loadText(fileName) !== undefined,
    readFile: loadText,
    directoryExists,
    getDirectories: () => [],
    getCurrentDirectory: () => PROJECT_ROOT,
    realpath: normalize,
    useCaseSensitiveFileNames: true
  };

  const host = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...knownFiles],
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
    getDefaultLibFileName: () => GLOBALS_FILE,
    fileExists: moduleHost.fileExists,
    readFile: moduleHost.readFile,
    directoryExists: moduleHost.directoryExists,
    getDirectories: moduleHost.getDirectories,
    readDirectory: (directory) => [...knownFiles].filter((name) => name.startsWith(normalize(directory) + "/")),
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

  return (view) => {
    refreshFileNames();
    const activePath = getActivePath();
    if (!activePath || !isSource(activePath)) {
      onStatus?.({ errors: 0, warnings: 0 });
      return [];
    }

    const fileName = virtualName(activePath);
    const content = view.state.doc.toString();
    const tab = getOpenTabs().find((item) => item.path === activePath);
    if (tab) tab.content = content;
    diskCache.delete(fileName);

    const diagnostics = [
      ...service.getSyntacticDiagnostics(fileName),
      ...service.getSemanticDiagnostics(fileName),
      ...service.getSuggestionDiagnostics(fileName)
    ];
    const results = diagnostics
      .filter((item) => !item.file || normalize(item.file.fileName) === fileName)
      .map((item) => {
        const from = Math.max(0, Math.min(content.length, item.start ?? 0));
        const to = Math.max(from, Math.min(content.length, from + (item.length ?? 0)));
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
}
