import "./styles.css";
import { lintGutter, linter } from "@codemirror/lint";
import { createWorkspaceDiagnostics } from "./diagnostics.js";
import { createProjectCompiler } from "./project-compiler.js";
import { createCommandHistory, tokenizeTerminalCommand } from "./terminal.js";

import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/fira-code/400.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/roboto-mono/400.css";
import "@fontsource/source-code-pro/400.css";
import "@fontsource/inconsolata/400.css";
import "@fontsource/space-mono/400.css";

import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  snippetCompletion
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import {
  bracketMatching,
  foldGutter,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  HighlightStyle
} from "@codemirror/language";
import { EditorState, Compartment } from "@codemirror/state";
import {
  EditorView,
  lineNumbers,
  highlightActiveLineGutter,
  keymap,
  highlightActiveLine,
  hoverTooltip
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

const bridge = window.AndroidBridge;
const fileList = document.querySelector("#file-list");
const tabsElement = document.querySelector("#tabs");
const fileLabel = document.querySelector("#current-file-label");
const saveStatus = document.querySelector("#save-status");
const toastElement = document.querySelector("#toast");
const sidebar = document.querySelector("#sidebar");
const explorerBackdrop = document.querySelector("#explorer-backdrop");
const settingsOverlay = document.querySelector("#settings-overlay");
const entryMenuOverlay = document.querySelector("#entry-menu-overlay");
const projectActionsOverlay = document.querySelector("#project-actions-overlay");
const projectActionsStatus = document.querySelector("#project-actions-status");
const outputPanel = document.querySelector("#output-panel");
const outputContent = document.querySelector("#output-content");
const outputStatus = document.querySelector("#output-status");
const runButton = document.querySelector("#run-button");
const stopButton = document.querySelector("#stop-button");
const debugButton = document.querySelector("#debug-button");
const debuggerControls = document.querySelector("#debugger-controls");
const debuggerStatus = document.querySelector("#debugger-status");
const debugPauseButton = document.querySelector("#debug-pause-button");
const debugContinueButton = document.querySelector("#debug-continue-button");
const debugStepOverButton = document.querySelector("#debug-step-over-button");
const debugStepIntoButton = document.querySelector("#debug-step-into-button");
const debugStepOutButton = document.querySelector("#debug-step-out-button");
const debugEvaluateButton = document.querySelector("#debug-evaluate-button");
const gitButton = document.querySelector("#git-button");
const gitOverlay = document.querySelector("#git-overlay");
const gitForm = document.querySelector("#git-form");
const gitStatusText = document.querySelector("#git-status-text");
const gitOperationSelect = document.querySelector("#git-operation");
const gitTokenInput = document.querySelector("#git-token");
const nodeBridge = window.NodeBridge;
const statusMessage = document.querySelector("#status-message");
const diagnosticsStatus = document.querySelector("#diagnostics-status");
const stdinForm = document.querySelector("#stdin-form");
const stdinInput = document.querySelector("#stdin-input");
const stdinEofButton = document.querySelector("#stdin-eof-button");
const stdinSendButton = document.querySelector("#stdin-send-button");
const terminalButton = document.querySelector("#terminal-button");
const historyUpButton = document.querySelector("#history-up-button");
const historyDownButton = document.querySelector("#history-down-button");
const backgroundButton = document.querySelector("#background-button");
const terminalHistory = createCommandHistory(getTerminalStorage());

const workspaceLinter = createWorkspaceDiagnostics({
  bridge,
  getOpenTabs: () => openTabs,
  getActivePath: () => activePath,
  onStatus: ({ errors, warnings }) => {
    if (!diagnosticsStatus) return;
    diagnosticsStatus.textContent = errors + " errors · " + warnings + " warnings";
    diagnosticsStatus.classList.toggle("has-errors", errors > 0);
    diagnosticsStatus.classList.toggle("has-warnings", warnings > 0);
  }
});

const projectCompiler = createProjectCompiler({
  bridge,
  getOpenTabs: () => openTabs,
  onProgress: ({ phase, files }) => {
    if (phase === "create-program") setOutputStatus("Checking " + files + " files");
    else if (phase === "emit") setOutputStatus("Emitting JavaScript");
  }
});

const themeCompartment = new Compartment();
const fontCompartment = new Compartment();
const wrapCompartment = new Compartment();

let editorView;
let openTabs = [];
let activePath = null;
let selectedEntryPath = "";
let selectedEntryIsDirectory = false;
let expandedFolders = new Set();
let currentMenuPath = "";
let currentMenuIsDirectory = false;
let isSwitchingTab = false;
let toastTimer;
let outputLineCount = 0;
let nodeEventCursor = 0;
let nodeRunActive = false;
let nodeTaskActive = false;
let nodeRuntimeReady = false;
let nodePollTimer = null;
let terminalCwd = "";
let backgroundModeEnabled = false;
let debuggerSession = null;
let debuggerSequence = 1;
const debuggerPending = new Map();
const breakpointStorageKey = "ts-studio-breakpoints-v1";
const breakpointsByFile = loadSavedBreakpoints();
const MAX_OUTPUT_LINES = 500;

function loadSavedBreakpoints() {
  try {
    const parsed = JSON.parse(localStorage.getItem(breakpointStorageKey) || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
    return new Map(Object.entries(parsed).map(([file, lines]) => [
      file,
      new Set(Array.isArray(lines) ? lines.filter((line) =>
        Number.isInteger(line) && line > 0 && line < 1000000
      ) : [])
    ]));
  } catch {
    return new Map();
  }
}

function saveBreakpoints() {
  try {
    const value = {};
    for (const [file, lines] of breakpointsByFile) {
      if (lines.size) value[file] = [...lines].sort((a, b) => a - b);
    }
    localStorage.setItem(breakpointStorageKey, JSON.stringify(value));
  } catch {
    showToast("Unable to persist breakpoints on this device.");
  }
}

function breakpointsFor(file) {
  if (!breakpointsByFile.has(file)) breakpointsByFile.set(file, new Set());
  return breakpointsByFile.get(file);
}

const defaultSettings = {
  theme: "midnight",
  font: "jetbrains",
  fontSize: 14,
  lineWrap: true
};

const fontFamilies = {
  jetbrains: '"JetBrains Mono", monospace',
  fira: '"Fira Code", monospace',
  "ibm-plex": '"IBM Plex Mono", monospace',
  roboto: '"Roboto Mono", monospace',
  "source-code": '"Source Code Pro", monospace',
  inconsolata: '"Inconsolata", monospace',
  space: '"Space Mono", monospace',
  system: 'ui-monospace, "SFMono-Regular", Consolas, monospace'
};

const themes = {
  midnight: {
    dark: true, app: "#111318", panel: "#171a21", editor: "#1e222b",
    text: "#e8eaf0", muted: "#929bad", accent: "#829aff",
    gutter: "#1a1e27", line: "#292f3b", selection: "#34476e",
    keyword: "#c792ea", string: "#c3e88d", number: "#f78c6c",
    comment: "#697386", variable: "#e8eaf0", function: "#82aaff",
    type: "#ffcb6b", property: "#f07178", cursor: "#c5d0ff"
  },
  "one-dark": {
    dark: true, app: "#21252b", panel: "#282c34", editor: "#282c34",
    text: "#abb2bf", muted: "#7f848e", accent: "#61afef",
    gutter: "#21252b", line: "#2c313a", selection: "#3e4451",
    keyword: "#c678dd", string: "#98c379", number: "#d19a66",
    comment: "#5c6370", variable: "#e06c75", function: "#61afef",
    type: "#e5c07b", property: "#e06c75", cursor: "#528bff"
  },
  dracula: {
    dark: true, app: "#191a21", panel: "#21222c", editor: "#282a36",
    text: "#f8f8f2", muted: "#9da0b2", accent: "#bd93f9",
    gutter: "#21222c", line: "#343746", selection: "#44475a",
    keyword: "#ff79c6", string: "#f1fa8c", number: "#bd93f9",
    comment: "#6272a4", variable: "#f8f8f2", function: "#50fa7b",
    type: "#8be9fd", property: "#ffb86c", cursor: "#f8f8f2"
  },
  nord: {
    dark: true, app: "#242933", panel: "#2e3440", editor: "#2e3440",
    text: "#d8dee9", muted: "#8f9aaa", accent: "#88c0d0",
    gutter: "#292f3b", line: "#3b4252", selection: "#434c5e",
    keyword: "#81a1c1", string: "#a3be8c", number: "#b48ead",
    comment: "#616e88", variable: "#d8dee9", function: "#88c0d0",
    type: "#8fbcbb", property: "#d08770", cursor: "#eceff4"
  },
  monokai: {
    dark: true, app: "#1b1c18", panel: "#22231e", editor: "#272822",
    text: "#f8f8f2", muted: "#a6a69c", accent: "#a6e22e",
    gutter: "#22231e", line: "#303129", selection: "#49483e",
    keyword: "#f92672", string: "#e6db74", number: "#ae81ff",
    comment: "#75715e", variable: "#f8f8f2", function: "#a6e22e",
    type: "#66d9ef", property: "#fd971f", cursor: "#f8f8f0"
  },
  "github-light": {
    dark: false, app: "#f4f6f8", panel: "#ffffff", editor: "#ffffff",
    text: "#24292f", muted: "#68717d", accent: "#0969da",
    gutter: "#f6f8fa", line: "#f6f8fa", selection: "#c8dafa",
    keyword: "#cf222e", string: "#0a3069", number: "#0550ae",
    comment: "#6e7781", variable: "#953800", function: "#8250df",
    type: "#0550ae", property: "#116329", cursor: "#24292f"
  },
  "solarized-light": {
    dark: false, app: "#eee8d5", panel: "#fdf6e3", editor: "#fdf6e3",
    text: "#586e75", muted: "#93a1a1", accent: "#268bd2",
    gutter: "#eee8d5", line: "#eee8d5", selection: "#eee8d5",
    keyword: "#859900", string: "#2aa198", number: "#d33682",
    comment: "#93a1a1", variable: "#586e75", function: "#268bd2",
    type: "#b58900", property: "#cb4b16", cursor: "#586e75"
  },
  "tokyo-night": {
    dark: true, app: "#16161e", panel: "#1a1b26", editor: "#1a1b26",
    text: "#c0caf5", muted: "#737aa2", accent: "#7aa2f7",
    gutter: "#16161e", line: "#202333", selection: "#283457",
    keyword: "#bb9af7", string: "#9ece6a", number: "#ff9e64",
    comment: "#565f89", variable: "#c0caf5", function: "#7aa2f7",
    type: "#2ac3de", property: "#7dcfff", cursor: "#c0caf5"
  }
};

let settings = loadSettings();

const keywordCompletions = [
  ["abstract", "TypeScript keyword"], ["any", "Top type"], ["as", "Type assertion"],
  ["asserts", "Assertion signature"], ["async", "Async function"], ["await", "Await expression"],
  ["bigint", "Primitive type"], ["boolean", "Primitive type"], ["break", "Control flow"],
  ["case", "Switch branch"], ["catch", "Error handling"], ["class", "Class declaration"],
  ["const", "Constant declaration"], ["constructor", "Class constructor"], ["continue", "Control flow"],
  ["debugger", "Debug statement"], ["declare", "Ambient declaration"], ["default", "Default export"],
  ["delete", "Delete property"], ["do", "Do-while loop"], ["else", "Conditional branch"],
  ["enum", "Enum declaration"], ["export", "Module export"], ["extends", "Inheritance"],
  ["false", "Boolean literal"], ["finally", "Error handling"], ["for", "For loop"],
  ["from", "Module source"], ["function", "Function declaration"], ["get", "Getter"],
  ["if", "Conditional"], ["implements", "Interface implementation"], ["import", "Module import"],
  ["in", "Property iteration"], ["infer", "Conditional type inference"], ["instanceof", "Type check"],
  ["interface", "Interface declaration"], ["is", "Type predicate"], ["keyof", "Type operator"],
  ["let", "Block-scoped declaration"], ["module", "Module declaration"], ["namespace", "Namespace"],
  ["never", "Bottom type"], ["new", "Object construction"], ["null", "Null literal"],
  ["number", "Primitive type"], ["object", "Object type"], ["of", "For-of iteration"],
  ["override", "Override modifier"], ["private", "Private member"], ["protected", "Protected member"],
  ["public", "Public member"], ["readonly", "Readonly modifier"], ["return", "Return statement"],
  ["satisfies", "Type validation operator"], ["set", "Setter"], ["static", "Static member"],
  ["string", "Primitive type"], ["super", "Parent class"], ["switch", "Switch statement"],
  ["symbol", "Primitive type"], ["this", "Current instance"], ["throw", "Throw error"],
  ["true", "Boolean literal"], ["try", "Error handling"], ["type", "Type alias"],
  ["typeof", "Type operator"], ["undefined", "Undefined value"], ["unique", "Unique symbol"],
  ["unknown", "Safe top type"], ["var", "Variable declaration"], ["void", "Void type"],
  ["while", "While loop"], ["yield", "Generator expression"]
].map(([label, detail]) => ({ label, type: "keyword", detail }));

const globalCompletions = [
  ["Array", "Built-in", "Array constructor and utilities"],
  ["ArrayBuffer", "Built-in", "Binary data buffer"],
  ["BigInt", "Built-in", "Big integer constructor"],
  ["Boolean", "Built-in", "Boolean constructor"],
  ["Date", "Built-in", "Date and time"],
  ["Error", "Built-in", "Error object"],
  ["Float32Array", "Built-in", "Typed array"],
  ["Float64Array", "Built-in", "Typed array"],
  ["Infinity", "Constant", "Positive infinity"],
  ["Int8Array", "Built-in", "Typed array"],
  ["Int16Array", "Built-in", "Typed array"],
  ["Int32Array", "Built-in", "Typed array"],
  ["JSON", "Built-in", "JSON utilities"],
  ["Map", "Built-in", "Key-value collection"],
  ["Math", "Built-in", "Mathematical functions"],
  ["NaN", "Constant", "Not a Number"],
  ["Number", "Built-in", "Number constructor"],
  ["Object", "Built-in", "Base object utilities"],
  ["Promise", "Built-in", "Asynchronous operation"],
  ["Proxy", "Built-in", "Object proxy"],
  ["RangeError", "Built-in", "Range error"],
  ["ReferenceError", "Built-in", "Reference error"],
  ["RegExp", "Built-in", "Regular expression"],
  ["Set", "Built-in", "Unique value collection"],
  ["String", "Built-in", "String constructor"],
  ["Symbol", "Built-in", "Unique symbol"],
  ["SyntaxError", "Built-in", "Syntax error"],
  ["TypeError", "Built-in", "Type error"],
  ["Uint8Array", "Built-in", "Typed array"],
  ["WeakMap", "Built-in", "Weak key-value collection"],
  ["WeakSet", "Built-in", "Weak collection"],
  ["console", "Global", "Console output"],
  ["decodeURI", "Global", "Decode a URI"],
  ["encodeURI", "Global", "Encode a URI"],
  ["fetch", "Web API", "Fetch a network resource"],
  ["globalThis", "Global", "Global object"],
  ["isFinite", "Global", "Check finite number"],
  ["isNaN", "Global", "Check NaN"],
  ["parseFloat", "Global", "Parse a floating-point number"],
  ["parseInt", "Global", "Parse an integer"],
  ["queueMicrotask", "Global", "Queue a microtask"],
  ["setInterval", "Timer", "Schedule repeated work"],
  ["setTimeout", "Timer", "Schedule delayed work"],
  ["clearInterval", "Timer", "Cancel a repeated timer"],
  ["clearTimeout", "Timer", "Cancel a delayed timer"],
  ["structuredClone", "Global", "Deep clone supported values"],
  ["undefined", "Constant", "Undefined value"]
].map(([label, type, detail]) => ({ label, type: "variable", detail }));

const typeCompletions = [
  "Array", "Awaited", "Capitalize", "ConstructorParameters", "Exclude",
  "Extract", "InstanceType", "Lowercase", "NonNullable", "Omit",
  "Parameters", "Partial", "Pick", "Record", "Readonly", "ReadonlyArray",
  "Required", "ReturnType", "ThisParameterType", "ThisType", "Uppercase"
].map((label) => ({ label, type: "type", detail: "TypeScript utility type" }));

const consoleMembers = [
  "assert", "clear", "count", "countReset", "debug", "dir", "error",
  "group", "groupCollapsed", "groupEnd", "info", "log", "table",
  "time", "timeEnd", "timeLog", "trace", "warn"
].map((label) => ({ label, type: "method", detail: "console." + label }));

const mathMembers = [
  "abs", "ceil", "floor", "max", "min", "pow", "random", "round",
  "sign", "sqrt", "trunc", "PI", "E", "LN2", "LOG10E"
].map((label) => ({ label, type: "method", detail: "Math." + label }));

const arrayMembers = [
  "at", "concat", "copyWithin", "entries", "every", "fill", "filter",
  "find", "findIndex", "findLast", "findLastIndex", "flat", "flatMap",
  "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf",
  "map", "pop", "push", "reduce", "reduceRight", "reverse", "shift",
  "slice", "some", "sort", "splice", "toReversed", "toSorted",
  "toSpliced", "unshift", "values"
].map((label) => ({ label, type: "method", detail: "Array." + label }));

const promiseMembers = [
  "all", "allSettled", "any", "race", "reject", "resolve", "then",
  "catch", "finally"
].map((label) => ({ label, type: "method", detail: "Promise." + label }));

const jsonMembers = ["parse", "stringify"]
  .map((label) => ({ label, type: "method", detail: "JSON." + label }));

const snippets = [
  snippetCompletion("console.log($" + "{value});", { label: "clg", detail: "console.log snippet", type: "text" }),
  snippetCompletion("function $" + "{name}($" + "{params}) {\n  $" + "{}\n}", { label: "fn", detail: "Function declaration", type: "text" }),
  snippetCompletion("const $" + "{name} = ($" + "{params}) => {\n  $" + "{}\n};", { label: "arrow", detail: "Arrow function", type: "text" }),
  snippetCompletion("interface $" + "{Name} {\n  $" + "{}\n}", { label: "interface", detail: "Interface declaration", type: "text" }),
  snippetCompletion("type $" + "{Name} = $" + "{Type};", { label: "type", detail: "Type alias", type: "text" }),
  snippetCompletion("class $" + "{Name} {\n  constructor() {\n    $" + "{}\n  }\n}", { label: "class", detail: "Class with constructor", type: "text" }),
  snippetCompletion("if ($" + "{condition}) {\n  $" + "{}\n}", { label: "if", detail: "If statement", type: "text" }),
  snippetCompletion("for (let i = 0; i < $" + "{count}; i++) {\n  $" + "{}\n}", { label: "for", detail: "For loop", type: "text" }),
  snippetCompletion("for (const $" + "{item} of $" + "{items}) {\n  $" + "{}\n}", { label: "forof", detail: "For...of loop", type: "text" }),
  snippetCompletion("try {\n  $" + "{}\n} catch (error) {\n  console.error(error);\n}", { label: "try", detail: "Try / catch", type: "text" }),
  snippetCompletion("async function $" + "{name}() {\n  $" + "{}\n}", { label: "async", detail: "Async function", type: "text" }),
  snippetCompletion("await Promise.all([\n  $" + "{}\n]);", { label: "pall", detail: "Promise.all", type: "text" }),
  snippetCompletion("export default $" + "{name};", { label: "exportdefault", detail: "Default export", type: "text" }),
  snippetCompletion("import { $" + "{name} } from \"$" + "{module}\";", { label: "imp", detail: "Named import", type: "text" }),
  snippetCompletion("describe(\"$" + "{name}\", () => {\n  it(\"$" + "{should}\", () => {\n    $" + "{}\n  });\n});", { label: "test", detail: "Test suite", type: "text" })
];

function loadSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem("ts-studio-settings") || "{}");
    return { ...defaultSettings, ...stored };
  } catch {
    return { ...defaultSettings };
  }
}

