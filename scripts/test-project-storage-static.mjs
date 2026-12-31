import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const storage = read("app/src/main/java/com/tsstudio/ide/ProjectStorageManager.kt");
const activity = read("app/src/main/java/com/tsstudio/ide/MainActivity.kt");
const gradle = read("app/build.gradle.kts");
const bootstrap = read("app/src/main/assets/node-runtime/bootstrap.cjs");
const service = read("app/src/main/java/com/tsstudio/ide/NodeRuntimeService.kt");
const editor = read("editor/src/main.js");
const html = read("editor/index.html");

for (const feature of [
  "Intent.ACTION_OPEN_DOCUMENT_TREE",
  "Intent.ACTION_OPEN_DOCUMENT",
  "Intent.ACTION_CREATE_DOCUMENT",
  "takePersistableUriPermission",
  "KEY_SHARED_URI",
  "importFromSharedFolder",
  "exportToSharedFolder",
  "ZipInputStream",
  "ZipOutputStream",
  "safeArchivePath",
  "MAX_TOTAL_BYTES",
  "MAX_FILE_BYTES",
  "MAX_ENTRIES",
  "oldWorkspaceStaged",
  "target.fd.sync()"
]) {
  assert.ok(storage.includes(feature), "Missing project-storage safeguard/feature: " + feature);
}

assert.ok(storage.includes('raw.startsWith("/")'), "ZIP absolute paths must be rejected.");
assert.ok(storage.includes('raw.contains("\\\\")'), "ZIP backslash paths must be rejected.");
assert.ok(storage.includes('name != ".."'), "ZIP traversal segments must be rejected by segment validation.");
assert.ok(storage.includes('relative == "__tsstudio_backup__.txt"'), "Backup metadata must not leak into restored project files.");
assert.ok(!storage.includes("zip.size()"), "ZipOutputStream has no size() method.");

for (const method of [
  "importProjectFolder", "importProjectZip", "exportProjectZip",
  "backupProject", "restoreBackup", "linkSharedFolder",
  "importFromSharedFolder", "exportToSharedFolder", "sharedFolderStatus"
]) {
  assert.ok(activity.includes("fun " + method + "()"), "Missing Android bridge method: " + method);
}

assert.ok(gradle.includes('androidx.documentfile:documentfile:1.0.1'), "SAF DocumentFile dependency is missing.");
assert.ok(editor.includes("performProjectAction(button.dataset.projectMethod"), "Project actions must invoke the selected Android bridge method.");
assert.ok(activity.includes("candidate.path != root.path"), "The workspace root itself must not be treated as a file.");
assert.ok(activity.includes("FileOutputStream(temporary)"), "Workspace writes must use a temporary file.");
assert.ok(activity.includes("output.fd.sync()"), "Workspace writes must flush before atomic replacement.");

for (const operation of ["install", "ci", "uninstall", "list", "run", "start", "update", "outdated"]) {
  assert.ok(bootstrap.includes('operation==="' + operation + '"'), "Missing npm operation: " + operation);
}
assert.ok(bootstrap.includes("if(activeNpm){"), "The stop command must be able to stop npm workers.");
assert.ok(bootstrap.includes("if(quote)throw Error"), "npm script parsing must reject unclosed quotes.");
assert.ok(bootstrap.includes("activeNpm!==worker"), "A stopped npm worker must not emit a second completion event.");
assert.ok(editor.includes("stopButton.hidden = !nodeTaskActive"), "The Stop button must also be available during npm tasks.");
assert.ok(service.includes("npm_finished"), "Foreground-service observation must detect npm completion.");

for (const method of [
  "importProjectFolder", "importProjectZip", "exportProjectZip", "backupProject",
  "restoreBackup", "linkSharedFolder", "importFromSharedFolder", "exportToSharedFolder"
]) {
  assert.ok(html.includes('data-project-method="' + method + '"'), "Missing project action button: " + method);
}

console.log("PASS: SAF import/export, workspace rollback, archive limits, npm tasks and project UI checks.");
