import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = fs.readFileSync(path.join(root, "app/src/main/AndroidManifest.xml"), "utf8");
const service = fs.readFileSync(path.join(root, "app/src/main/java/com/tsstudio/ide/NodeRuntimeService.kt"), "utf8");
const activity = fs.readFileSync(path.join(root, "app/src/main/java/com/tsstudio/ide/MainActivity.kt"), "utf8");

for (const permission of [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
  "android.permission.POST_NOTIFICATIONS"
]) assert.ok(manifest.includes(permission), "Missing foreground-service permission: " + permission);
assert.ok(manifest.includes('android:foregroundServiceType="specialUse"'));
assert.ok(manifest.includes("android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"));
assert.ok(manifest.includes(".NodeRuntimeService"));
assert.ok(service.includes("START_NOT_STICKY"));
assert.ok(service.includes("ACTION_STOP"));
assert.ok(service.includes("handler.post(runtimeObserver)"), "The notification stop action should keep the service foreground until the worker exits.");
assert.ok(service.includes("run_finished"));
assert.ok(activity.includes("fun setBackgroundMode(enabled: Boolean)"));
console.log("PASS: Android foreground-service declaration, stop action and runtime completion handling are present.");