function saveSettings() {
  try {
    localStorage.setItem("ts-studio-settings", JSON.stringify(settings));
  } catch {
    showToast("Settings could not be saved on this device.");
  }
}

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastElement.classList.remove("visible"), 2400);
}

function parseBridgeResult(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return { ok: false, message: "The Android workspace returned an invalid response." };
  }
}

function activeTab() {
  return openTabs.find((tab) => tab.path === activePath) ?? null;
}

function updateSaveStatus(text) {
  saveStatus.textContent = text;
}

function parentPath(path) {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

function pathName(path) {
  return path.split("/").pop() || path;
}

function getWorkspaceItems() {
  if (!bridge) return [];
  const response = parseBridgeResult(bridge.listFiles());
  return response.ok && Array.isArray(response.files) ? response.files : [];
}

function renderTabs() {
  tabsElement.replaceChildren();

  for (const tab of openTabs) {
    const wrapper = document.createElement("div");
    wrapper.className = "tab" + (tab.path === activePath ? " active" : "");

    const openButton = document.createElement("button");
    openButton.className = "tab-open";
    openButton.setAttribute("role", "tab");
    openButton.setAttribute("aria-selected", String(tab.path === activePath));

    const name = document.createElement("span");
    name.className = "tab-name";
    name.textContent = pathName(tab.path);

    const dirty = document.createElement("span");
    dirty.className = "tab-dirty";
    dirty.textContent = tab.dirty ? "●" : "";

    openButton.append(name, dirty);
    openButton.addEventListener("click", () => activateTab(tab.path));

    const closeButton = document.createElement("button");
    closeButton.className = "tab-close";
    closeButton.type = "button";
    closeButton.textContent = "×";
    closeButton.title = "Close " + pathName(tab.path);
    closeButton.setAttribute("aria-label", "Close " + pathName(tab.path));
    closeButton.addEventListener("click", (event) => {
      event.stopPropagation();
      closeTab(tab.path);
    });

    wrapper.append(openButton, closeButton);
    tabsElement.append(wrapper);
  }
  syncRunAvailability();
}

function setExplorerOpen(open) {
  const mobile = window.matchMedia("(max-width: 700px)").matches;
  if (mobile) {
    sidebar.classList.toggle("mobile-open", open);
    explorerBackdrop.classList.toggle("visible", open);
  } else {
    sidebar.classList.toggle("sidebar-hidden", !open);
  }
}

function fileIcon(name) {
  const extension = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const icons = {
    js: "JS", mjs: "JS", cjs: "JS", json: "{}", html: "H",
    css: "#", md: "M", txt: "T", svg: "◇"
  };
  return icons[extension] || "·";
}

function renderTree() {
  if (!bridge || !fileList) return;

  const items = getWorkspaceItems();
  fileList.replaceChildren();

  const totalFiles = items.filter((item) => !item.isDirectory).length;
  const totalFolders = items.filter((item) => item.isDirectory).length;
  document.querySelector("#file-count").textContent =
    totalFiles + " files · " + totalFolders + " folders";

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty-files";
    empty.textContent = "This project is empty. Create a file or folder to get started.";
    fileList.append(empty);
    return;
  }

  const childrenByParent = new Map();
  for (const item of items) {
    const parent = parentPath(item.path);
    if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
    childrenByParent.get(parent).push(item);
  }

  for (const children of childrenByParent.values()) {
    children.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  for (const item of items) {
    if (item.isDirectory && parentPath(item.path) === "" && !expandedFolders.has(item.path)) {
      expandedFolders.add(item.path);
    }
  }

  function appendChildren(parent, depth) {
    const children = childrenByParent.get(parent) || [];

    for (const item of children) {
      const row = document.createElement("div");
      row.className = "tree-row" +
        (item.path === selectedEntryPath ? " selected" : "") +
        (item.path === activePath ? " active-file" : "");
      row.style.setProperty("--tree-depth", String(depth));

      const mainButton = document.createElement("button");
      mainButton.className = "tree-main";
      mainButton.type = "button";
      mainButton.title = item.path;

      const arrow = document.createElement("span");
      arrow.className = "tree-arrow";
      arrow.textContent = item.isDirectory
        ? (expandedFolders.has(item.path) ? "▾" : "▸")
        : "";

      const icon = document.createElement("span");
      icon.className = "tree-icon " + (item.isDirectory ? "folder" : "file");
      icon.textContent = item.isDirectory
        ? (expandedFolders.has(item.path) ? "📂" : "📁")
        : (/\.(ts|tsx|mts|cts)$/i.test(item.name) ? "TS" : fileIcon(item.name));

      const label = document.createElement("span");
      label.className = "tree-label";
      label.textContent = item.name;

      mainButton.append(arrow, icon, label);
      mainButton.addEventListener("click", () => {
        selectedEntryPath = item.path;
        selectedEntryIsDirectory = item.isDirectory;
        if (item.isDirectory) {
          if (expandedFolders.has(item.path)) expandedFolders.delete(item.path);
          else expandedFolders.add(item.path);
          renderTree();
        } else {
          openFile(item.path);
          renderTree();
          if (window.matchMedia("(max-width: 700px)").matches) setExplorerOpen(false);
        }
      });

      const actionButton = document.createElement("button");
      actionButton.className = "tree-more";
      actionButton.type = "button";
      actionButton.textContent = "⋯";
      actionButton.title = "More actions";
      actionButton.setAttribute("aria-label", "More actions for " + item.name);
      actionButton.addEventListener("click", (event) => {
        event.stopPropagation();
        selectedEntryPath = item.path;
        selectedEntryIsDirectory = item.isDirectory;
        showEntryMenu(item.path, item.isDirectory);
      });

      row.append(mainButton, actionButton);
      fileList.append(row);

      if (item.isDirectory && expandedFolders.has(item.path)) {
        appendChildren(item.path, depth + 1);
      }
    }
  }

  appendChildren("", 0);
}

function activateTab(path) {
  const tab = openTabs.find((item) => item.path === path);
  if (!tab) return;

  activePath = path;
  selectedEntryPath = path;
  selectedEntryIsDirectory = false;
  isSwitchingTab = true;
  editorView.dispatch({
    changes: { from: 0, to: editorView.state.doc.length, insert: tab.content }
  });
  isSwitchingTab = false;

  fileLabel.textContent = path;
  renderTabs();
  renderTree();
  updateSaveStatus(tab.dirty ? "Unsaved changes" : "Saved");
  updateCursorPosition();
}

function openFile(path) {
  const existing = openTabs.find((tab) => tab.path === path);
  if (existing) {
    activateTab(path);
    return;
  }

  if (!bridge) {
    showToast("The Android workspace is unavailable.");
    return;
  }

  const result = parseBridgeResult(bridge.readFile(path));
  if (!result.ok) {
    showToast(result.message || "Unable to open file.");
    return;
  }

  openTabs.push({ path, content: result.content ?? "", dirty: false });
  activateTab(path);
}

function saveTab(tab, silent = false) {
  if (!tab || !bridge) return false;

  if (tab.path === activePath) {
    tab.content = editorView.state.doc.toString();
  }

  const result = parseBridgeResult(bridge.saveFile(tab.path, tab.content));
  if (!result.ok) {
    if (!silent) showToast(result.message || "Unable to save file.");
    return false;
  }

  tab.dirty = false;
  return true;
}

function saveActiveFile() {
  const tab = activeTab();
  if (!tab) {
    showToast("Open a file before saving.");
    return;
  }

  if (!saveTab(tab)) {
    updateSaveStatus("Save failed");
    return;
  }

  renderTabs();
  updateSaveStatus("Saved");
  showToast("File saved.");
}

function closeTab(path, force = false) {
  const index = openTabs.findIndex((tab) => tab.path === path);
  if (index < 0) return;

  const tab = openTabs[index];
  if (tab.dirty && !force) {
    const discard = window.confirm(
      "Discard unsaved changes to " + pathName(tab.path) + "?"
    );
    if (!discard) return;
  }

  openTabs.splice(index, 1);

  if (activePath === path) {
    const next = openTabs[Math.min(index, openTabs.length - 1)];
    activePath = null;

    if (next) {
      activateTab(next.path);
    } else {
      isSwitchingTab = true;
      editorView.dispatch({
        changes: { from: 0, to: editorView.state.doc.length, insert: "" }
      });
      isSwitchingTab = false;
      fileLabel.textContent = "No file open";
      updateSaveStatus("Ready");
      updateCursorPosition();
    }
  }

  renderTabs();
  renderTree();
}

function closeAllTabsForPath(path) {
  const affected = openTabs.filter((tab) =>
    tab.path === path || tab.path.startsWith(path + "/")
  );
  for (const tab of affected) closeTab(tab.path, true);
}

function createNewFile() {
  if (!bridge) return;

  const base = selectedEntryPath
    ? (selectedEntryIsDirectory ? selectedEntryPath : parentPath(selectedEntryPath))
    : "";
  const suggested = (base ? base + "/" : "") + "new-file.ts";
  const path = window.prompt("Enter the new file path", suggested);
  if (path === null) return;

  const cleanPath = path.trim();
  if (!cleanPath) {
    showToast("A file path is required.");
    return;
  }

  const result = parseBridgeResult(bridge.createFile(cleanPath));
  if (!result.ok) {
    showToast(result.message || "Unable to create file.");
    return;
  }

  renderTree();
  openFile(cleanPath);
  showToast("File created.");
}

function createNewFolder() {
  if (!bridge) return;

  const base = selectedEntryPath
    ? (selectedEntryIsDirectory ? selectedEntryPath : parentPath(selectedEntryPath))
    : "";
  const suggested = (base ? base + "/" : "") + "new-folder";
  const path = window.prompt("Enter the new folder path", suggested);
  if (path === null) return;

  const cleanPath = path.trim();
  if (!cleanPath) {
    showToast("A folder path is required.");
    return;
  }

  const result = parseBridgeResult(bridge.createDirectory(cleanPath));
  if (!result.ok) {
    showToast(result.message || "Unable to create folder.");
    return;
  }

  expandedFolders.add(parentPath(cleanPath));
  expandedFolders.add(cleanPath);
  selectedEntryPath = cleanPath;
  selectedEntryIsDirectory = true;
  renderTree();
  showToast("Folder created.");
}

function showEntryMenu(path, isDirectory) {
  currentMenuPath = path;
  currentMenuIsDirectory = isDirectory;
  document.querySelector("#entry-menu-path").textContent = path;
  document.querySelector("#entry-menu-title").textContent =
    isDirectory ? "Folder Actions" : "File Actions";
  entryMenuOverlay.classList.add("visible");
  entryMenuOverlay.setAttribute("aria-hidden", "false");
}

function closeEntryMenu() {
  entryMenuOverlay.classList.remove("visible");
  entryMenuOverlay.setAttribute("aria-hidden", "true");
  currentMenuPath = "";
}

function renameCurrentEntry() {
  const oldPath = currentMenuPath;
  const isDirectory = currentMenuIsDirectory;
  if (!oldPath || !bridge) return;

  const newPath = window.prompt("Enter the new path or name", oldPath);
  if (newPath === null) return;

  const cleanPath = newPath.trim();
  if (!cleanPath || cleanPath === oldPath) {
    closeEntryMenu();
    return;
  }

  const result = parseBridgeResult(bridge.renameEntry(oldPath, cleanPath));
  if (!result.ok) {
    showToast(result.message || "Unable to rename item.");
    return;
  }

  const affectedTabs = openTabs.filter((tab) =>
    tab.path === oldPath || (isDirectory && tab.path.startsWith(oldPath + "/"))
  );

  for (const tab of affectedTabs) {
    const suffix = tab.path.slice(oldPath.length);
    tab.path = cleanPath + suffix;
  }

  if (selectedEntryPath === oldPath || selectedEntryPath.startsWith(oldPath + "/")) {
    selectedEntryPath = cleanPath + selectedEntryPath.slice(oldPath.length);
  }

  if (activePath === oldPath || (isDirectory && activePath?.startsWith(oldPath + "/"))) {
    activePath = cleanPath + activePath.slice(oldPath.length);
    fileLabel.textContent = activePath;
  }

  closeEntryMenu();
  renderTabs();
  renderTree();
  showToast("Item renamed.");
}

function deleteCurrentEntry() {
  const path = currentMenuPath;
  const isDirectory = currentMenuIsDirectory;
  if (!path || !bridge) return;

  const description = isDirectory ? "folder and all its contents" : "file";
  const discardWarning = openTabs.some((tab) =>
    tab.path === path || (isDirectory && tab.path.startsWith(path + "/"))
  ) ? "\nOpen tabs inside it will be closed and unsaved changes will be discarded." : "";

  const confirmed = window.confirm(
    "Delete this " + description + "?\n" + path + discardWarning
  );
  if (!confirmed) return;

  const result = parseBridgeResult(bridge.deleteEntry(path));
  if (!result.ok) {
    showToast(result.message || "Unable to delete item.");
    return;
  }

  closeAllTabsForPath(path);
  if (selectedEntryPath === path || selectedEntryPath.startsWith(path + "/")) {
    selectedEntryPath = "";
    selectedEntryIsDirectory = false;
  }
  expandedFolders.delete(path);
  closeEntryMenu();
  renderTree();
  showToast("Item deleted.");
}


function getTerminalStorage() {
  try { return window.localStorage; } catch { return null; }
}

function openOutputPanel() {
  outputPanel.hidden = false;
  outputPanel.scrollIntoView?.({ block: "nearest" });
}

function openTerminal() {
  openOutputPanel();
  stdinInput.focus();
}

function resizeTerminalInput() {
  stdinInput.style.height = "auto";
  stdinInput.style.height = Math.min(stdinInput.scrollHeight, 120) + "px";
}

function setTerminalInput(value) {
  stdinInput.value = String(value ?? "");
  resizeTerminalInput();
  stdinInput.focus();
  stdinInput.setSelectionRange(stdinInput.value.length, stdinInput.value.length);
}

function navigateTerminalHistory(direction) {
  const value = direction < 0
    ? terminalHistory.previous(stdinInput.value)
    : terminalHistory.next();
  setTerminalInput(value);
}

function showTerminalError(message) {
  appendOutput("error", message);
}

function resolveTerminalPath(value) {
  const input = String(value || "");
  const source = input.startsWith("/")
    ? input.slice(1)
    : [terminalCwd, input].filter(Boolean).join("/");
  const parts = [];
  for (const part of source.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) throw new Error("The path cannot go above the project root.");
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

function terminalList(path = terminalCwd) {
  const entries = getWorkspaceItems()
    .filter((item) => parentPath(item.path) === path)
    .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
  if (!entries.length) {
    appendOutput("info", "Directory is empty.");
    return;
  }
  appendOutput("log", entries.map((item) => item.name + (item.isDirectory ? "/" : "")).join("\n"));
}

function queueTerminalRun(entry, args = []) {
  if (!entry || !supportedNodeFile(entry)) {
    showTerminalError("Usage: run [file.js|file.ts]. Supported: .js, .cjs, .mjs, .ts, .cts, .mts.");
    return;
  }
  if (nodeTaskActive) {
    showTerminalError("Another Node.js task is already running.");
    return;
  }
  const tab = openTabs.find((item) => item.path === entry);
  if (tab?.dirty) {
    if (!saveTab(tab, true)) {
      showTerminalError("Save the current file before running it.");
      return;
    }
    renderTabs();
  }
  setOutputStatus("Starting Node.js");
  appendOutput("system", "Starting " + entry + "...");
  sendNodeCommand({ action: "run", entry, args });
}

function queueTerminalNpm(args) {
  const operation = String(args.shift() || "run").toLowerCase();
  if (!["install", "uninstall", "list", "run", "start"].includes(operation)) {
    showTerminalError("Supported npm operations: install, uninstall, list, run, start.");
    return;
  }
  if (nodeTaskActive) {
    showTerminalError("Stop the running project before changing npm packages.");
    return;
  }
  sendNodeCommand({ action: "npm", operation, packages: args });
}


function openGitPanel() {
  if (!gitOverlay) return;
  gitOverlay.classList.add("visible");
  gitOverlay.setAttribute("aria-hidden", "false");
  if (gitStatusText) gitStatusText.textContent = "Git runs locally inside this project's workspace.";
}
function closeGitPanel() {
  if (!gitOverlay) return;
  gitOverlay.classList.remove("visible");
  gitOverlay.setAttribute("aria-hidden", "true");
}
function displayGitResult(operation, result) {
  if (operation === "status" || result?.status?.files) {
    const status = result.status || result;
    appendOutput("success", "Branch: " + (status.branch || "(unknown)"));
    const counts = status.counts || {};
    appendOutput("info", "Staged " + (counts.staged || 0) +
      " · Unstaged " + (counts.unstaged || 0) +
      " · Untracked " + (counts.untracked || 0) +
      " · Deleted " + (counts.deleted || 0));
    for (const file of (status.files || [])) {
      appendOutput(file.staged ? "success" : "log",
        (file.staged ? "● " : "○ ") + file.state + "  " + file.path);
    }
    if ((status.total || 0) > (status.files || []).length) {
      appendOutput("info", "Showing " + status.files.length + " of " + status.total + " changed files.");
    }
  } else if (operation === "log" && Array.isArray(result)) {
    if (!result.length) appendOutput("info", "No commits yet.");
    for (const item of result) {
      const date = item.timestamp ? new Date(item.timestamp * 1000).toLocaleString() : "";
      appendOutput("success", String(item.oid || "").slice(0, 10) + "  " + (item.message || "").split("\n")[0]);
      appendOutput("system", "  " + (item.author?.name || "Unknown") + (date ? " · " + date : ""));
    }
  } else if (operation === "branches") {
    appendOutput("success", "Current branch: " + (result.current || "(detached HEAD)"));
    for (const name of result.branches || []) {
      appendOutput(name === result.current ? "success" : "log",
        (name === result.current ? "* " : "  ") + name);
    }
  } else if (operation === "remote_list" && Array.isArray(result)) {
    if (!result.length) appendOutput("info", "No remotes configured.");
    for (const item of result) appendOutput("log", item.remote + "  " + item.url);
  } else {
    const summary = result?.message || result?.oid || JSON.stringify(result);
    appendOutput("success", String(summary || "Git operation completed."));
    if (result?.oid) appendOutput("system", "Commit: " + result.oid);
    if (result?.directory) appendOutput("system", "Folder: " + result.directory);
  }
}

function runGitOperation(event) {
  event?.preventDefault?.();
  if (nodeTaskActive) {
    showToast("Stop the current Node.js, npm or Git task first.");
    return;
  }
  const operation = String(gitOperationSelect?.value || "status");
  const directory = document.querySelector("#git-directory").value.trim() || ".";
  const folder = document.querySelector("#git-folder").value.trim() || "repository";
  const command = {
    action: "git",
    operation,
    directory,
    folder,
    url: document.querySelector("#git-url").value.trim(),
    remote: document.querySelector("#git-remote").value.trim() || "origin",
    branch: document.querySelector("#git-branch").value.trim(),
    createBranch: document.querySelector("#git-create-branch").checked,
    message: document.querySelector("#git-commit-message").value,
    authorName: document.querySelector("#git-author-name").value.trim(),
    authorEmail: document.querySelector("#git-author-email").value.trim(),
    username: document.querySelector("#git-username").value.trim(),
    token: gitTokenInput.value
  };
  if (["clone", "remote_add", "fetch", "pull", "push"].includes(operation) &&
      !command.url && ["clone", "remote_add"].includes(operation)) {
    showToast("Enter an HTTPS repository URL.");
    return;
  }
  if (operation === "commit" && (!command.message.trim() || !command.authorName || !command.authorEmail)) {
    showToast("Commit requires a message, author name and author email.");
    return;
  }
  if (operation === "pull" && (!command.authorName || !command.authorEmail)) {
    showToast("Pull needs author name and email for merge metadata.");
    return;
  }

  openOutputPanel();
  outputContent.replaceChildren();
  outputLineCount = 0;
  appendOutput("system", "Git " + operation + " queued · /" + directory);
  setOutputStatus("Git " + operation);
  closeGitPanel();
  const sent = sendNodeCommand(command);
  // Access tokens are intentionally one-shot and never retained in local storage or project config.
  if (gitTokenInput) gitTokenInput.value = "";
  if (!sent) setOutputStatus("Git request failed");
}

window.tsStudioGitMessage = (message, success) => {
  if (gitStatusText) gitStatusText.textContent = String(message || "");
  if (!success && gitOverlay?.classList.contains("visible")) gitStatusText.textContent = "Git operation failed. See the Terminal.";
  showToast(String(message || (success ? "Git operation completed." : "Git operation failed.")));
};

function executeTerminalCommand(source) {
  let parts;
  try { parts = tokenizeTerminalCommand(source); }
  catch (error) { showTerminalError(error.message); return; }
  if (!parts.length) return;

  const command = parts.shift().toLowerCase();
  try {
    switch (command) {
      case "help":
        appendOutput("info",
          "TS Studio terminal commands:\n" +
          "  help                 Show this help\n" +
          "  pwd                  Show the project path\n" +
          "  ls [folder]          List project files\n" +
          "  cd [folder]          Change project directory\n" +
          "  cat <file>           Print a text file\n" +
          "  run [file] [args]    Run a Node.js project file\n" +
          "  stop                 Stop the running program\n" +
          "  npm <operation>      install, uninstall, list, run, start\n" +
          "  git status | init    Check or initialize the project Git repository\n" +
          "  clear                Clear terminal output\n" +
          "While a program is running, input is sent to process.stdin.\n" +
          "Use :stop, :clear or :help to control the terminal during execution.\n" +
          "This is a project terminal, not a POSIX shell; pipes and child_process are not available."
        );
        break;
      case "clear":
        clearOutput();
        break;
      case "pwd":
        appendOutput("log", "/" + terminalCwd);
        break;
      case "ls": {
        const target = parts[0] ? resolveTerminalPath(parts[0]) : terminalCwd;
        terminalList(target);
        break;
      }
      case "cd": {
        const target = parts[0] ? resolveTerminalPath(parts[0]) : "";
        if (target && !getWorkspaceItems().some((item) => item.path === target && item.isDirectory)) {
          throw new Error("Directory not found: " + target);
        }
        terminalCwd = target;
        appendOutput("info", "Working directory: /" + terminalCwd);
        break;
      }
      case "cat": {
        if (!parts[0]) throw new Error("Usage: cat <file>");
        const target = resolveTerminalPath(parts[0]);
        const result = parseBridgeResult(bridge.readFile(target));
        if (!result.ok) throw new Error(result.message || "Unable to read " + target);
        appendOutput("log", result.content || "");
        break;
      }
      case "run": {
        const target = parts[0] ? resolveTerminalPath(parts.shift()) : activeTab()?.path;
        if (!target) throw new Error("Open a file or provide a path: run server.js");
        queueTerminalRun(target, parts);
        break;
      }
      case "stop":
        if (nodeRunActive) stopExecution();
        else appendOutput("info", "No Node.js project is running.");
        break;
      case "npm":
        queueTerminalNpm(parts);
        break;
      case "git":
        if (parts[0] === "status") sendNodeCommand({ action: "git", operation: "status" });
        else if (parts[0] === "init") sendNodeCommand({ action: "git", operation: "init" });
        else showTerminalError("Use the Git panel for stage, commit, branch and remote operations.");
        break;
      case "background":
        toggleBackgroundMode(parts[0] !== "off");
        break;
      default:
        throw new Error("Unknown command: " + command + ". Type help to see supported commands.");
    }
  } catch (error) {
    showTerminalError(error.message || String(error));
  }
}

function setBackgroundButtonState(enabled) {
  backgroundModeEnabled = enabled;
  backgroundButton.textContent = enabled ? "Background ON" : "Background";
  backgroundButton.setAttribute("aria-pressed", String(enabled));
  backgroundButton.classList.toggle("is-active", enabled);
}

function toggleBackgroundMode(enabled = !backgroundModeEnabled) {
  if (enabled && !nodeRunActive) {
    showTerminalError("Start a Node.js program before enabling background mode.");
    return;
  }
  if (!nodeBridge || typeof nodeBridge.setBackgroundMode !== "function") {
    showTerminalError("Android foreground-service support is unavailable in this build.");
    return;
  }
  const result = parseNodeBridge(nodeBridge.setBackgroundMode(Boolean(enabled)));
  if (!result.ok) {
    showTerminalError(result.message || "Unable to change background mode.");
    return;
  }
  setBackgroundButtonState(Boolean(enabled));
  appendOutput("system", enabled
    ? "Foreground service requested. Keep its notification visible while the backend runs."
    : "Foreground service stopped. The project process was not stopped.");
}

function clearOutput() {
  outputLineCount = 0;
  outputContent.replaceChildren();
  const empty = document.createElement("div");
  empty.className = "output-empty";
  empty.textContent = "Output cleared.";
  outputContent.append(empty);
}


function updateBreakpointGutter() {
  if (!editorView || !activePath) return;
  const lines = breakpointsFor(activePath);
  for (const marker of editorView.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement")) {
    const number = Number.parseInt(marker.textContent.trim(), 10);
    const enabled = Number.isInteger(number) && lines.has(number);
    marker.classList.toggle("cm-debug-breakpoint", enabled);
    marker.setAttribute("aria-label", enabled ? "Remove breakpoint at line " + number : "Toggle breakpoint at line " + number);
    marker.title = enabled ? "Breakpoint · line " + number : "Add breakpoint · line " + number;
  }
}

function debuggerFileUrl(relativePath) {
  if (!debuggerSession?.rootUrl) return null;
  try {
    const encoded = String(relativePath).split("/").map(encodeURIComponent).join("/");
    return new URL(encoded, debuggerSession.rootUrl).href;
  } catch {
    return null;
  }
}

function toggleBreakpoint(file, line) {
  const lines = breakpointsFor(file);
  if (lines.has(line)) {
    lines.delete(line);
    const id = debuggerSession?.breakpointIds?.get(file + ":" + line);
    if (id && debuggerSession.connected) {
      sendDebuggerCommand("Debugger.removeBreakpoint", { breakpointId: id }).catch(() => {});
      debuggerSession.breakpointIds.delete(file + ":" + line);
    }
  } else {
    lines.add(line);
    if (debuggerSession?.connected && debuggerSession.initialized) {
      installBreakpoint(file, line).catch((error) =>
        appendOutput("error", "Breakpoint failed: " + error.message)
      );
    }
  }
  if (!lines.size) breakpointsByFile.delete(file);
  saveBreakpoints();
  updateBreakpointGutter();
}

async function installBreakpoint(file, line) {
  if (!debuggerSession?.connected) return;
  const key = file + ":" + line;
  const url = debuggerFileUrl(file);
  if (!url) throw new Error("The project file URL could not be resolved.");
  const result = await sendDebuggerCommand("Debugger.setBreakpointByUrl", {
    url,
    lineNumber: line - 1,
    columnNumber: 0
  });
  if (result.breakpointId) debuggerSession.breakpointIds.set(key, result.breakpointId);
}

function openPausedLocation(frame) {
  if (!frame || !debuggerSession) return;
  const scriptUrl = debuggerSession.scripts.get(String(frame.location?.scriptId || ""));
  let relative = null;
  try {
    if (scriptUrl && scriptUrl.startsWith("file:")) {
      const filePath = decodeURIComponent(new URL(scriptUrl).pathname);
      const rootPath = decodeURIComponent(new URL(debuggerSession.rootUrl).pathname);
      if (filePath.startsWith(rootPath)) relative = filePath.slice(rootPath.length);
    }
  } catch {
    relative = null;
  }
  const line = Number(frame.location?.lineNumber ?? 0) + 1;
  if (relative && relative.length && !relative.split("/").includes("..")) {
    if (relative !== activePath) openFile(relative);
    const editorLine = Math.min(Math.max(1, line), editorView.state.doc.lines);
    const position = editorView.state.doc.line(editorLine).from;
    editorView.dispatch({
      selection: { anchor: position },
      effects: EditorView.scrollIntoView(position, { y: "center" })
    });
    editorView.focus();
    appendOutput("warning", "Paused at " + relative + ":" + line);
  } else {
    appendOutput("warning", "Paused at " + (scriptUrl || "unknown source") + ":" + line);
  }
}

function syncDebuggerControls() {
  const active = !!debuggerSession?.active;
  if (debuggerControls) debuggerControls.hidden = !active;
  const connected = !!debuggerSession?.connected;
  const paused = !!debuggerSession?.paused;
  if (debuggerStatus) {
    debuggerStatus.textContent = !connected
      ? (debuggerSession?.connecting ? "Connecting…" : "Debugger")
      : (paused ? "Paused" : "Running");
  }
  if (debugPauseButton) debugPauseButton.disabled = !connected || paused;
  if (debugContinueButton) debugContinueButton.disabled = !connected || !paused;
  if (debugStepOverButton) debugStepOverButton.disabled = !connected || !paused;
  if (debugStepIntoButton) debugStepIntoButton.disabled = !connected || !paused;
  if (debugStepOutButton) debugStepOutButton.disabled = !connected || !paused;
  if (debugEvaluateButton) debugEvaluateButton.disabled = !connected || !paused;
  if (debugButton) debugButton.disabled = nodeTaskActive || !activeTab() || !supportedNodeFile(activeTab()?.path);
}

function sendDebuggerCommand(method, params = {}) {
  if (!debuggerSession?.connected || !window.NodeBridge) {
    return Promise.reject(new Error("Debugger is not connected."));
  }
  const id = debuggerSequence++;
  const message = JSON.stringify({ id, method, params });
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      debuggerPending.delete(id);
      reject(new Error("Debugger command timed out: " + method));
    }, 12000);
    debuggerPending.set(id, { resolve, reject, timer, method });
    const result = parseNodeBridge(window.NodeBridge.sendDebuggerMessage(message));
    if (!result.ok) {
      window.clearTimeout(timer);
      debuggerPending.delete(id);
      reject(new Error(result.message || "Unable to send debugger command."));
    }
  });
}

