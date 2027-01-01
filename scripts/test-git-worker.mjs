import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerPath = path.join(repositoryRoot, "app/src/main/assets/node-runtime/git-worker.cjs");
const packageRoot = path.join(repositoryRoot, "editor/node_modules/isomorphic-git");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "tsstudio-git-test-"));
const workspace = path.join(temporary, "workspace");
await fs.mkdir(workspace, { recursive: true });

async function run(operation, fields = {}) {
  const worker = new Worker(workerPath, {
    workerData: {
      root: workspace,
      packageRoot,
      command: { operation, ...fields }
    }
  });
  const messages = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error("Git operation timed out: " + operation));
    }, 15000);
    worker.on("message", (message) => {
      messages.push(message);
      if (message.type === "finished") {
        clearTimeout(timer);
        const failure = messages.find((item) => item.type === "error");
        const result = messages.find((item) => item.type === "result");
        worker.terminate().catch(() => {});
        if (message.code !== 0 || failure) {
          reject(new Error(failure?.message || "Git operation failed: " + operation));
        } else {
          resolve(result?.result);
        }
      }
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

try {
  const initialized = await run("init");
  assert.equal(initialized.branch, "main");

  await fs.writeFile(path.join(workspace, "README.md"), "# TS Studio\n");
  await fs.mkdir(path.join(workspace, "node_modules"), { recursive: true });
  await fs.writeFile(path.join(workspace, "node_modules", "ignored-by-studio.txt"), "not staged\n");

  const initialStatus = await run("status");
  assert.equal(initialStatus.branch, "main");
  assert.ok(initialStatus.files.some((item) =>
    item.path === "README.md" && item.state === "untracked"
  ), "New files should be reported as untracked.");
  assert.ok(!initialStatus.files.some((item) => item.path.startsWith("node_modules/")),
    "node_modules should not appear in TS Studio's source-control view.");

  const staged = await run("stage");
  assert.ok(staged.changed >= 1);
  assert.ok(staged.status.files.some((item) => item.path === "README.md" && item.staged));

  await run("unstage");
  const unstaged = await run("status");
  assert.ok(unstaged.files.some((item) => item.path === "README.md" && item.state === "untracked"),
    "Unstage should restore a new file to the untracked state.");

  await run("stage");
  const firstCommit = await run("commit", {
    message: "Initial project commit",
    authorName: "TS Studio Test",
    authorEmail: "test@example.com"
  });
  assert.match(firstCommit.oid, /^[a-f0-9]{40}$/);

  await fs.appendFile(path.join(workspace, "README.md"), "Compiler and Git support.\n");
  const modified = await run("status");
  assert.ok(modified.files.some((item) => item.path === "README.md" && item.state === "modified"));

  await run("stage");
  await run("commit", {
    message: "Add feature note",
    authorName: "TS Studio Test",
    authorEmail: "test@example.com"
  });
  const history = await run("log");
  assert.equal(history.length, 2);
  assert.equal(history[0].message, "Add feature note");

  const branches = await run("branches");
  assert.ok(branches.branches.includes("main"));
  const created = await run("checkout", { branch: "feature/git-worker-test", createBranch: true });
  assert.equal(created.branch, "feature/git-worker-test");
  const branchState = await run("branches");
  assert.equal(branchState.current, "feature/git-worker-test");

  await run("remote_add", {
    remote: "origin",
    url: "https://github.com/example/ts-studio-test.git"
  });
  const remotes = await run("remote_list");
  assert.ok(remotes.some((item) => item.remote === "origin"));
  await run("remote_remove", { remote: "origin" });
  const noRemotes = await run("remote_list");
  assert.equal(noRemotes.length, 0);

  await assert.rejects(
    run("remote_add", { remote: "unsafe", url: "https://user:password@example.com/repo.git" }),
    /HTTPS URLs without embedded credentials/
  );
  await assert.rejects(
    run("clone", { folder: "../outside", url: "https://github.com/example/test.git" }),
    /Invalid repository folder path/
  );
  console.log("PASS: Git init/status/stage/unstage/commit/log/branches/checkout/remotes and path/auth safety.");
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
