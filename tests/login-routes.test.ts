import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import express from "express";
import { JSDOM } from "jsdom";
import { DemoClient, LoginManager, realTimers, type LoginOptions } from "../server/personal/login.js";
import { loginRoutes } from "../server/personal/login-routes.js";
import { FakeTimers } from "./helpers/fake-timers.js";
import { FakeTelegram } from "./helpers/fake-telegram.js";

async function serve(
  manager: LoginManager,
  routeOptions: Parameters<typeof loginRoutes>[1] = {},
  health: { synthetic?: boolean } = {},
) {
  const app = express();
  app.use(express.json());
  const page = await readFile(new URL("./helpers/login-fixture.html", import.meta.url), "utf8");
  app.get("/login", (_req, res) => res.type("html").send(page));
  app.get("/api/health", (_req, res) =>
    res.json({
      ok: true,
      mode: health.synthetic ? "personal-demo" : "personal",
      synthetic: !!health.synthetic,
    }),
  );
  app.use("/api", loginRoutes(manager, routeOptions));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + "/api" + path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  return {
    base,
    call,
    close: async () => {
      await manager.cancelAll();
      await new Promise((r) => server.close(r));
    },
  };
}
function liveOptions(timers: FakeTimers): LoginOptions {
  return {
    apiId: 1,
    apiHash: "h",
    demo: false,
    timers,
    createClient: () => new FakeTelegram(timers.now),
    persist: async () => {},
    onAuthorized: async () => {},
  };
}

test("login routes: explicit new starts are rate-limited per IP and the window resets", async () => {
  const timers = new FakeTimers();
  const s = await serve(new LoginManager(liveOptions(timers)), { now: timers.now, startLimit: 2 });
  try {
    const first = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(first.status, 201);
    assert.equal((await s.call("POST", "/login/qr/start", { explicit: true })).status, 200); // reuse is free
    assert.equal((await s.call("POST", `/login/${first.body.id}/cancel`, {})).body.state, "cancelled");
    const second = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(second.status, 201);
    await s.call("POST", `/login/${second.body.id}/cancel`, {});
    const third = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(third.status, 429);
    assert.match(third.body.error, /Too many sign-in attempts/);
    await timers.advance(60_000);
    assert.equal((await s.call("POST", "/login/qr/start", { explicit: true })).status, 201);
  } finally {
    await s.close();
  }
});

test("login routes: many status polls and page loads do not trip the start limit", async () => {
  const timers = new FakeTimers();
  const s = await serve(new LoginManager(liveOptions(timers)), { now: timers.now, startLimit: 2 });
  try {
    const first = await s.call("POST", "/login/qr/start", {});
    assert.equal(first.status, 201);
    for (let i = 0; i < 40; i++) {
      const page = await fetch(s.base + "/login");
      assert.equal(page.status, 200);
      await page.text();
      const poll = await s.call("GET", "/login/" + first.body.id);
      assert.equal(poll.status, 200, "status GET must not share the start budget");
      const reuse = await s.call("POST", "/login/qr/start", {});
      assert.equal(reuse.status, 200);
      assert.equal(reuse.body.id, first.body.id);
    }
    await s.call("POST", `/login/${first.body.id}/cancel`, {});
    const a = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(a.status, 201);
    await s.call("POST", `/login/${a.body.id}/cancel`, {});
    const b = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(b.status, 201);
    await s.call("POST", `/login/${b.body.id}/cancel`, {});
    const blocked = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.error, /Too many sign-in attempts/);
  } finally {
    await s.close();
  }
});

