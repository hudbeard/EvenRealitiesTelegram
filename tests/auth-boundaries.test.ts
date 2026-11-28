import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";

const entry = new URL("../server/personal/index.ts", import.meta.url);
async function port() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((done) => server.close(() => done()));
  return address.port;
}
async function start(t: TestContext, args: string[], env: NodeJS.ProcessEnv = {}) {
  const cwd = await mkdtemp(resolve(process.env.TMPDIR ?? ".", "fieldline-auth-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const [displayPort, ownerPort] = await Promise.all([port(), port()]);
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), entry.pathname, ...args], {
    cwd,
    env: { PATH: process.env.PATH, PERSONAL_PORT: String(displayPort), PERSONAL_OWNER_PORT: String(ownerPort), ...env },
  });
  const exited = once(child, "exit");
  let output = "";
  child.stderr.on("data", (chunk) => output += chunk);
  child.stdout.on("data", (chunk) => output += chunk);
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const base = `http://127.0.0.1:${displayPort}`;
  const owner = `http://127.0.0.1:${ownerPort}`;
  async function ready() {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) assert.fail(output);
      try { await fetch(base + "/api/health"); return; } catch {}
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.fail(`Backend did not start: ${output}`);
  }
  return { base, owner, cwd, exited, output: () => output, ready };
}
const post = (body: object = {}, headers: Record<string, string> = {}) => ({
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});

test("startup never implicitly selects live mode or binds a live wildcard listener", async (t) => {
  const implicit = await start(t, []);
  assert.equal((await Promise.race([implicit.exited, implicit.ready()]))?.[0], 1);
  const exposed = await start(t, ["--live"], { PERSONAL_HOST: "0.0.0.0" });
  assert.equal((await Promise.race([exposed.exited, exposed.ready()]))?.[0], 1);
});

test("public demo has no Telegram browser login, owner listener, or external integrations", async (t) => {
  const app = await start(t, ["--public-demo"], { STT_API_URL: "https://example.invalid", REPLY_AI_URL: "https://example.invalid", REPLY_AI_MODEL: "unused" });
  await app.ready();
  const health = await (await fetch(app.base + "/api/health")).json();
  assert.equal(health.synthetic, true);
  assert.equal(health.voiceEnabled, false);
  assert.equal(health.replyIdeasEnabled, false);
  assert.equal((await fetch(app.base + "/login")).status, 404);
  assert.equal((await fetch(app.base + "/api/login/qr/start", post())).status, 404);
  await assert.rejects(fetch(app.owner + "/login"));
});

test("owner browser QR is opt-in, authenticated, same-origin, and absent on the display listener", async (t) => {
  const locked = await start(t, ["--live"]);
  await locked.ready();
  const cliKey = await readFile(resolve(locked.cwd, ".data/personal-approval.key"), "utf8");
  const auth = (key: string) => ({ Authorization: "Basic " + Buffer.from(`fieldline:${key}`).toString("base64") });
  assert.equal((await fetch(locked.owner + "/login", { headers: auth(cliKey) })).status, 404);

  const app = await start(t, ["--live"], { PERSONAL_BROWSER_LOGIN: "true" });
  await app.ready();
  const key = await readFile(resolve(app.cwd, ".data/personal-approval.key"), "utf8");
  assert.equal((await fetch(app.base + "/login", { headers: auth(key) })).status, 404);
  assert.equal((await fetch(app.owner + "/login")).status, 401);
  const browser = await fetch(app.owner + "/login", { headers: auth(key) });
  assert.equal(browser.status, 200);
  assert.equal(browser.headers.get("cache-control"), "no-store");
  assert.match(await browser.text(), /Start Telegram QR/);
  const startQr = app.owner + "/api/login/qr/start";
  assert.equal((await fetch(startQr, post({ explicit: true }, { ...auth(key), Origin: "https://untrusted.example" }))).status, 403);
  assert.equal((await fetch(startQr, post({ explicit: true }, { Origin: app.owner }))).status, 401);
  const same = { ...auth(key), Origin: app.owner };
  assert.equal((await fetch(startQr, post({}, same))).status, 400);
  assert.equal((await fetch(app.owner + "/api/login/phone/start", post({}, same))).status, 404);
  assert.equal((await fetch(app.owner + "/api/login/test/password", post({}, same))).status, 404);
  assert.equal((await fetch(app.owner + "/api/login/test/simulate-scan", post({}, same))).status, 404);
});

test("live pairing uses separate approval and redemption proofs, and the owner can revoke displays", async (t) => {
  const app = await start(t, ["--live"]);
  await app.ready();
  const key = await readFile(resolve(app.cwd, ".data/personal-approval.key"), "utf8");
  const auth = { Authorization: "Basic " + Buffer.from(`fieldline:${key}`).toString("base64"), "X-Fieldline-CLI": "1" };
  const pair = await (await fetch(app.base + "/api/pair", post())).json();
  const getToken = (id: string) => fetch(app.base + "/api/pair/status", post({ id }));
  assert.match(pair.id, /^[0-9a-f]{64}$/);
  assert.match(pair.code, /^\d{6}$/);
  assert.deepEqual(await (await getToken(pair.id)).json(), { token: null });
  assert.equal((await fetch(app.base + "/api/pair/approve", post({ code: pair.code }, auth))).status, 404);
  assert.equal((await fetch(app.owner + "/api/pair/approve", post({ code: pair.code }))).status, 401);
  const approve = () => fetch(app.owner + "/api/pair/approve", post({ code: pair.code }, auth));
  assert.deepEqual(await (await approve()).json(), { approved: true });
  assert.deepEqual(await (await approve()).json(), { approved: false });
  assert.equal((await getToken(pair.code)).status, 410);
  assert.equal((await fetch(app.base + "/api/pair/" + pair.id)).status, 404);
  const { token } = await (await getToken(pair.id)).json();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.notEqual(token, pair.id);
  assert.equal((await fetch(app.base + "/api/dialogs")).status, 401);
  // A signed-out provider answers 503 only after display authorization passes.
  const dialogs = () => fetch(app.base + "/api/dialogs", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await dialogs()).status, 503);
  assert.equal((await fetch(app.owner + "/api/pair/revoke-all", post({}, auth))).status, 200);
  assert.equal((await dialogs()).status, 401);
  assert.equal((await getToken(pair.id)).status, 410);
});

test("display CORS accepts exact configured origins, with wildcard only for synthetic demo", async (t) => {
  const app = await start(t, ["--live"], { PERSONAL_ORIGIN: "https://fieldline.example,https://webview.example" });
  await app.ready();
  const preflight = (base: string, origin: string) => fetch(base + "/api/pair/status", {
    method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
  });
  const allowed = await preflight(app.base, "https://webview.example");
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://webview.example");
  assert.match(allowed.headers.get("access-control-allow-headers") ?? "", /authorization/i);
  assert.equal(allowed.headers.get("access-control-allow-credentials"), null);
  const denied = await preflight(app.base, "https://webview.example.evil.test");
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  const demo = await start(t, ["--public-demo"]);
  await demo.ready();
  assert.equal((await preflight(demo.base, "null")).headers.get("access-control-allow-origin"), "*");
});