async function initializeDebugger() {
  if (!debuggerSession?.connected || debuggerSession.initialized) return;
  await sendDebuggerCommand("Debugger.enable");
  await sendDebuggerCommand("Runtime.enable");
  const requested = [];
  for (const [file, lines] of breakpointsByFile) {
    for (const line of lines) requested.push([file, line]);
  }
  for (const [file, line] of requested) {
    try { await installBreakpoint(file, line); }
    catch (error) {
      appendOutput("warning", "Could not set " + file + ":" + line + " · " + error.message);
    }
  }
  debuggerSession.initialized = true;
  appendOutput("success", "Debugger connected. " + requested.length + " breakpoint(s) restored.");
  const started = parseNodeBridge(window.NodeBridge.sendCommand(JSON.stringify({ action: "debug_start" })));
  if (!started.ok) throw new Error(started.message || "Unable to start the debugged program.");
  setOutputStatus("Debugger running");
  syncDebuggerControls();
}

window.tsStudioDebuggerConnected = (connected, error) => {
  if (!debuggerSession) return;
  debuggerSession.connecting = false;
  debuggerSession.connected = !!connected;
  if (!connected) {
    for (const [id, item] of debuggerPending) {
      window.clearTimeout(item.timer);
      item.reject(new Error(error || "Debugger disconnected."));
      debuggerPending.delete(id);
    }
    if (debuggerSession.active && error) appendOutput("error", "Debugger connection: " + error);
    syncDebuggerControls();
    return;
  }
  syncDebuggerControls();
  initializeDebugger().catch((reason) => {
    appendOutput("error", "Debugger initialization failed: " + reason.message);
    stopExecution();
  });
};

