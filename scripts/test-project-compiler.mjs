import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProjectCompiler } from "../editor/src/project-compiler.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const typeRoot = path.join(root, "editor", "public", "types");
const files = new Map([
  ["tsconfig.json", JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "CommonJS",
      strict: true,
      outDir: "dist",
      rootDir: "src",
      types: []
    },
    include: ["src/**/*.ts"]
  }, null, 2)],
  ["src/index.ts", "import { greet } from './greet';\nconsole.log(greet('TS Studio'));\n"],
  ["src/greet.ts", "export function greet(name: string): string { return 'Hello ' + name; }\n"]
]);
const written = new Map();
function collect(directory, relative = "") {
  const results = [];
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const rel = relative ? relative + "/" + item.name : item.name;
    const absolute = path.join(directory, item.name);
    if (item.isDirectory()) results.push(...collect(absolute, rel));
    else if (item.name.endsWith(".d.ts") || item.name === "package.json") results.push(rel);
  }
  return results;
}
const bundledTypes = collect(typeRoot);
const bridge = {
  listFiles() {
    return JSON.stringify({ ok: true, files: [...files.keys()].map((filePath) => ({
      path: filePath, isDirectory: false
    })) });
  },
  listProjectTypeFiles() { return JSON.stringify({ ok: true, files: [] }); },
  listTypeFiles() { return JSON.stringify({ ok: true, files: bundledTypes }); },
  readTypeFile(relativePath) {
    const target = path.resolve(typeRoot, relativePath);
    if (!target.startsWith(typeRoot + path.sep) || !fs.existsSync(target)) {
      return JSON.stringify({ ok: false, message: "Not found: " + relativePath });
    }
    return JSON.stringify({ ok: true, content: fs.readFileSync(target, "utf8") });
  },
  readFile(filePath) {
    return files.has(filePath)
      ? JSON.stringify({ ok: true, content: files.get(filePath) })
      : JSON.stringify({ ok: false });
  },
  saveFile(filePath, content) {
    written.set(filePath, content);
    return JSON.stringify({ ok: true, message: "Saved" });
  }
};

const compiler = createProjectCompiler({ bridge });
const checked = compiler.check();
assert.equal(checked.ok, true, "Valid multi-file project should type-check: " +
  JSON.stringify(checked.diagnostics.slice(0, 5)));
assert.equal(checked.files, 2, "Both configured source files should be included.");

const built = compiler.build();
assert.equal(built.ok, true, "Valid project should compile.");
assert.ok(written.has("dist/index.js"), "Compiler should emit the project entry.");
assert.ok(written.has("dist/greet.js"), "Compiler should emit the imported module.");
assert.match(written.get("dist/index.js") || "", /require\(["']\.\/greet["']\)/,
  "The configured CommonJS module format should be preserved.");

files.set("src/greet.ts", "export function greet(name: string): number { return name; }\n");
const broken = compiler.check();
assert.equal(broken.ok, false, "Cross-file type mismatch should fail project check.");
assert.ok(broken.diagnostics.some((item) =>
  item.file === "src/greet.ts" && item.severity === "error"
), "Diagnostic should identify the file containing the type error.");
console.log("PASS: tsconfig parsing, multi-file project diagnostics, cross-file type checking and JS emit.");
