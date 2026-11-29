import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";

const pack = new URL("../scripts/pack.mjs", import.meta.url);
const entry = new URL("../server/personal/index.ts", import.meta.url);

test("pack rejects an unknown package mode before attempting to build", (t) => {
  const cwd = mkdtempSync(join(process.env.TMPDIR ?? ".", "fieldline-pack-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [pack.pathname], {
    cwd, env: { FIELDLINE_PACKAGE_MODE: "judeg" }, encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /FIELDLINE_PACKAGE_MODE must be product or judge/);
  assert.doesNotMatch(result.stderr, /Cannot find module/);
});

test("the stock public mode leaves shared fixtures unchanged and creates no database on disk", async (t) => {
  const cwd = mkdtempSync(join(process.env.TMPDIR ?? ".", "fieldline-public-"));
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((done) => probe.close(() => done()));
  const base = `http://127.0.0.1:${address.port}`;
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), entry.pathname, "--public-demo"], {
    cwd, env: { PATH: process.env.PATH, PERSONAL_PORT: String(address.port) },
  });
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    await exited;
    rmSync(cwd, { recursive: true, force: true });
  });
  let output = "";
  child.stderr.on("data", chunk => output += chunk);
  child.stdout.on("data", chunk => output += chunk);
  let health: Response | undefined;
  for (let i = 0; i < 100 && !health && child.exitCode === null; i++) {
    health = await fetch(base + "/api/health").catch(() => undefined);
    if (!health) await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert(health?.ok, output);
  assert.equal((await health.json()).publicPreview, true);
  const post = (path: string, body: object, token?: string) => fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    body: JSON.stringify(body),
  });
  const oversized = await post("/api/pair/status", { id: "f".repeat(16384) });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get("cache-control"), "no-store");
  const { id, code } = await (await post("/api/pair", {})).json();
  assert.equal((await post("/api/pair/approve", { code })).status, 200);
  const { token } = await (await post("/api/pair/status", { id })).json();
  assert.match(token, /^[a-f0-9]{64}$/);
  const dialogs = async () => (await fetch(base + "/api/glasses/dialogs", { headers: { Authorization: "Bearer " + token } })).json();
  const before = await dialogs();
  assert.equal((await post("/api/watch", { ids: [] }, token)).status, 404);
  assert.equal((await post("/api/glasses/chats/demo:maya/read", { messageId: 11 }, token)).status, 404);
  assert.equal((await post("/api/glasses/action", {
    confirmed: true, operationId: "fixture-confirmation", revision: "",
    action: { kind: "send", chatId: "demo:maya", messageId: 0, text: "Synthetic draft" },
  }, token)).status, 404);
  assert.deepEqual(await dialogs(), before);
  assert.equal((await post("/api/logout", {}, token)).status, 200);
  assert.equal((await fetch(base + "/api/glasses/dialogs", { headers: { Authorization: "Bearer " + token } })).status, 401);
  assert.equal(existsSync(join(cwd, ".data")), false);
});
