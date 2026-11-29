// Run after npm run build && npm run server:build. All data stays in disposable directories.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = await mkdtemp(
  join(process.env.FIELDLINE_QA_ROOT || tmpdir(), "fieldline-companion-"),
);
const children = [];
let browser;
async function port() {
  const socket = createServer();
  await new Promise((done, reject) =>
    socket.once("error", reject).listen(0, "127.0.0.1", done),
  );
  const { port } = socket.address();
  await new Promise((done) => socket.close(done));
  return port;
}
async function fixture(name) {
  const cwd = join(scratch, name);
  await mkdir(cwd);
  await symlink(resolve(root, "dist"), join(cwd, "dist"));
  const display = await port();
  let owner;
  do owner = await port();
  while (owner === display);
  const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    PERSONAL_PORT: String(display),
    PERSONAL_OWNER_PORT: String(owner),
  };
  const child = spawn(
    process.execPath,
    [resolve(root, "dist-server/server/personal/index.js"), `--${name}`],
    { cwd, env, stdio: "pipe" },
  );
  children.push(child);
  let logs = "";
  child.stderr.on("data", (data) => {
    logs += data;
  });
  child.stdout.on("data", (data) => {
    logs += data;
  });
  const base = `http://127.0.0.1:${display}`;
  for (let i = 0; i < 50 && child.exitCode === null; i++) {
    const response = await fetch(`${base}/api/health`).catch(() => null);
    if (response?.ok) {
      const health = await response.json();
      assert.equal(health.synthetic, name === "demo");
      assert.equal(health.telegramSignedIn, name === "demo");
      return base;
    }
    await delay(100);
  }
  throw new Error(`Fixture ${name} failed: ${logs}`);
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const title = (page, name) =>
  page.getByRole("heading", { name, exact: true }).waitFor();