window.tsStudioDebuggerMessage = (raw) => {
  let message;
  try { message = JSON.parse(raw); } catch { return; }
  if (message.id && debuggerPending.has(message.id)) {
    const pending = debuggerPending.get(message.id);
    debuggerPending.delete(message.id);
    window.clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message || pending.method + " failed."));
    else pending.resolve(message.result || {});
    return;
  }
  if (!debuggerSession) return;
  if (message.method === "Debugger.scriptParsed") {
    const params = message.params || {};
    if (params.scriptId && params.url) debuggerSession.scripts.set(String(params.scriptId), String(params.url));
  } else if (message.method === "Debugger.paused") {
    debuggerSession.paused = true;
    const frames = message.params?.callFrames || [];
    debuggerSession.callFrames = frames;
    debuggerSession.callFrameId = frames[0]?.callFrameId || null;
    openPausedLocation(frames[0]);
    appendOutput("info", "Paused · " + frames.length + " stack frame(s)");
    for (let i = 0; i < Math.min(frames.length, 8); i += 1) {
      const frame = frames[i];
      const url = debuggerSession.scripts.get(String(frame.location?.scriptId || "")) || "";
      appendOutput("system", "#" + i + " " + (frame.functionName || "(anonymous)") +
        " " + url + ":" + (Number(frame.location?.lineNumber ?? 0) + 1));
    }
    syncDebuggerControls();
    setOutputStatus("Paused");
  } else if (message.method === "Debugger.resumed") {
    debuggerSession.paused = false;
    debuggerSession.callFrameId = null;
    debuggerSession.callFrames = [];
    syncDebuggerControls();
    setOutputStatus("Debugging");
  } else if (message.method === "Runtime.exceptionThrown") {
    const details = message.params?.exceptionDetails;
    appendOutput("error", details?.text || "Unhandled exception in debuggee.");
  }
};

