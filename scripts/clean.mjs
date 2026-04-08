import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dirs = [
  path.join(root, "node_modules"),
  path.join(root, "server", "node_modules"),
  path.join(root, "client", "node_modules")
];

for (const dir of dirs) {
  try {
    rmSync(dir, { recursive: true, force: true });
    console.log("Removed:", path.relative(root, dir));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
