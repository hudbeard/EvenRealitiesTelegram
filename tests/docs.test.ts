import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";

const checker = fileURLToPath(new URL("../scripts/check-docs.mjs", import.meta.url));

function checkFixture(t: TestContext, files: Record<string, string>, untracked?: string) {
  const cwd = mkdtempSync(join(tmpdir(), "fieldline-docs-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  git("init", "-q");
  for (const [name, body] of Object.entries(files)) writeFileSync(join(cwd, name), body);
  git("add", "--", ...Object.keys(files));
  if (untracked) writeFileSync(join(cwd, untracked), "local only");
  return spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
}

test("docs check rejects a missing local target with a source line", (t) => {
  const result = checkFixture(t, { "README.md": "# Example\n\n[Guide](guide.md)\n" });
  assert.match(result.stderr, /README\.md:3:.*guide\.md/);
  assert.equal(result.status, 1);
});

test("docs check rejects a nonexistent Markdown heading anchor", (t) => {
  const result = checkFixture(t, { "README.md": "# Live mode\n\n[Old heading](#private-mode)\n" });
  assert.match(result.stderr, /README\.md:3:.*#private-mode.*no heading/);
  assert.equal(result.status, 1);
});

test("docs check ignores link examples in code and skips external URLs", (t) => {
  const result = checkFixture(t, {
    "README.md": "# README\n\n`[Example](missing.md)`\n\n~~~md\n[Example](missing.md)\n~~~\n\n[Site](https://example.invalid)\n",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("docs check accepts tracked images and relative Markdown anchors", (t) => {
  const result = checkFixture(t, {
    "README.md": "![UI](<Lens capture.png>)\n[Guide](guide.md#private-mode)\n",
    "Lens capture.png": "fixture",
    "guide.md": "# Private mode\n",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Checked 2 local links in 2 Markdown files/);
});

test("docs check rejects files that only exist locally", (t) => {
  const result = checkFixture(t, { "README.md": "![Local](not-tracked.png)\n" }, "not-tracked.png");
  assert.match(result.stderr, /README\.md:1:.*not-tracked\.png.*no tracked target/);
  assert.equal(result.status, 1);
});

test("all repository Markdown links resolve", () => {
  execFileSync(process.execPath, [checker], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "pipe" });
});