function runDebugAction(method) {
  if (!debuggerSession?.connected) return;
  sendDebuggerCommand(method).catch((error) =>
    appendOutput("error", "Debugger: " + error.message)
  );
}

function evaluateDebuggerExpression() {
  if (!debuggerSession?.paused || !debuggerSession.callFrameId) return;
  const expression = window.prompt("Evaluate expression in the selected stack frame");
  if (expression === null || !expression.trim()) return;
  sendDebuggerCommand("Debugger.evaluateOnCallFrame", {
    callFrameId: debuggerSession.callFrameId,
    expression,
    returnByValue: true,
    generatePreview: true
  }).then((result) => {
    if (result.exceptionDetails) appendOutput("error", result.exceptionDetails.text || "Evaluation failed.");
    else {
      const remote = result.result || {};
      appendOutput("success", "⟹ " +
        (remote.value === undefined ? (remote.description || remote.type) : String(remote.value)));
    }
  }).catch((error) => appendOutput("error", "Evaluate: " + error.message));
}

function closeDebuggerSession() {
  if (window.NodeBridge) {
    try { window.NodeBridge.disconnectDebugger(); } catch {}
  }
  for (const [id, item] of debuggerPending) {
    window.clearTimeout(item.timer);
    item.reject(new Error("Debugger session ended."));
    debuggerPending.delete(id);
  }
  debuggerSession = null;
  syncDebuggerControls();
}

