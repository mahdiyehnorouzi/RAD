import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const script = join(
  process.cwd(),
  "scripts/check-design-system-primitives.cjs",
);

test("--working-tree scans feature files and reports a file count or violations", () => {
  try {
    const out = execFileSync("node", [script, "--working-tree"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    assert.match(out, /check-design-system-primitives: ok/);
    const count = Number(out.match(/(\d+) files? checked/)?.[1] ?? "0");
    assert.ok(count > 0, "expected at least one file on the working tree");
  } catch (error) {
    const output = String(error.stdout || error.stderr || error.message);
    assert.match(output, /Design system violations/);
    assert.match(output, /files? checked|violations/);
  }
});
