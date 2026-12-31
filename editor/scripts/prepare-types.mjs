import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const editorRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeTypesSource = path.join(editorRoot, "node_modules", "@types", "node");
const undiciTypesSource = path.join(editorRoot, "node_modules", "undici-types");
// @typescript/typescript6 is a compatibility wrapper; the real TypeScript 6 package is its @typescript/old dependency.
const typescriptLibSource = path.join(editorRoot, "node_modules", "@typescript", "old", "lib");
const destination = path.join(editorRoot, "public", "types");

async function requireDirectory(directory, label) {
  try {
    if (!(await fs.stat(directory)).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Error("Missing " + label + " at " + directory + ". Run npm install first.");
  }
}

async function copyDeclarations(source, target, acceptFile) {
  const stat = await fs.stat(source);
  if (!stat.isDirectory()) {
    if (acceptFile(source)) {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(source, target);
    }
    return;
  }
  await fs.mkdir(target, { recursive: true });
  for (const child of await fs.readdir(source, { withFileTypes: true })) {
    if (child.isSymbolicLink()) continue;
    const sourcePath = path.join(source, child.name);
    const targetPath = path.join(target, child.name);
    if (child.isDirectory()) await copyDeclarations(sourcePath, targetPath, acceptFile);
    else if (acceptFile(sourcePath)) await fs.copyFile(sourcePath, targetPath);
  }
}

await requireDirectory(nodeTypesSource, "@types/node");
await requireDirectory(undiciTypesSource, "undici-types");
await requireDirectory(typescriptLibSource, "TypeScript standard library");
await fs.rm(destination, { recursive: true, force: true });
await fs.mkdir(destination, { recursive: true });

const declarationOrPackage = (file) => file.endsWith(".d.ts") || path.basename(file) === "package.json";
await copyDeclarations(nodeTypesSource, path.join(destination, "node"), declarationOrPackage);
await copyDeclarations(undiciTypesSource, path.join(destination, "undici-types"), declarationOrPackage);

const libDestination = path.join(destination, "lib");
await fs.mkdir(libDestination, { recursive: true });
let libraryCount = 0;
for (const entry of await fs.readdir(typescriptLibSource, { withFileTypes: true })) {
  if (!entry.isFile() || !/^lib\..+\.d\.ts$/.test(entry.name)) continue;
  await fs.copyFile(path.join(typescriptLibSource, entry.name), path.join(libDestination, entry.name));
  libraryCount += 1;
}
if (libraryCount < 20) throw new Error("TypeScript standard library bundle looks incomplete (" + libraryCount + " files).");
console.log("Prepared official Node.js 24 type declarations and " + libraryCount + " TypeScript library files.");