function appendOutput(level, message) {
  if (outputLineCount >= MAX_OUTPUT_LINES) {
    if (outputLineCount === MAX_OUTPUT_LINES) {
      const limit = document.createElement("div");
      limit.className = "output-line output-warning";
      limit.textContent = "Output limit reached. Further messages were omitted.";
      outputContent.append(limit);
      outputLineCount += 1;
    }
    return;
  }

  const empty = outputContent.querySelector(".output-empty");
  if (empty) empty.remove();

  const line = document.createElement("div");
  line.className = "output-line output-" + level;
  line.textContent = String(message).slice(0, 6000);
  outputContent.append(line);
  outputLineCount += 1;
  outputContent.scrollTop = outputContent.scrollHeight;
}

function setOutputStatus(status) {
  outputStatus.textContent = status;
}

function supportedNodeFile(path) {
  return /\.(js|cjs|mjs|ts|cts|mts)$/i.test(path || "");
}

function syncRunAvailability() {
  const tab = activeTab();
  runButton.disabled = !tab || !supportedNodeFile(tab.path) || nodeTaskActive;
  if (debugButton) debugButton.disabled = !tab || !supportedNodeFile(tab.path) || nodeTaskActive;
  stopButton.hidden = !nodeTaskActive;
  stopButton.disabled = !nodeTaskActive;
  stdinInput.disabled = false;
  stdinSendButton.disabled = false;
  stdinEofButton.disabled = !nodeRunActive;
  backgroundButton.disabled = !nodeRunActive;
  if (!nodeRunActive && backgroundModeEnabled) setBackgroundButtonState(false);
}

function parseNodeBridge(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return { ok: false, message: "The embedded Node.js bridge returned an invalid response." };
  }
}

function sendNodeCommand(command) {
  if (!nodeBridge) {
    showToast("The embedded Node.js runtime is unavailable.");
    return false;
  }

  const result = parseNodeBridge(nodeBridge.sendCommand(JSON.stringify(command)));
  if (!result.ok) {
    showToast(result.message || "Unable to queue Node.js command.");
    appendOutput("error", result.message || "Unable to queue Node.js command.");
    return false;
  }

  startNodePolling();
  return true;
}

function handleNodeEvent(event) {
  switch (event.type) {
    case "runtime_ready":
      nodeRuntimeReady = true;
      statusMessage.textContent =
        "Node.js " + (event.version || "ready") + " · " + (event.arch || "Android");
      setOutputStatus("Node.js ready");
      appendOutput(
        "success",
        "Embedded Node.js " + (event.version || "") + " (" + (event.arch || "Android") + ") is ready."
      );
      syncRunAvailability();
      break;

    case "run_started":
      nodeRunActive = true;
      nodeTaskActive = true;
      setOutputStatus("Running");
      appendOutput("system", "Running " + (event.entry || "project entry") +
        (event.isDebug ? " with the debugger." : " with Node.js."));
      if (event.isDebug && !debuggerSession) {
        debuggerSession = {
          active: true, connecting: true, connected: false, initialized: false,
          paused: false, rootUrl: null, entryUrl: null, scripts: new Map(),
          breakpointIds: new Map(), callFrames: [], callFrameId: null
        };
      }
      syncDebuggerControls();
      syncRunAvailability();
      break;

    case "debug_ready":
      if (!debuggerSession) break;
      debuggerSession.rootUrl = event.rootUrl || null;
      debuggerSession.entryUrl = event.entryUrl || null;
      appendOutput("system", "Connecting to the local Node.js Inspector...");
      {
        const result = parseNodeBridge(window.NodeBridge.connectDebugger(event.url || ""));
        if (!result.ok) {
          appendOutput("error", result.message || "Unable to connect to debugger.");
          stopExecution();
        }
      }
      break;

    case "run_output":
      appendOutput(event.level || "log", event.text || "");
      break;

    case "run_error":
      appendOutput("error", event.text || "The Node.js program failed.");
      break;

    case "run_finished":
      nodeRunActive = false;
      nodeTaskActive = false;
      stdinInput.disabled = true;
      stdinSendButton.disabled = true;
      stdinEofButton.disabled = true;
      if (backgroundModeEnabled) toggleBackgroundMode(false);
      setOutputStatus(event.code === 0 ? "Completed" : (event.code === 130 ? "Stopped" : "Exited"));
      appendOutput("system", "Node.js process finished with exit code " + event.code + ".");
      if (debuggerSession) closeDebuggerSession();
      syncRunAvailability();
      break;

    case "npm_started":
      nodeTaskActive = true;
      setOutputStatus("npm " + event.operation);
      appendOutput("system", "npm " + event.operation + " started.");
      syncRunAvailability();
      break;

    case "npm_output":
      appendOutput(event.level || "log", event.text || "");
      break;

    case "npm_finished":
      nodeTaskActive = false;
      setOutputStatus(event.code === 0 ? "npm completed" : "npm failed");
      appendOutput(
        event.code === 0 ? "success" : "error",
        "npm finished with exit code " + event.code + "."
      );
      syncRunAvailability();
      break;

    case "git_started":
      nodeTaskActive = true;
      setOutputStatus("Git " + (event.operation || "operation"));
      appendOutput("system", "Git " + (event.operation || "operation") + " started.");
      syncRunAvailability();
      break;

    case "git_output":
      appendOutput(event.level || "info", event.text || "");
      break;

    case "git_result":
      displayGitResult(event.operation || "", event.result || {});
      if (event.operation === "clone") {
        renderTree();
        const clonedPath = event.result?.directory;
        if (clonedPath) {
          expandedFolders.add(clonedPath);
          selectedEntryPath = clonedPath;
          selectedEntryIsDirectory = true;
          renderTree();
        }
      }
      break;

    case "git_finished":
      nodeTaskActive = false;
      setOutputStatus(event.code === 0 ? "Git completed" : (event.code === 130 ? "Git stopped" : "Git failed"));
      appendOutput(event.code === 0 ? "success" : "error",
        "Git " + (event.operation || "operation") + " finished with exit code " + event.code + ".");
      if (event.code === 0 && gitStatusText) gitStatusText.textContent = "Last Git operation: " + (event.operation || "completed");
      syncRunAvailability();
      break;

    case "system":
      appendOutput("system", event.text || "");
      break;
  }
}

function pollNodeEvents() {
  if (!nodeBridge) return;

  const result = parseNodeBridge(nodeBridge.pollEvents(nodeEventCursor));
  if (Number.isFinite(result.cursor)) nodeEventCursor = result.cursor;

  const runtime = result.runtime || {};
  if (runtime.status === "ready" && !nodeRuntimeReady) {
    nodeRuntimeReady = true;
    statusMessage.textContent = "Node.js " + (runtime.node || "ready") + " · " + (runtime.arch || "");
  } else if (runtime.status === "failed" && !nodeRuntimeReady) {
    statusMessage.textContent = "Node.js startup failed";
    setOutputStatus("Runtime failed");
    if (runtime.message) appendOutput("error", runtime.message);
  }

  for (const event of (Array.isArray(result.events) ? result.events : [])) {
    handleNodeEvent(event);
  }
}

function startNodePolling() {
  if (nodePollTimer !== null) return;
  pollNodeEvents();
  nodePollTimer = window.setInterval(pollNodeEvents, 350);
}


function goToDefinition() {
  if (!editorView || !activePath) return;
  const position = editorView.state.selection.main.head;
  const target = workspaceLinter.definition(editorView, position);
  if (!target) {
    showToast("No project definition found at the current position.");
    return;
  }
  if (target.path !== activePath) openFile(target.path);
  const length = editorView.state.doc.length;
  const from = Math.max(0, Math.min(length, target.from));
  const to = Math.max(from, Math.min(length, target.to));
  editorView.dispatch({
    selection: { anchor: from, head: to },
    effects: EditorView.scrollIntoView(from, { y: "center" })
  });
  editorView.focus();
}

function findSymbolReferences() {
  if (!editorView || !activePath) return;
  const position = editorView.state.selection.main.head;
  const references = workspaceLinter.references(editorView, position);
  openOutputPanel();
  outputContent.replaceChildren();
  outputLineCount = 0;
  appendOutput("system", "References: " + references.length);
  for (const item of references) {
    appendOutput(item.isDefinition ? "success" : "log",
      item.path + ":" + item.line + ":" + item.column +
      (item.isDefinition ? " · definition" : ""));
  }
  if (!references.length) appendOutput("info", "No project references found.");
  setOutputStatus(references.length + " reference(s)");
}

function runProjectCompilation(emit) {
  if (!bridge || !editorView) return;
  if (nodeTaskActive) {
    showToast("Stop the running Node.js or npm task before building the project.");
    return;
  }
  for (const tab of openTabs) {
    if (tab.dirty && !saveTab(tab, true)) {
      showToast("Unable to save " + tab.path + ". Project compilation was cancelled.");
      return;
    }
  }
  renderTabs();
  renderTree();
  openOutputPanel();
  outputContent.replaceChildren();
  outputLineCount = 0;
  appendOutput("system", (emit ? "TypeScript build" : "Project type check") +
    " started · TypeScript " + projectCompiler.getCompilerVersion());
  setOutputStatus("Compiling");
  statusMessage.textContent = emit ? "Building project..." : "Checking project...";
  window.setTimeout(() => {
    try {
      const result = projectCompiler.compile({ emit });
      for (const item of result.diagnostics) {
        appendOutput(item.severity,
          item.file + ":" + item.line + ":" + item.column + " · TS" +
          item.code + ": " + item.message);
      }
      if (result.writeError) appendOutput("error", result.writeError);
      if (result.written.length) {
        appendOutput("success", "Generated " + result.written.length + " file(s) in dist/.");
        for (const file of result.written) appendOutput("log", "  " + file);
      }
      const summary = result.errors + " error(s), " + result.warnings +
        " warning(s) · " + result.files + " source file(s)";
      appendOutput(result.ok ? "success" : "error",
        (emit ? "Build" : "Project check") +
        (result.ok ? " succeeded" : " failed") + " · " + summary);
      setOutputStatus(result.ok ? (emit ? "Build succeeded" : "No project errors") : "Problems found");
      statusMessage.textContent = result.ok ? (emit ? "Build succeeded" : "Project checked") : "Project errors";
      diagnosticsStatus.textContent = result.errors + " errors · " + result.warnings + " warnings";
      diagnosticsStatus.classList.toggle("has-errors", result.errors > 0);
      diagnosticsStatus.classList.toggle("has-warnings", result.warnings > 0);
      if (emit && result.ok && result.written.length) showToast("TypeScript build completed. Output is in dist/.");
      else if (result.ok) showToast("Project check completed.");
      else showToast("Project compilation found errors. See the terminal.");
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      appendOutput("error", message);
      setOutputStatus("Compiler failed");
      statusMessage.textContent = "Compiler failed";
      showToast("Project compiler failed. See the terminal.");
    }
  }, 30);
}
function checkProject() { runProjectCompilation(false); }
function buildProject() { runProjectCompilation(true); }

