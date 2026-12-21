import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const gitignore = await readFile(path.join(root, ".gitignore"), "utf8");
for (const rule of ["node_modules/", "data/*.json", ".env"]) {
  assert.equal(gitignore.includes(rule), true, `missing gitignore rule ${rule}`);
}
console.log("gitignore ok");
