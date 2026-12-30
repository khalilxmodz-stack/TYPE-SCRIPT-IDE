import "./styles.css";

import { autocompletion, completeFromList } from "@codemirror/autocomplete";
import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers, highlightActiveLineGutter, keymap } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";

const bridge = window.AndroidBridge;
const fileList = document.querySelector("#file-list");
const tabsElement = document.querySelector("#tabs");
const fileLabel = document.querySelector("#current-file-label");
const saveStatus = document.querySelector("#save-status");
const toastElement = document.querySelector("#toast");

let editorView;
let openTabs = [];
let activePath = null;
let isSwitchingTab = false;
let toastTimer;

const completions = [
  "console", "log", "const", "let", "var", "function", "return",
  "interface", "type", "class", "extends", "implements", "public",
  "private", "protected", "readonly", "async", "await", "Promise",
  "string", "number", "boolean", "unknown", "never", "void",
  "Array", "Record", "Map", "Set", "Date", "Error", "JSON"
].map((label) => ({ label, type: "keyword" }));

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastElement.classList.remove("visible"), 2200);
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

function renderTabs() {
  tabsElement.replaceChildren();

  for (const tab of openTabs) {
    const button = document.createElement("button");
    button.className = "tab" + (tab.path === activePath ? " active" : "");
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(tab.path === activePath));

    const name = document.createElement("span");
    name.className = "tab-name";
    name.textContent = tab.path.split("/").pop();

    const dirty = document.createElement("span");
    dirty.className = "tab-dirty";
    dirty.textContent = tab.dirty ? "●" : "";

    button.append(name, dirty);
    button.addEventListener("click", () => activateTab(tab.path));
    tabsElement.append(button);
  }
}

function renderFiles() {
  if (!bridge || !fileList) return;
  const response = parseBridgeResult(bridge.listFiles());
  fileList.replaceChildren();

  if (!response.ok || !Array.isArray(response.files)) {
    fileList.textContent = "Unable to load files.";
    return;
  }

  const files = response.files.filter((item) => !item.isDirectory);
  if (files.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-files";
    empty.textContent = "No files yet. Create one to get started.";
    fileList.append(empty);
    return;
  }

  for (const file of files) {
    const button = document.createElement("button");
    button.className = "file-item" + (file.path === activePath ? " selected" : "");
    button.style.paddingLeft = (12 + Math.max(0, file.path.split("/").length - 1) * 12) + "px";

    const icon = document.createElement("span");
    icon.className = "file-icon";
    icon.textContent = file.path.endsWith(".ts") || file.path.endsWith(".tsx") ? "TS" : "◇";

    const label = document.createElement("span");
    label.className = "file-name";
    label.textContent = file.name;

    button.append(icon, label);
    button.title = file.path;
    button.addEventListener("click", () => openFile(file.path));
    fileList.append(button);
  }
}

function activateTab(path) {
  const tab = openTabs.find((item) => item.path === path);
  if (!tab) return;

  activePath = path;
  isSwitchingTab = true;
  editorView.dispatch({
    changes: { from: 0, to: editorView.state.doc.length, insert: tab.content }
  });
  isSwitchingTab = false;
  fileLabel.textContent = path;
  renderTabs();
  renderFiles();
  updateSaveStatus(tab.dirty ? "Unsaved changes" : "Saved");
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

function saveActiveFile() {
  const tab = activeTab();
  if (!tab || !bridge) {
    showToast("Open a file before saving.");
    return;
  }

  tab.content = editorView.state.doc.toString();
  const result = parseBridgeResult(bridge.saveFile(tab.path, tab.content));
  if (!result.ok) {
    showToast(result.message || "Unable to save file.");
    updateSaveStatus("Save failed");
    return;
  }

  tab.dirty = false;
  renderTabs();
  renderFiles();
  updateSaveStatus("Saved");
  showToast("File saved.");
}

function createNewFile() {
  if (!bridge) return;

  const path = window.prompt("Enter a file path", "src/main.ts");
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

  renderFiles();
  openFile(cleanPath);
  showToast("File created.");
}

function initializeEditor() {
  const state = EditorState.create({
    doc: "// Open a file or create a new one to start coding.\n",
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      indentUnit.of("  "),
      javascript({ typescript: true, jsx: true }),
      oneDark,
      autocompletion({
        activateOnTyping: true,
        override: [completeFromList(completions)]
      }),
      keymap.of([...defaultKeymap, indentWithTab]),
      EditorView.lineWrapping,
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || isSwitchingTab) return;
        const tab = activeTab();
        if (tab) {
          tab.content = update.state.doc.toString();
          tab.dirty = true;
          renderTabs();
          updateSaveStatus("Unsaved changes");
        }
      })
    ]
  });

  editorView = new EditorView({
    state,
    parent: document.querySelector("#editor")
  });
}

document.querySelector("#save-button").addEventListener("click", saveActiveFile);
document.querySelector("#new-file-button").addEventListener("click", createNewFile);
document.querySelector("#refresh-files-button").addEventListener("click", renderFiles);
document.querySelector("#menu-button").addEventListener("click", () => {
  document.querySelector("#sidebar").classList.toggle("sidebar-hidden");
});
document.querySelector("#run-button").addEventListener("click", () => {
  showToast("Code execution is planned for a future version.");
});

window.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    saveActiveFile();
  }
});

initializeEditor();
renderFiles();

const initialFiles = parseBridgeResult(bridge?.listFiles?.() ?? "{}");
const starter = initialFiles.files?.find((file) => file.path === "main.ts" && !file.isDirectory);
if (starter) openFile(starter.path);
