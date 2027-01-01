"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { workerData, parentPort } = require("node:worker_threads");

const root = fs.realpathSync(workerData.root);
const packageRoot = path.resolve(workerData.packageRoot);
const packageRequire = createRequire(path.join(packageRoot, "package.json"));
const git = packageRequire("isomorphic-git");
const http = packageRequire("isomorphic-git/http/node");
const command = workerData.command || {};
const excluded = (file) => {
  const value = String(file || "").replace(/\\/g, "/");
  return value === "node_modules" || value.startsWith("node_modules/") ||
    value === ".tsstudio" || value.startsWith(".tsstudio/");
};

function emit(type, data = {}) {
  try { parentPort.postMessage({ type, ...data }); } catch {}
}
function output(level, text) {
  emit("output", { level, text: String(text).slice(0, 5000) });
}
function cleanMessage(error) {
  return String(error && (error.message || error) || "Git operation failed.")
    .replace(/https:\/\/[^:\s/]+:[^@\s/]+@/gi, "https://[credentials]@")
    .slice(0, 1500);
}
function safeRef(value, label = "branch") {
  const ref = String(value || "").trim();
  if (!ref || ref.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref) ||
      ref.includes("..") || ref.endsWith("/") || ref.endsWith(".") ||
      ref.includes("//") || ref.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))) {
    throw new Error("Invalid " + label + " name.");
  }
  return ref;
}
function safeRemote(value) {
  const remote = String(value || "origin").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(remote)) {
    throw new Error("Remote name must use letters, numbers, dots, underscores or hyphens.");
  }
  return remote;
}
function safeHttpsUrl(value) {
  const url = new URL(String(value || "").trim());
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password ||
      url.search || url.hash || url.port && url.port !== "443") {
    throw new Error("Git remotes must be HTTPS URLs without embedded credentials, query strings or fragments.");
  }
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname)) {
    throw new Error("Invalid HTTPS Git host.");
  }
  return url.href.replace(/\/$/, "");
}
function resolveDirectory(relative, allowNew = false) {
  const value = String(relative || ".").trim() || ".";
  if (value === ".") return root;
  if (value.length > 512 || path.isAbsolute(value) || value.includes("\\") ||
      value.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("Invalid repository folder path.");
  }
  const candidate = path.resolve(root, value);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    throw new Error("Repository folder is outside the project workspace.");
  }
  if (allowNew) {
    const parent = fs.realpathSync(path.dirname(candidate));
    if (parent !== root && !parent.startsWith(root + path.sep)) {
      throw new Error("Clone destination is outside the project workspace.");
    }
    if (fs.existsSync(candidate)) throw new Error("Clone destination already exists.");
    return candidate;
  }
  const real = fs.realpathSync(candidate);
  if (real !== root && !real.startsWith(root + path.sep)) {
    throw new Error("Repository folder is outside the project workspace.");
  }
  return real;
}
async function assertRepository(dir) {
  const marker = path.join(dir, ".git");
  try {
    const stat = await fs.promises.stat(marker);
    if (!stat.isDirectory()) throw new Error();
    await fs.promises.access(path.join(marker, "HEAD"), fs.constants.R_OK);
  } catch {
    throw new Error("No Git repository exists in this folder. Run Init or Clone first.");
  }
}
function authOptions() {
  const token = String(command.token || "").trim();
  if (!token) return {};
  if (token.length > 8192 || /[\r\n\0]/.test(token)) throw new Error("Invalid access token.");
  const username = String(command.username || "x-access-token").trim() || "x-access-token";
  if (username.length > 256 || /[\r\n\0]/.test(username)) throw new Error("Invalid Git username.");
  return { onAuth: () => ({ username, password: token }) };
}
function progress(operation) {
  let last = 0;
  return (event) => {
    const now = Date.now();
    if (now - last < 300) return;
    last = now;
    if (!event) return;
    const phase = event.phase || operation;
    const loaded = Number(event.loaded || 0);
    const total = Number(event.total || 0);
    output("info", total > 0
      ? phase + " · " + loaded + "/" + total
      : phase);
  };
}
async function status(dir) {
  await assertRepository(dir);
  const rows = await git.statusMatrix({
    fs, dir, ignored: false,
    filter: (file) => !excluded(file)
  });
  const files = [];
  const counts = { staged: 0, unstaged: 0, untracked: 0, deleted: 0, modified: 0 };
  for (const [file, head, workdir, stage] of rows) {
    if (head === workdir && head === stage) continue;
    const isUntracked = head === 0 && workdir === 2 && stage === 0;
    const isDeleted = workdir === 0;
    const isStaged = stage !== head;
    const isUnstaged = workdir !== stage;
    const state = isUntracked ? "untracked"
      : isDeleted ? (isStaged ? "staged deleted" : "deleted")
        : isStaged && isUnstaged ? "staged + modified"
          : isStaged ? (head === 0 ? "added" : "staged")
            : "modified";
    if (isStaged) counts.staged += 1;
    if (isUnstaged) counts.unstaged += 1;
    if (isUntracked) counts.untracked += 1;
    if (isDeleted) counts.deleted += 1;
    if (isUnstaged && !isDeleted && !isUntracked) counts.modified += 1;
    if (files.length < 500) files.push({ path: file, state, staged: isStaged, unstaged: isUnstaged });
  }
  const branch = await git.currentBranch({ fs, dir, fullname: false });
  return { branch: branch || "(detached HEAD)", counts, files, total: rows.filter((row) => row[1] !== row[2] || row[1] !== row[3]).length };
}
async function stageAll(dir) {
  await assertRepository(dir);
  const rows = await git.statusMatrix({ fs, dir, ignored: false, filter: (file) => !excluded(file) });
  if (rows.length > 20000) throw new Error("Repository contains more than 20,000 visible files; narrow the project or add .gitignore rules.");
  let changed = 0;
  for (const [filepath, head, workdir, stage] of rows) {
    if (head === workdir && head === stage) continue;
    if (workdir === 0) await git.remove({ fs, dir, filepath });
    else if (workdir !== stage) await git.add({ fs, dir, filepath });
    changed += 1;
  }
  return { changed, status: await status(dir) };
}
async function unstageAll(dir) {
  await assertRepository(dir);
  const rows = await git.statusMatrix({ fs, dir, ignored: false, filter: (file) => !excluded(file) });
  let changed = 0;
  for (const [filepath, head, , stage] of rows) {
    if (head !== stage) {
      // A newly staged file has no HEAD version to reset to; removing it from
      // the index leaves the working-tree file safely untracked.
      if (head === 0) await git.remove({ fs, dir, filepath });
      else await git.resetIndex({ fs, dir, filepath });
      changed += 1;
    }
  }
  return { changed, status: await status(dir) };
}
async function commit(dir) {
  await assertRepository(dir);
  const message = String(command.message || "").trim();
  const name = String(command.authorName || "").trim();
  const email = String(command.authorEmail || "").trim();
  if (!message || message.length > 2000 || /[\0]/.test(message)) {
    throw new Error("Enter a commit message (maximum 2,000 characters).");
  }
  if (!name || name.length > 120 || /[\r\n\0]/.test(name)) {
    throw new Error("Enter a valid Git author name.");
  }
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid Git author email address.");
  }
  const before = await git.statusMatrix({ fs, dir, filter: (file) => !excluded(file) });
  const staged = before.filter(([, head, , stage]) => head !== stage).length;
  if (!staged) throw new Error("Nothing is staged. Use Stage All before committing.");
  const oid = await git.commit({
    fs, dir, message,
    author: { name, email }
  });
  const branch = await git.currentBranch({ fs, dir, fullname: false });
  return { oid, branch: branch || "(detached HEAD)", staged };
}
async function listLog(dir) {
  await assertRepository(dir);
  const entries = await git.log({ fs, dir, depth: 40 });
  return entries.map(({ oid, commit }) => ({
    oid,
    message: String(commit.message || "").trim(),
    author: commit.author ? {
      name: commit.author.name,
      email: commit.author.email,
      timestamp: commit.author.timestamp
    } : null,
    timestamp: commit.author?.timestamp || commit.committer?.timestamp || 0
  }));
}
async function listBranches(dir) {
  await assertRepository(dir);
  const [branches, current] = await Promise.all([
    git.listBranches({ fs, dir }),
    git.currentBranch({ fs, dir, fullname: false })
  ]);
  return { current: current || "(detached HEAD)", branches };
}
async function checkout(dir) {
  await assertRepository(dir);
  const ref = safeRef(command.branch);
  if (command.createBranch === true) {
    await git.branch({ fs, dir, ref });
  }
  await git.checkout({ fs, dir, ref, track: false, force: false });
  return { branch: ref, status: await status(dir) };
}
async function remoteList(dir) {
  await assertRepository(dir);
  return git.listRemotes({ fs, dir });
}
async function run() {
  const operation = String(command.operation || "");
  const directory = operation === "clone"
    ? resolveDirectory(".", false)
    : resolveDirectory(command.directory || ".", false);
  const auth = authOptions();

  switch (operation) {
    case "init": {
      if (fs.existsSync(path.join(directory, ".git"))) {
        throw new Error("This folder is already a Git repository.");
      }
      await git.init({ fs, dir: directory, defaultBranch: "main" });
      return { message: "Git repository initialized.", branch: "main" };
    }
    case "status":
      return status(directory);
    case "stage":
      return stageAll(directory);
    case "unstage":
      return unstageAll(directory);
    case "commit":
      return commit(directory);
    case "log":
      return listLog(directory);
    case "branches":
      return listBranches(directory);
    case "checkout":
      return checkout(directory);
    case "remote_list":
      return remoteList(directory);
    case "remote_add": {
      await assertRepository(directory);
      const remote = safeRemote(command.remote);
      const url = safeHttpsUrl(command.url);
      await git.addRemote({ fs, dir: directory, remote, url });
      return { message: "Remote '" + remote + "' added.", remote, url };
    }
    case "remote_remove": {
      await assertRepository(directory);
      const remote = safeRemote(command.remote);
      await git.deleteRemote({ fs, dir: directory, remote });
      return { message: "Remote '" + remote + "' removed." };
    }
    case "clone": {
      const folder = String(command.folder || "repository").trim();
      const target = resolveDirectory(folder, true);
      const url = safeHttpsUrl(command.url);
      const branch = command.branch ? safeRef(command.branch) : undefined;
      output("info", "Cloning " + url + " into /" + path.relative(root, target));
      await git.clone({
        fs, http, dir: target, url,
        ...(branch ? { ref: branch, singleBranch: true } : {}),
        ...auth,
        onProgress: progress("clone")
      });
      return { message: "Repository cloned into /" + path.relative(root, target) + ".", directory: path.relative(root, target) };
    }
    case "fetch": {
      await assertRepository(directory);
      const remote = safeRemote(command.remote);
      const branch = command.branch ? safeRef(command.branch) : undefined;
      const result = await git.fetch({
        fs, http, dir: directory, remote,
        ...(branch ? { ref: branch } : {}),
        ...auth,
        onProgress: progress("fetch")
      });
      return { message: "Fetch completed.", remote, result };
    }
    case "pull": {
      await assertRepository(directory);
      const remote = safeRemote(command.remote);
      const branch = command.branch ? safeRef(command.branch) :
        await git.currentBranch({ fs, dir: directory, fullname: false });
      if (!branch) throw new Error("Select a branch before pulling while HEAD is detached.");
      const name = String(command.authorName || "").trim();
      const email = String(command.authorEmail || "").trim();
      if (!name || !email) throw new Error("Pull requires a Git author name and email.");
      const result = await git.pull({
        fs, http, dir: directory, remote, ref: safeRef(branch),
        author: { name, email },
        fastForwardOnly: true,
        ...auth,
        onProgress: progress("pull")
      });
      return { message: "Pull completed (fast-forward only).", result };
    }
    case "push": {
      await assertRepository(directory);
      const remote = safeRemote(command.remote);
      const branch = command.branch ? safeRef(command.branch) :
        await git.currentBranch({ fs, dir: directory, fullname: false });
      if (!branch) throw new Error("Select a branch before pushing while HEAD is detached.");
      const result = await git.push({
        fs, http, dir: directory, remote, ref: safeRef(branch),
        ...auth,
        onProgress: progress("push")
      });
      return { message: "Push completed.", result };
    }
    default:
      throw new Error("Unsupported Git operation: " + operation);
  }
}

(async () => {
  try {
    emit("started", { operation: String(command.operation || "") });
    const result = await run();
    emit("result", { operation: String(command.operation || ""), result });
    emit("finished", { code: 0 });
  } catch (error) {
    emit("error", { operation: String(command.operation || ""), message: cleanMessage(error) });
    emit("finished", { code: 1 });
  }
})();