async function open(base, width) {
  const page = await browser.newPage({
    viewport: { width, height: width > 700 ? 900 : 844 },
    isMobile: width < 700,
    hasTouch: width < 700,
  });
  page.setDefaultTimeout(4000);
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (["fetch", "xhr", "websocket"].includes(r.resourceType()))
      requests.push({ url: r.url(), method: r.method(), headers: r.headers() });
  });
  return {
    page,
    errors,
    requests,
    visit: () => page.goto(`${base}/personal.html`),
  };
}
async function layout(page, screenshot) {
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "no horizontal overflow",
  );
  if (process.env.FIELDLINE_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.FIELDLINE_SCREENSHOTS, `${screenshot}.png`),
      fullPage: !screenshot.startsWith("sample-"),
    });
}
try {
  const [live, demo] = await Promise.all([fixture("live"), fixture("demo")]);
  browser = await chromium.launch();
  for (const width of [320, 390, 1440]) {
    const { page, errors, requests, visit } = await open(live, width);
    await visit();
    await title(page, "Link Telegram on your server.");
    assert.equal(await button(page, "Generate pairing code").count(), 0);
    assert.equal(
      await page.locator("form, input[type=password], input[type=tel]").count(),
      0,
    );
    assert.match(
      await page.locator("#pair-panel").innerText(),
      /npm run personal:login/,
    );
    await layout(page, `setup-${width}`);
    const before = requests.length;
    const entrance = button(page, "Explore sample workspace");
    await entrance.click();
    const preview = page.getByRole("dialog", { name: "Sample workspace" });
    await preview.waitFor();
    await preview
      .getByRole("button", { name: /Prototype review moved/ })
      .click();
    assert.match(
      await preview.innerText(),
      /Let’s meet at 6:30 at the library instead/,
    );
    await preview.getByRole("button", { name: /Bring the prototype/ }).click();
    assert.match(
      await preview.innerText(),
      /Could you bring the prototype tomorrow/,
    );
    await layout(page, `sample-${width}`);
    await page.keyboard.press("Escape");
    assert(
      await entrance.evaluate((e) => e === document.activeElement),
      "closing returns keyboard focus to the demo entrance",
    );
    assert.equal(
      requests.length,
      before,
      "browser-only demo does not call any API or third party",
    );
    assert.equal(
      await page.evaluate(() => localStorage.length),
      0,
      "browser-only demo does not create a session",
    );
    assert.deepEqual(errors, []);
    await page.context().close();
  }
  console.log(
    "Signed-out live: truthful setup, explicit sample and zero demo API/storage access at 320, 390 and 1440 px",
  );

  const signedIn = await open(live, 1440);
  await signedIn.page.addInitScript(() =>
    localStorage.setItem("fieldline.personal.session", "0".repeat(64)),
  );
  await signedIn.visit();
  await title(signedIn.page, "Link Telegram on your server.");
  assert.equal(
    signedIn.requests.length,
    1,
    "never try a stale pairing session while Telegram is unlinked",
  );
  await signedIn.page.route(
    "**/api/health",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), telegramSignedIn: true },
      });
    },
    { times: 1 },
  );
  // Override only the recheck response to exercise linked UI without signing in to Telegram.
  await button(signedIn.page, "Check connection").click();
  await title(signedIn.page, "Pair this display.");
  assert.equal(
    await signedIn.page.evaluate(() => localStorage.length),
    0,
    "expired display session is cleared",
  );
  assert(
    !signedIn.requests
      .filter((r) => new URL(r.url).pathname === "/api/health")
      .some((r) => r.headers.authorization),
  );
  await button(signedIn.page, "Generate pairing code").click();
  await signedIn.page.waitForFunction(() =>
    /^\d{6}$/.test(document.querySelector("#pair-code").textContent),
  );
  const code = await signedIn.page.locator("#pair-code").innerText();
  assert.match(
    await signedIn.page.locator("#pair-panel").innerText(),
    new RegExp(`npm run personal:approve -- ${code}`),
  );
  assert(
    !signedIn.requests.some((r) =>
      /\/api\/(?:login|pair\/approve)/.test(r.url),
    ),
  );
  await signedIn.page.route(
    "**/api/pair/status",
    (route) =>
      route.fulfill({
        status: 410,
        json: { error: "Pairing expired. Start again." },
      }),
    { times: 1 },
  );
  await signedIn.page
    .getByRole("status")
    .filter({ hasText: "Pairing expired. Start again." })
    .waitFor();
  assert(await button(signedIn.page, "Generate pairing code").isEnabled());
  assert.equal(await signedIn.page.locator("#pair-code").textContent(), "");
  assert.deepEqual(signedIn.errors, []);
  await signedIn.page.context().close();
  console.log(
    "Linked fixture: stale token recovery, real six-digit challenge and expiry; no browser approval or owner login",
  );

  const unavailable = await open(live, 390);
  await unavailable.page.route(
    "**/api/health",
    (route) => route.fulfill({ status: 503, json: {} }),
    { times: 1 },
  );
  await unavailable.visit();
  await title(unavailable.page, "Can’t reach your server.");
  await button(unavailable.page, "Explore sample workspace").click();
  await button(unavailable.page, "Exit sample workspace").click();
  await button(unavailable.page, "Check connection").click();
  await title(unavailable.page, "Link Telegram on your server.");
  assert.equal(unavailable.requests.length, 2);
  assert.deepEqual(unavailable.errors, []);
  await unavailable.page.context().close();
  console.log(
    "Unavailable backend: local sample works and recheck restores the live setup",
  );

  const synthetic = await open(demo, 1440);
  await synthetic.visit();
  await title(synthetic.page, "Try Fieldline with sample chats.");
  assert.equal(synthetic.requests.length, 1);
  await button(synthetic.page, "Try the demo").click();
  await title(synthetic.page, "Catch up, then carry on.");
  await synthetic.page
    .locator("#last-updated")
    .filter({ hasText: "Updated just now" })
    .waitFor();
  await layout(synthetic.page, "workspace-desktop");
  assert.equal(
    synthetic.requests.filter((r) => new URL(r.url).pathname === "/api/pair")
      .length,
    1,
  );
  await synthetic.page.reload();
  await title(synthetic.page, "Catch up, then carry on.");
  assert.equal(
    synthetic.requests.filter((r) => new URL(r.url).pathname === "/api/pair")
      .length,
    1,
  );
  assert.deepEqual(synthetic.errors, []);
  const mobile = await open(demo, 390);
  await mobile.visit();
  await button(mobile.page, "Try the demo").click();
  await title(mobile.page, "Catch up, then carry on.");
  await mobile.page
    .locator("#last-updated")
    .filter({ hasText: "Updated just now" })
    .waitFor({ state: "attached" });
  await layout(mobile.page, "workspace-mobile");
  await mobile.page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("button", { name: "Display" })
    .click();
  await title(mobile.page, "Your display");
  await layout(mobile.page, "display-mobile");
  console.log(
    "Full synthetic backend: explicit demo pairing and session resume still work",
  );
} finally {
  await browser?.close();
  await Promise.all(
    children.map((child) =>
      child.exitCode === null
        ? new Promise((done) => {
            child.once("exit", done);
            child.kill();
          })
        : null,
    ),
  );
  await rm(scratch, { recursive: true, force: true });
}
