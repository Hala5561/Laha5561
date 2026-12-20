import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const gitignore = await readFile(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".gitignore"),
  "utf8"
);

assert.match(gitignore, /node_modules\//);
assert.match(gitignore, /\.env\*/);
assert.match(gitignore, /data\/\*\.json/);
console.log("gitignore checks passed");