function runActiveFile(debugMode = false) {
  const tab = activeTab();
  if (!tab || !editorView) {
    showToast("Open a Node.js project file first.");
    return;
  }

  if (!supportedNodeFile(tab.path)) {
    showToast("Supported files: .js, .cjs, .mjs, .ts, .cts, and .mts.");
    return;
  }

  if (nodeTaskActive) {
    showToast("Another Node.js task is already running.");
    return;
  }

  if (tab.dirty) {
    if (!saveTab(tab, true)) {
      showToast("Save the current file before running it.");
      return;
    }
    renderTabs();
  }

  openOutputPanel();
  outputContent.replaceChildren();
  outputLineCount = 0;
  appendOutput("system", debugMode ? "Starting Node.js with the debugger..." : "Starting embedded Node.js runtime...");
  if (debugMode) {
    debuggerSession = {
      active: true, connecting: true, connected: false, initialized: false,
      paused: false, rootUrl: null, entryUrl: null, scripts: new Map(),
      breakpointIds: new Map(), callFrames: [], callFrameId: null
    };
    syncDebuggerControls();
  }
  setOutputStatus("Starting Node.js");

  if (!sendNodeCommand({ action: "run", entry: tab.path, args: [], debug: debugMode })) {
    if (debugMode) closeDebuggerSession();
    setOutputStatus("Failed");
    return;
  }

  statusMessage.textContent = "Node.js starting...";
}

function stopExecution() {
  if (!nodeTaskActive) return;
  if (sendNodeCommand({ action: "stop" })) {
    setOutputStatus("Stopping...");
    appendOutput("system", "Stop requested.");
  }
}

function sendStdin(event) {
  event?.preventDefault?.();
  const value = stdinInput.value;
  if (!value.trim()) return;

  terminalHistory.push(value);
  terminalHistory.reset();
  appendOutput("system", (nodeRunActive ? "stdin > " : "$ ") + value);
  stdinInput.value = "";
  resizeTerminalInput();

  if (nodeRunActive && !value.trimStart().startsWith(":")) {
    const payload = value.endsWith("\n") ? value : value + "\n";
    sendNodeCommand({ action: "stdin", text: payload });
    return;
  }

  const command = value.trimStart().startsWith(":")
    ? value.trimStart().slice(1)
    : value;
  executeTerminalCommand(command);
}

function closeStdin() {
  if (!nodeRunActive) return;
  if (sendNodeCommand({ action: "stdin_eof" })) {
    stdinInput.disabled = true;
    stdinSendButton.disabled = true;
    stdinEofButton.disabled = true;
    appendOutput("system", "stdin EOF sent.");
  }
}

function handleTerminalInputKeydown(event) {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    sendStdin();
    return;
  }
  if (event.key === "ArrowUp" && !event.shiftKey &&
      !stdinInput.value.slice(0, stdinInput.selectionStart).includes("\n")) {
    event.preventDefault();
    navigateTerminalHistory(-1);
  } else if (event.key === "ArrowDown" && !event.shiftKey &&
      !stdinInput.value.slice(stdinInput.selectionEnd).includes("\n")) {
    event.preventDefault();
    navigateTerminalHistory(1);
  }
}

function manageNpmPackages() {
  const value = window.prompt(
    "Commands: install [packages], ci, uninstall [packages], list, run [script], start, update [packages], outdated",
    "run start"
  );
  if (value === null) return;

  const parts = tokenizeTerminalCommand(value);
  const operation = (parts.shift() || "").toLowerCase();
  const supported = ["install", "ci", "uninstall", "list", "run", "start", "update", "outdated"];
  if (!supported.includes(operation)) {
    showToast("Use install, ci, uninstall, list, run, start, update, or outdated.");
    return;
  }
  if (operation === "uninstall" && parts.length === 0) {
    showToast("Enter at least one package to uninstall.");
    return;
  }
  if (operation === "ci" && parts.length > 0) {
    showToast("npm ci installs from package-lock.json and does not accept package names.");
    return;
  }
  if (["run", "start"].includes(operation) && parts[0] === "--") parts.shift();
  if (nodeTaskActive) {
    showToast("Stop the running Node.js or npm task before starting another npm command.");
    return;
  }

  openOutputPanel();
  outputContent.replaceChildren();
  outputLineCount = 0;
  appendOutput("system", "Queueing npm " + operation + (parts.length ? " " + parts.join(" ") : "") + "...");
  setOutputStatus("npm queued");
  sendNodeCommand({ action: "npm", operation, packages: parts });
}

function openSettings() {
  document.querySelector("#theme-select").value = settings.theme;
  document.querySelector("#font-select").value = settings.font;
  document.querySelector("#font-size-range").value = String(settings.fontSize);
  document.querySelector("#font-size-value").textContent = settings.fontSize + " px";
  document.querySelector("#line-wrap-toggle").checked = settings.lineWrap;
  settingsOverlay.classList.add("visible");
  settingsOverlay.setAttribute("aria-hidden", "false");
}

function closeSettings() {
  settingsOverlay.classList.remove("visible");
  settingsOverlay.setAttribute("aria-hidden", "true");
}

function openProjectActions() {
  if (!bridge || !projectActionsOverlay) {
    showToast("Project storage is unavailable.");
    return;
  }
  const shared = parseBridgeResult(bridge.sharedFolderStatus());
  projectActionsStatus.textContent = shared.linked
    ? "Shared folder linked: " + (shared.name || "Shared folder")
    : "No shared folder linked. Link one to import or export through Android Storage Access Framework.";
  projectActionsOverlay.classList.add("visible");
  projectActionsOverlay.setAttribute("aria-hidden", "false");
}

function closeProjectActions() {
  projectActionsOverlay.classList.remove("visible");
  projectActionsOverlay.setAttribute("aria-hidden", "true");
}

function performProjectAction(method, replacesWorkspace = false) {
  if (!bridge || typeof bridge[method] !== "function") {
    showToast("This project action is not available in this build.");
    return;
  }
  if (nodeTaskActive) {
    showToast("Stop the running Node.js or npm task before moving project files.");
    return;
  }
  if (replacesWorkspace && openTabs.some((tab) => tab.dirty)) {
    const discard = window.confirm("Importing a project replaces the current workspace. Discard all unsaved editor changes?");
    if (!discard) return;
  }
  const result = parseBridgeResult(bridge[method]());
  if (!result.ok) {
    showToast(result.message || "Unable to start this project action.");
    return;
  }
  closeProjectActions();
  showToast(result.message || "Choose a location in the Android file picker.");
}

window.tsStudioWorkspaceChanged = (message, success) => {
  if (success && /^(Import|Link shared folder)/.test(String(message || ""))) {
    openTabs = [];
    activePath = null;
    selectedEntryPath = "";
    selectedEntryIsDirectory = true;
    expandedFolders.clear();
    isSwitchingTab = true;
    editorView.dispatch({
      changes: { from: 0, to: editorView.state.doc.length, insert: "" }
    });
    isSwitchingTab = false;
    fileLabel.textContent = "No file open";
    updateSaveStatus("Ready");
    renderTabs();
    renderTree();
    const items = getWorkspaceItems();
    const first = items.find((item) => !item.isDirectory && /\.(ts|cts|mts|js|cjs|mjs)$/i.test(item.path))
      || items.find((item) => !item.isDirectory && item.path === "package.json");
    if (first) openFile(first.path);
  }
  showToast(String(message || (success ? "Project operation completed." : "Project operation failed.")));
  if (projectActionsOverlay.classList.contains("visible")) openProjectActions();
};


function editorTheme(themeName) {
  const palette = themes[themeName] || themes.midnight;

  document.documentElement.dataset.theme = themeName;
  document.querySelector('meta[name="theme-color"]').setAttribute("content", palette.app);

  const editorStyle = EditorView.theme({
    "&": { color: palette.text, backgroundColor: palette.editor },
    ".cm-content": { caretColor: palette.cursor },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: palette.cursor },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: palette.selection
    },
    ".cm-gutters": {
      backgroundColor: palette.gutter,
      color: palette.muted,
      borderRight: "1px solid " + palette.line
    },
    ".cm-activeLine": { backgroundColor: palette.line },
    ".cm-activeLineGutter": { backgroundColor: palette.line, color: palette.text },
    ".cm-foldPlaceholder": {
      backgroundColor: palette.panel,
      border: "1px solid " + palette.line,
      color: palette.muted
    },
    ".cm-tooltip": {
      backgroundColor: palette.panel,
      color: palette.text,
      border: "1px solid " + palette.line
    },
    ".cm-tooltip-autocomplete ul li[aria-selected]": {
      backgroundColor: palette.selection,
      color: palette.text
    },
    ".cm-panels": { backgroundColor: palette.panel, color: palette.text },
    ".cm-matchingBracket": {
      backgroundColor: palette.selection,
      outline: "1px solid " + palette.accent
    }
  }, { dark: palette.dark });

  const syntaxStyle = syntaxHighlighting(HighlightStyle.define([
    { tag: tags.keyword, color: palette.keyword },
    { tag: tags.string, color: palette.string },
    { tag: tags.number, color: palette.number },
    { tag: tags.bool, color: palette.number },
    { tag: tags.null, color: palette.number },
    { tag: tags.comment, color: palette.comment, fontStyle: "italic" },
    { tag: tags.operator, color: palette.accent },
    { tag: tags.typeName, color: palette.type },
    { tag: tags.className, color: palette.type },
    { tag: tags.function(tags.variableName), color: palette.function },
    { tag: tags.propertyName, color: palette.property },
    { tag: tags.variableName, color: palette.variable },
    { tag: tags.definition(tags.variableName), color: palette.text }
  ]));

  return [editorStyle, syntaxStyle];
}

function editorFont(fontName, fontSize) {
  return EditorView.theme({
    "&": { fontSize: fontSize + "px" },
    ".cm-content, .cm-gutter": {
      fontFamily: fontFamilies[fontName] || fontFamilies.jetbrains
    }
  });
}

function applySettings() {
  if (editorView) {
    editorView.dispatch({
      effects: [
        themeCompartment.reconfigure(editorTheme(settings.theme)),
        fontCompartment.reconfigure(editorFont(settings.font, settings.fontSize)),
        wrapCompartment.reconfigure(
          settings.lineWrap ? EditorView.lineWrapping : []
        )
      ]
    });
  } else {
    document.documentElement.dataset.theme = settings.theme;
  }

  document.documentElement.style.setProperty("--editor-font", fontFamilies[settings.font] || fontFamilies.jetbrains);
  document.documentElement.style.setProperty("--editor-font-size", settings.fontSize + "px");

  document.querySelector("#theme-select").value = settings.theme;
  document.querySelector("#font-select").value = settings.font;
  document.querySelector("#font-size-value").textContent = settings.fontSize + " px";
  document.querySelector("#line-wrap-toggle").checked = settings.lineWrap;
  saveSettings();
}

