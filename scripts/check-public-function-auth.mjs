/**
 * Public Convex queries and mutations must be registered with convex/lib/functions,
 * which requires an `access` decision. Importing the raw builders from
 * `_generated/server` skips that check.
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve("convex");
const allowed = new Set([path.normalize("convex/lib/functions.ts")]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "_generated" || entry.name === "node_modules") continue;
      walk(full, out);
    } else if (entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

const errors = [];
const importRe = /import\s+(type\s+)?\{([^}]+)\}\s+from\s+(['"])[^'"]*_generated\/server\3/g;

for (const file of walk(root)) {
  const rel = path.relative(process.cwd(), file);
  if (allowed.has(path.normalize(rel))) continue;
  const source = fs.readFileSync(file, "utf8");
  let match;
  while ((match = importRe.exec(source))) {
    if (match[1]) continue;
    const names = match[2]
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => part.replace(/^type\s+/, ""))
      .map((part) => part.split(/\s+as\s+/)[0].trim());
    const banned = names.filter((name) => name === "query" || name === "mutation");
    if (banned.length > 0) {
      errors.push(`${rel} imports ${banned.join(", ")} from _generated/server`);
    }
  }
}

if (errors.length > 0) {
  console.error("Public query and mutation builders must come from convex/lib/functions:");
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}

console.log("Public Convex functions use the access wrapper.");
