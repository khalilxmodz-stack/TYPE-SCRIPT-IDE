import assert from "node:assert/strict";
import { createCommandHistory, tokenizeTerminalCommand } from "../editor/src/terminal.js";

const values = new Map();
const storage = {
  getItem(key) { return values.has(key) ? values.get(key) : null; },
  setItem(key, value) { values.set(key, value); }
};
const history = createCommandHistory(storage, "history-test");
history.push("ls");
history.push("pwd");
history.push("pwd");
assert.deepEqual(history.entries, ["ls", "pwd"]);
assert.equal(history.previous("draft"), "pwd");
assert.equal(history.previous("pwd"), "ls");
assert.equal(history.previous("ls"), "ls");
assert.equal(history.next(), "pwd");
assert.equal(history.next(), "draft");
history.push("cat 'hello world.txt'");
assert.equal(history.entries.at(-1), "cat 'hello world.txt'");
const restored = createCommandHistory(storage, "history-test");
assert.deepEqual(restored.entries, history.entries);

const capped = createCommandHistory(storage, "capped");
for (let index = 0; index < 130; index += 1) capped.push("command-" + index);
assert.equal(capped.entries.length, 100);
assert.equal(capped.entries[0], "command-30");
assert.deepEqual(
  tokenizeTerminalCommand('npm run "dev mode" -- --host \'127.0.0.1\''),
  ["npm", "run", "dev mode", "--", "--host", "127.0.0.1"]
);
assert.deepEqual(tokenizeTerminalCommand("   "), []);
console.log("PASS: terminal history persistence, navigation, limits and quoted command parsing.");
