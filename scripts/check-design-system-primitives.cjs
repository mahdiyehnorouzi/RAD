#!/usr/bin/env node
/**
 * RAD-234 guard: raw HTML form controls in feature/app UI must use @rad/ui.
 * Default: only files changed vs base (PR-safe). Pass --all to scan entire trees.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SCAN_ROOTS = [
  "apps/storefront/features",
  "apps/storefront/components",
  "apps/admin/features",
  "apps/admin/components",
];

const ALLOW_PREFIXES = [path.join(ROOT, "packages/ui")];

const EXT = new Set([".tsx", ".jsx"]);

function gitChangedFiles(base) {
  const out = execSync(`git diff --name-only ${base}...HEAD`, {
    cwd: ROOT,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && EXT.has(path.extname(line)));
}

function gitWorkingTreeFiles() {
  const out = execSync(
    "git diff --name-only HEAD && git diff --name-only --cached",
    {
      cwd: ROOT,
      encoding: "utf8",
    },
  );
  const untracked = execSync("git ls-files --others --exclude-standard", {
    cwd: ROOT,
    encoding: "utf8",
  });
  const combined = `${out}\n${untracked}`;
  return combined
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && EXT.has(path.extname(line)));
}

function gitStagedFiles() {
  const out = execSync("git diff --name-only --cached", {
    cwd: ROOT,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && EXT.has(path.extname(line)));
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (EXT.has(path.extname(name))) out.push(full);
  }
}

function inScanRoots(rel) {
  return SCAN_ROOTS.some((root) => rel.startsWith(root + "/"));
}

function violationsIn(text) {
  const found = [];
  if (/<input[^>]+type\s*=\s*["']file["']/i.test(text)) {
    found.push('raw <input type="file"> — use FileInput from @rad/ui');
  }
  if (/<select\b/.test(text)) {
    found.push("raw <select> — use NativeSelect from @rad/ui");
  }
  if (/<textarea\b/.test(text)) {
    found.push("raw <textarea> — use TextArea from @rad/ui");
  }
  if (/<input[^>]+type\s*=\s*["']radio["']/i.test(text)) {
    found.push('raw <input type="radio"> — use Radio from @rad/ui');
  }
  if (/<input[^>]+type\s*=\s*["']checkbox["']/i.test(text)) {
    found.push('raw <input type="checkbox"> — use Checkbox from @rad/ui');
  }
  return found;
}

function isAllowed(file) {
  const normalized = path.normalize(file);
  return ALLOW_PREFIXES.some((prefix) =>
    normalized.startsWith(prefix + path.sep),
  );
}

const args = process.argv.slice(2);
const all = args.includes("--all");
const workingTree = args.includes("--working-tree");
const stagedOnly = args.includes("--staged");
const baseIdx = args.indexOf("--base");
const base =
  baseIdx >= 0
    ? args[baseIdx + 1]
    : process.env.DESIGN_SYSTEM_BASE_SHA || "origin/main";

let relFiles;
if (all) {
  const abs = [];
  for (const rel of SCAN_ROOTS) walk(path.join(ROOT, rel), abs);
  relFiles = abs.map((f) => path.relative(ROOT, f));
} else if (workingTree) {
  relFiles = gitWorkingTreeFiles().filter(inScanRoots);
} else if (stagedOnly) {
  relFiles = gitStagedFiles().filter(inScanRoots);
} else {
  relFiles = gitChangedFiles(base).filter(inScanRoots);
}

if (!all && !workingTree && !stagedOnly && relFiles.length === 0) {
  const wt = gitWorkingTreeFiles().filter(inScanRoots);
  if (wt.length) {
    console.warn(
      "check-design-system-primitives: no files in branch diff; pass --working-tree or --staged to scan uncommitted changes.",
    );
  }
}

const problems = [];
for (const rel of relFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full) || isAllowed(full)) continue;
  const text = fs.readFileSync(full, "utf8");
  const violations = violationsIn(text);
  for (const msg of violations) problems.push(`${rel}: ${msg}`);
}

if (problems.length) {
  console.error("Design system violations (RAD-234):\n");
  for (const line of problems) console.error(`  - ${line}`);
  process.exit(1);
}

console.log(
  `check-design-system-primitives: ok (${relFiles.length} file${relFiles.length === 1 ? "" : "s"} checked)`,
);