test("login routes: auto-starts after a finished attempt never trip the start limit", async () => {
  const timers = new FakeTimers();
  const manager = new LoginManager({
    apiId: 0,
    apiHash: "",
    demo: true,
    timers,
    createClient: () => new DemoClient(timers, 3_000),
    persist: async () => {},
    onAuthorized: async () => {},
  });
  const s = await serve(manager, { now: timers.now, startLimit: 2 });
  try {
    const ids = new Set<string>();
    for (let i = 0; i < 15; i++) {
      const page = await fetch(s.base + "/login");
      assert.equal(page.status, 200);
      await page.text();
      const start = await s.call("POST", "/login/qr/start", {});
      assert.notEqual(start.status, 429, `auto-start ${i + 1} was locked out`);
      assert.ok(start.status === 200 || start.status === 201);
      const attempt = manager.get(start.body.id);
      assert.ok(attempt);
      await attempt.idle();
      await timers.advance(3_000);
      await attempt.idle();
      const done = await s.call("GET", "/login/" + start.body.id);
      assert.equal(done.body.state, "done", `auto-start ${i + 1} did not finish`);
      ids.add(start.body.id);
    }
    assert.equal(ids.size, 15);

    const live = await s.call("POST", "/login/qr/start", {});
    assert.equal(live.status, 201);
    const busy = await s.call("POST", "/login/phone/start", { phone: "+15555550100" });
    assert.equal(busy.status, 429);
    assert.match(busy.body.error, /already in progress/);

    await s.call("POST", `/login/${live.body.id}/cancel`, {});
    const first = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(first.status, 201);
    await s.call("POST", `/login/${first.body.id}/cancel`, {});
    const second = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(second.status, 201);
    await s.call("POST", `/login/${second.body.id}/cancel`, {});
    const blocked = await s.call("POST", "/login/qr/start", { explicit: true });
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.error, /Too many sign-in attempts/);
  } finally {
    await s.close();
  }
});

test("login routes: status polls have a separate high cap, not the start message", async () => {
  const timers = new FakeTimers();
  const s = await serve(new LoginManager(liveOptions(timers)), {
    now: timers.now,
    pollLimit: 3,
    startLimit: 6,
  });
  try {
    const { body } = await s.call("POST", "/login/qr/start", {});
    assert.equal((await s.call("GET", "/login/" + body.id)).status, 200);
    assert.equal((await s.call("GET", "/login/" + body.id)).status, 200);
    assert.equal((await s.call("GET", "/login/" + body.id)).status, 200);
    const tripped = await s.call("GET", "/login/" + body.id);
    assert.equal(tripped.status, 429);
    assert.match(tripped.body.error, /Too many requests/);
    assert.doesNotMatch(tripped.body.error, /sign-in attempts/);
  } finally {
    await s.close();
  }
});

test("login routes: concurrent session cap rejects a second attempt until the first ends", async () => {
  const timers = new FakeTimers();
  const s = await serve(new LoginManager({ ...liveOptions(timers), maxActive: 1 }), { now: timers.now });
  try {
    const qr = await s.call("POST", "/login/qr/start", {});
    const phone = await s.call("POST", "/login/phone/start", { phone: "+15555550100" });
    assert.equal(phone.status, 429);
    assert.match(phone.body.error, /already in progress/);
    const cancelled = await s.call("POST", `/login/${qr.body.id}/cancel`, {});
    assert.equal(cancelled.body.state, "cancelled");
    const again = await s.call("POST", "/login/phone/start", { phone: "+15555550100" });
    assert.equal(again.status, 201);
  } finally {
    await s.close();
  }
});

test("login routes: validation, unknown attempts and demo-only scan", async () => {
  const timers = new FakeTimers();
  const s = await serve(new LoginManager(liveOptions(timers)), { now: timers.now });
  try {
    assert.equal((await s.call("POST", "/login/phone/start", { phone: "call me" })).status, 400);
    assert.equal((await s.call("GET", "/login/nope")).status, 404);
    const { body } = await s.call("POST", "/login/qr/start", {});
    assert.equal((await s.call("POST", `/login/${body.id}/simulate-scan`, {})).status, 404);
    assert.equal((await s.call("POST", `/login/${body.id}/password`, { password: "" })).status, 400);
  } finally {
    await s.close();
  }
});

