// Run via `npm exec -- tsx tests/owner-chromium.mjs`. No Telegram traffic.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";
import { LoginManager } from "../server/personal/login.ts";
import { ownerApp } from "../server/personal/owner.ts";
import { Store } from "../server/store.ts";
import { FakeTelegram } from "./helpers/fake-telegram.ts";

const origin = new URL("http://127.0.0.1");
const key = "owner-browser-fixture-only";
const authorization = "Basic " + Buffer.from("fieldline:" + key).toString("base64");
const store = new Store(":memory:");
const clients = [], persisted = [], authorized = [];
let finishSaving, markSaving;
const startedSaving = new Promise(resolve => { markSaving = resolve; });
const savingGate = new Promise(resolve => { finishSaving = resolve; });
const logins = new LoginManager({
  apiId: 1, apiHash: "unused-fixture", demo: false,
  createClient() { const client = new FakeTelegram(Date.now); clients.push(client); return client; },
  async persist(session) { markSaving(); await savingGate; persisted.push(session); },
  async onAuthorized(session) { store.revokeAll(); authorized.push(session); },
});
const app = ownerApp({ origin, loopback: origin, key, store, logins, canLink: () => !persisted.length });
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
origin.port = String(server.address().port);
let browser;
try {
  browser = await chromium.launch();
  const options = { viewport: { width: 390, height: 844 } };
  const outsider = await browser.newContext(options);
  const url = new URL("/login", origin).href;
  const anonymous = await outsider.request.get(url);
  assert.equal(anonymous.status(), 401);
  assert.match(anonymous.headers()["www-authenticate"], /^Basic realm="Fieldline owner"/);
  assert.equal((await outsider.request.post(new URL("/api/login/qr/start", origin).href, { data: { explicit: true } })).status(), 401);
  assert.equal((await outsider.request.post(new URL("/api/pair/approve", origin).href, { data: { code: "000000" } })).status(), 401);
  await outsider.close();
  const owner = await browser.newContext({ ...options, extraHTTPHeaders: { authorization } });
  const page = await owner.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(url);
  const start = page.getByRole("button", { name: "Start Telegram QR" });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  const qr = page.getByRole("img", { name: "Telegram sign-in QR code" });
  const status = text => page.getByRole("status").filter({ hasText: text }).waitFor({ timeout: 5000 });
  assert.equal(clients.length, 0);
  assert.equal(await page.locator("form, input").count(), 0);
  await start.click();
  await qr.waitFor();
  assert(await qr.evaluate(image => image.complete && image.naturalWidth > 0));
  assert.equal(clients.length, 1);
  const attempt = logins.active()[0];
  await page.reload();
  assert.equal(await qr.count(), 0, "reload does not start or render a sign-in implicitly");
  await start.click();
  await qr.waitFor();
  assert.equal(logins.active()[0], attempt, "explicit start resumes the pending QR after a reload");
  assert.equal(clients.length, 1);
  await cancel.click();
  await status(/Sign-in cancelled/);
  assert.equal(await page.locator("#qr[src]").count(), 0);
  assert.equal(logins.active().length, 0);
  assert.equal(clients[0].connected, false);
  assert.deepEqual(persisted, []);

  await start.click();
  await qr.waitFor();
  clients[1].twoFactor = true;
  clients[1].scan();
  await status(/two-step verification.*private terminal/);
  assert.match(await page.getByRole("status").innerText(), /npm run personal:login/);
  assert.equal(await page.locator("form, input, #qr[src]").count(), 0);
  assert.equal(logins.active().length, 0);
  assert.deepEqual(persisted, []);

  await start.click();
  await qr.waitFor();
  clients[2].scan();
  await startedSaving;
  await cancel.click();
  // The fake has authorized the device but saving is still in progress.
  // In this race the server returns `saving`, not `cancelled`.
  const shown = await page.getByRole("status").filter({ hasText: /Finishing account setup|Sign-in cancelled/ }).innerText();
  assert.match(shown, /Finishing account setup/);
  assert.equal(await start.isDisabled(), true);
  assert.equal(await cancel.count(), 0);
  assert.equal(await page.locator("#qr[src]").count(), 0);
  finishSaving();
  await status(/Account linked/);
  assert.equal(await start.count(), 0);
  assert.deepEqual(persisted, ["SESSION-1"]);
  assert.deepEqual(authorized, ["SESSION-1"]);
  const pairing = store.pair();
  assert.equal(store.pairing(pairing.id).token, null);
  const response = await owner.request.post(new URL("/api/pair/approve", origin).href, { headers: { Origin: origin.origin }, data: { code: pairing.code } });
  assert.deepEqual(await response.json(), { approved: true });
  assert(store.authorize(store.pairing(pairing.id).token));
  assert.deepEqual(errors, []);
  console.log("Private owner: unauthenticated requests rejected; explicit QR, reload/resume, cancel, fake 2FA fallback, fake authorization and owner pairing approval");
} finally {
  finishSaving();
  await browser?.close();
  await logins.cancelAll();
  await new Promise(resolve => server.close(resolve));
  store.close();
}
