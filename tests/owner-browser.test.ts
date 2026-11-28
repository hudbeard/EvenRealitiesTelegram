import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { Store } from "../server/store.js";
import { LoginManager } from "../server/personal/login.js";
import { ownerApp } from "../server/personal/owner.js";
import { FakeTelegram } from "./helpers/fake-telegram.js";

test("private owner page waits for explicit Start, then links after Telegram QR approval", async () => {
  const persisted: string[] = [];
  const authorized: string[] = [];
  const client = new FakeTelegram(Date.now);
  const logins = new LoginManager({
    apiId: 1, apiHash: "test-hash", demo: false,
    createClient: () => client,
    persist: async (session) => { persisted.push(session); },
    onAuthorized: async (session) => { authorized.push(session); },
  });
  const store = new Store(":memory:");
  const key = "test-owner-key";
  const origin = new URL("http://127.0.0.1");
  const app = ownerApp({ origin, loopback: origin, key, store, logins, canLink: () => !persisted.length });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin.port = String((server.address() as AddressInfo).port);
  const authorization = "Basic " + Buffer.from("fieldline:" + key).toString("base64");
  let dom: JSDOM | undefined;
  try {
    const response = await fetch(new URL("/login", origin), { headers: { authorization } });
    const nonce = response.headers.get("content-security-policy")?.match(/nonce-([^']+)/)?.[1];
    assert.ok(nonce);
    const html = await response.text();
    assert.ok(html.includes(`nonce="${nonce}"`));
    dom = new JSDOM(html, {
      url: new URL("/login", origin).href,
      runScripts: "dangerously",
      beforeParse(window) {
        Object.assign(window, {
          AbortSignal,
          fetch: (path: string, init: RequestInit) => fetch(new URL(path, origin), {
            ...init, headers: { ...init.headers, authorization, Origin: origin.origin },
          }),
        });
      },
    });
    const doc = dom.window.document;
    async function until(predicate: () => boolean) {
      const deadline = Date.now() + 6000;
      while (!predicate() && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
      assert.ok(predicate(), doc.getElementById("status")?.textContent ?? "Owner UI did not advance.");
    }
    assert.equal(logins.active().length, 0);
    assert.equal(client.connects, 0);
    assert.equal(doc.querySelector("input"), null);
    (doc.getElementById("start") as HTMLButtonElement).click();
    await until(() => !!doc.querySelector("#qr[src^='data:image/png;base64,']"));
    assert.deepEqual(persisted, []);
    client.scan();
    await until(() => /Account linked/.test(doc.getElementById("status")!.textContent ?? ""));
    assert.deepEqual(persisted, ["SESSION-1"]);
    assert.deepEqual(authorized, ["SESSION-1"]);
    assert.equal(doc.querySelector("#qr[src]"), null);
  } finally {
    dom?.window.close();
    await logins.cancelAll();
    await new Promise<void>((done) => server.close(() => done()));
    store.close();
  }
});

test("expired pairing proofs and expired display bearers no longer authorize", () => {
  let now = 0;
  const store = new Store(":memory:", () => now);
  try {
    const expired = store.pair();
    now = expired.expiresAt;
    assert.equal(store.approve(expired.code), false);
    assert.throws(() => store.pairing(expired.id), { status: 410 });
    const current = store.pair();
    assert.equal(store.approve(current.code), true);
    const { token } = store.pairing(current.id);
    assert.ok(token);
    assert.equal(store.pairing(current.id).token, token);
    now = current.expiresAt;
    assert.throws(() => store.pairing(current.id), { status: 410 });
    assert.equal(store.authorize(token), true);
    now += 4 * 3600000;
    assert.equal(store.authorize(token), false);
  } finally {
    store.close();
  }
});