function resetSettings() {
  settings = { ...defaultSettings };
  applySettings();
  showToast("Editor settings restored.");
}

function updateCursorPosition() {
  if (!editorView) return;
  const head = editorView.state.selection.main.head;
  const line = editorView.state.doc.lineAt(head);
  const column = head - line.from + 1;
  document.querySelector("#cursor-position").textContent =
    "Ln " + line.number + ", Col " + column;
}

function completionSource(context) {
  const word = context.matchBefore(/[\w$]*/);
  if (!word || (word.from === word.to && !context.explicit)) return null;

  const before = context.state.doc.sliceString(Math.max(0, word.from - 24), word.from);
  const prefix = word.text;
  let options = [];

  if (/\bconsole\.$/.test(before)) {
    options = consoleMembers;
  } else if (/\bMath\.$/.test(before)) {
    options = mathMembers;
  } else if (/\bJSON\.$/.test(before)) {
    options = jsonMembers;
  } else if (/\bPromise\.$/.test(before)) {
    options = promiseMembers;
  } else if (/\bArray\.$/.test(before)) {
    options = arrayMembers;
  } else {
    options = [...snippets, ...keywordCompletions, ...globalCompletions, ...typeCompletions];

    const source = context.state.doc.toString();
    const localIdentifiers = new Map();
    const declarationPattern =
      /\b(?:const|let|var|function|class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/g;

    for (const match of source.matchAll(declarationPattern)) {
      localIdentifiers.set(match[1], {
        label: match[1],
        type: "variable",
        detail: "Declared in this file"
      });
    }

    const parameterPattern = /(?:\(|,)\s*([A-Za-z_$][\w$]*)\s*:/g;
    for (const match of source.matchAll(parameterPattern)) {
      localIdentifiers.set(match[1], {
        label: match[1],
        type: "variable",
        detail: "Parameter in this file"
      });
    }

    options = [...localIdentifiers.values(), ...options];
  }

  const normalizedPrefix = prefix.toLowerCase();
  const unique = new Map();

  for (const option of options) {
    const label = typeof option === "string" ? option : option.label;
    if (!label || unique.has(label)) continue;

    if (
      normalizedPrefix &&
      !label.toLowerCase().startsWith(normalizedPrefix) &&
      !label.toLowerCase().includes(normalizedPrefix)
    ) continue;

    unique.set(label, typeof option === "string"
      ? { label, type: "text" }
      : option
    );
  }

  if (!unique.size) return null;

  return {
    from: word.from,
    options: [...unique.values()],
    validFor: /^[\w$]*$/
  };
}

function initializeEditor() {
  const state = EditorState.create({
    doc: "// Open a file or create a new one to start coding.\n",
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      foldGutter(),
      history(),
      indentUnit.of("  "),
      indentOnInput(),
      javascript({ typescript: true, jsx: true }),
      bracketMatching(),
      closeBrackets(),
      lintGutter(),
      linter(workspaceLinter, { delay: 450 }),
      hoverTooltip(workspaceLinter.hover),
      themeCompartment.of(editorTheme(settings.theme)),
      fontCompartment.of(editorFont(settings.font, settings.fontSize)),
      wrapCompartment.of(settings.lineWrap ? EditorView.lineWrapping : []),
      autocompletion({
        activateOnTyping: true,
        maxRenderedOptions: 40,
        defaultKeymap: true,
        override: [workspaceLinter.complete, completionSource]
      }),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab
      ]),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || isSwitchingTab) {
          if (update.selectionSet) updateCursorPosition();
          return;
        }

        const tab = activeTab();
        if (tab) {
          tab.content = update.state.doc.toString();
          tab.dirty = true;
          renderTabs();
          updateSaveStatus("Unsaved changes");
          updateBreakpointGutter();
        }
        if (update.selectionSet) updateCursorPosition();
      })
    ]
  });

  editorView = new EditorView({
    state,
    parent: document.querySelector("#editor")
  });

  editorView.dom.addEventListener("click", (event) => {
    const target = event.target instanceof Element
      ? event.target.closest(".cm-lineNumbers .cm-gutterElement") : null;
    if (!target || !activePath) return;
    const line = Number.parseInt(target.textContent.trim(), 10);
    if (!Number.isInteger(line) || line < 1) return;
    event.preventDefault();
    event.stopPropagation();
    toggleBreakpoint(activePath, line);
  });
  updateBreakpointGutter();
  applySettings();
}

document.querySelector("#save-button").addEventListener("click", saveActiveFile);
document.querySelector("#new-file-button").addEventListener("click", createNewFile);
document.querySelector("#new-folder-button").addEventListener("click", createNewFolder);
document.querySelector("#refresh-files-button").addEventListener("click", renderTree);
document.querySelector("#project-root-button").addEventListener("click", () => {
  selectedEntryPath = "";
  selectedEntryIsDirectory = true;
  renderTree();
});
document.querySelector("#project-menu-button").addEventListener("click", openProjectActions);
document.querySelector("#explorer-button").addEventListener("click", () => {
  const isOpen = sidebar.classList.contains("mobile-open");
  setExplorerOpen(!isOpen);
});
explorerBackdrop.addEventListener("click", () => setExplorerOpen(false));

document.querySelector("#settings-button").addEventListener("click", openSettings);
document.querySelector("#close-settings-button").addEventListener("click", closeSettings);
document.querySelector("#done-settings-button").addEventListener("click", closeSettings);
settingsOverlay.addEventListener("click", (event) => {
  if (event.target === settingsOverlay) closeSettings();
});
document.querySelector("#theme-select").addEventListener("change", (event) => {
  settings.theme = event.target.value;
  applySettings();
});
document.querySelector("#font-select").addEventListener("change", (event) => {
  settings.font = event.target.value;
  applySettings();
});
document.querySelector("#font-size-range").addEventListener("input", (event) => {
  settings.fontSize = Number(event.target.value);
  applySettings();
});
document.querySelector("#line-wrap-toggle").addEventListener("change", (event) => {
  settings.lineWrap = event.target.checked;
  applySettings();
});
document.querySelector("#reset-settings-button").addEventListener("click", resetSettings);

document.querySelector("#close-entry-menu-button").addEventListener("click", closeEntryMenu);
document.querySelector("#cancel-entry-menu-button").addEventListener("click", closeEntryMenu);
document.querySelector("#close-project-actions-button").addEventListener("click", closeProjectActions);
document.querySelector("#cancel-project-actions-button").addEventListener("click", closeProjectActions);
projectActionsOverlay.addEventListener("click", (event) => {
  if (event.target === projectActionsOverlay) closeProjectActions();
});
projectActionsOverlay.querySelectorAll("[data-project-method]").forEach((button) => {
  button.addEventListener("click", () => {
    performProjectAction(button.dataset.projectMethod, button.dataset.replacesWorkspace === "true");
  });
});
document.querySelector("#rename-entry-button").addEventListener("click", renameCurrentEntry);
document.querySelector("#delete-entry-button").addEventListener("click", deleteCurrentEntry);
entryMenuOverlay.addEventListener("click", (event) => {
  if (event.target === entryMenuOverlay) closeEntryMenu();
});

runButton.addEventListener("click", runActiveFile);
stopButton.addEventListener("click", stopExecution);
document.querySelector("#check-project-button").addEventListener("click", checkProject);
document.querySelector("#build-project-button").addEventListener("click", buildProject);
debugButton.addEventListener("click", () => runActiveFile(true));
debugPauseButton.addEventListener("click", () => runDebugAction("Debugger.pause"));
debugContinueButton.addEventListener("click", () => runDebugAction("Debugger.resume"));
debugStepOverButton.addEventListener("click", () => runDebugAction("Debugger.stepOver"));
debugStepIntoButton.addEventListener("click", () => runDebugAction("Debugger.stepInto"));
debugStepOutButton.addEventListener("click", () => runDebugAction("Debugger.stepOut"));
debugEvaluateButton.addEventListener("click", evaluateDebuggerExpression);
gitButton.addEventListener("click", openGitPanel);
document.querySelector("#git-close-button").addEventListener("click", closeGitPanel);
document.querySelector("#git-cancel-button").addEventListener("click", closeGitPanel);
gitOverlay.addEventListener("click", (event) => {
  if (event.target === gitOverlay) closeGitPanel();
});
gitForm.addEventListener("submit", runGitOperation);
document.querySelector("#npm-button").addEventListener("click", manageNpmPackages);
terminalButton.addEventListener("click", openTerminal);
stdinForm.addEventListener("submit", sendStdin);
stdinInput.addEventListener("keydown", handleTerminalInputKeydown);
stdinInput.addEventListener("input", resizeTerminalInput);
historyUpButton.addEventListener("click", () => navigateTerminalHistory(-1));
historyDownButton.addEventListener("click", () => navigateTerminalHistory(1));
backgroundButton.addEventListener("click", () => toggleBackgroundMode());
stdinEofButton.addEventListener("click", closeStdin);
document.querySelector("#clear-output-button").addEventListener("click", clearOutput);
document.querySelector("#hide-output-button").addEventListener("click", () => {
  outputPanel.hidden = true;
});

window.addEventListener("resize", () => {
  if (!window.matchMedia("(max-width: 700px)").matches) {
    explorerBackdrop.classList.remove("visible");
    sidebar.classList.remove("mobile-open");
  } else {
    sidebar.classList.remove("sidebar-hidden");
  }
});

window.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    saveActiveFile();
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "w" && activePath) {
    event.preventDefault();
    closeTab(activePath);
  }

  if (event.key === "F12" && event.shiftKey) {
    event.preventDefault();
    findSymbolReferences();
  } else if (event.key === "F12") {
    event.preventDefault();
    goToDefinition();
  }
  if (event.key === "F6") {
    event.preventDefault();
    checkProject();
  }
  if (event.key === "F7") {
    event.preventDefault();
    buildProject();
  }
  if (event.key === "F5") {
    event.preventDefault();
    runActiveFile();
  }
  if (event.key === "F9") {
    event.preventDefault();
    const line = editorView.state.doc.lineAt(editorView.state.selection.main.head).number;
    if (activePath) toggleBreakpoint(activePath, line);
  }

  if (event.key === "Escape") {
    closeSettings();
    closeEntryMenu();
    closeProjectActions();
    closeGitPanel();
  }
});

initializeEditor();
renderTree();

const initialItems = getWorkspaceItems();
const starter = initialItems.find((file) => file.path === "main.ts" && !file.isDirectory);
if (starter) openFile(starter.path);

if (window.matchMedia("(max-width: 700px)").matches) {
  sidebar.classList.remove("mobile-open");
}