test("login page (jsdom, demo server): QR is an <img> data URL and the flow reaches Signed in as Demo User", async () => {
  const manager = new LoginManager({
    apiId: 0,
    apiHash: "",
    demo: true,
    timers: realTimers,
    createClient: () => new DemoClient(realTimers, 60_000), // scan by button
    persist: async () => {
      throw new Error("demo must not persist");
    },
    onAuthorized: async () => {
      throw new Error("demo must not hand off");
    },
  });
  const s = await serve(manager, {}, { synthetic: true });
  const dom = await JSDOM.fromURL(s.base + "/login", {
    runScripts: "dangerously",
    beforeParse(window) {
      const w = window as unknown as { fetch: typeof fetch; FIELDLINE_LOGIN_POLL_MS: number };
      w.fetch = (input, init) => fetch(new URL(String(input), s.base), init);
      w.FIELDLINE_LOGIN_POLL_MS = 50;
    },
  });
  const doc = dom.window.document;
  const waitFor = async (cond: () => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error("timed out; status: " + doc.getElementById("status")?.textContent);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  try {
    await waitFor(() =>
      /Demo mode, no Telegram connection/.test(doc.getElementById("status")?.textContent ?? ""),
    );
    assert.doesNotMatch(doc.getElementById("status")!.textContent ?? "", /Connecting to Telegram/);
    await waitFor(() => !!doc.querySelector("#qr-image img"));
    const img = doc.querySelector("#qr-image img") as HTMLImageElement;
    assert.equal(img.tagName, "IMG");
    assert.match(img.getAttribute("src") ?? "", /^data:image\/png;base64,[A-Za-z0-9+/=]{100,}$/);
    assert.equal(img.getAttribute("alt"), "Telegram sign-in QR code");
    assert.equal(doc.getElementById("qr-image")!.textContent, "", "no raw data URL text");
    assert.equal(doc.getElementById("qr-demo")!.classList.contains("hidden"), false);
    (doc.getElementById("simulate-scan") as HTMLButtonElement).click();
    await waitFor(() => /Signed in as Demo User/.test(doc.getElementById("status")!.textContent ?? ""));
    assert.equal(doc.getElementById("done-link")!.classList.contains("hidden"), false);
    // UX pass SHOULD 9: demo auto-pairs, so the link just opens the glasses; tabs hide once signed in.
    assert.equal(doc.getElementById("done-link")!.textContent, "Open your glasses");
    assert.equal(doc.querySelector(".method-tabs")!.classList.contains("hidden"), true);
    assert.equal(manager.active().length, 0);
  } finally {
    dom.window.close();
    await s.close();
  }
});

test("login page (jsdom, demo server): phone path with a wrong code re-prompts, then signs in", async () => {
  const manager = new LoginManager({
    apiId: 0,
    apiHash: "",
    demo: true,
    createClient: () => new DemoClient(realTimers, 60_000),
    persist: async () => {},
    onAuthorized: async () => {},
  });
  const s = await serve(manager, {}, { synthetic: true });
  const dom = await JSDOM.fromURL(s.base + "/login", {
    runScripts: "dangerously",
    beforeParse(window) {
      const w = window as unknown as { fetch: typeof fetch; FIELDLINE_LOGIN_POLL_MS: number };
      w.fetch = (input, init) => fetch(new URL(String(input), s.base), init);
      w.FIELDLINE_LOGIN_POLL_MS = 50;
    },
  });
  const doc = dom.window.document;
  const $ = (id: string) => doc.getElementById(id)!;
  const status = () => $("status").textContent ?? "";
  const waitFor = async (cond: () => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error("timed out; status: " + status());
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const submit = (id: string) =>
    $(id).dispatchEvent(new dom.window.Event("submit", { cancelable: true, bubbles: true }));
  try {
    await waitFor(() => !!doc.querySelector("#qr-image img"));
    (doc.querySelector('[data-method="phone"]') as HTMLButtonElement).click();
    await waitFor(() => !$("phone-form").classList.contains("hidden"));
    await waitFor(() => manager.active().length === 0); // QR attempt cancelled by the switch
    ($("phone-number") as HTMLInputElement).value = "+15555550100";
    submit("phone-form");
    await waitFor(() => !$("code-form").classList.contains("hidden"));
    assert.match(status(), /Demo mode: enter any 5-digit code/);
    ($("phone-code") as HTMLInputElement).value = "00000";
    submit("code-form");
    await waitFor(() => /not right/.test(status()));
    assert.equal($("code-form").classList.contains("hidden"), false);
    ($("phone-code") as HTMLInputElement).value = "24680";
    submit("code-form");
    await waitFor(() => /Signed in as Demo User/.test(status()));
  } finally {
    dom.window.close();
    await s.close();
  }
});
