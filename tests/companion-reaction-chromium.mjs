// Run against a fresh, disposable local synthetic server (no Telegram account).
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

const base = new URL(process.argv[2]);
const evidence = process.argv[3];
assert.equal(base.origin, `http://127.0.0.1:${base.port}`);
const health = await (await fetch(new URL("/api/health", base))).json();
assert.equal(health.mode, "personal-demo");
assert.equal(health.publicPreview, false);
assert.equal(health.synthetic, true);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 760 },
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const writes = [];
  let mode = "uncertain";
  let markHeld, release;
  const held = new Promise((resolve) => (markHeld = resolve));
  const hold = new Promise((resolve) => (release = resolve));
  await page.route("**/api/action", async (route) => {
    writes.push(route.request().postDataJSON());
    if (mode === "uncertain")
      return route.fulfill({ json: { status: "uncertain", result: null } });
    markHeld();
    await hold;
    await route.continue();
  });

  const button = (name) => page.getByRole("button", { name });
  const row = page.locator("[data-message-id='11']");
  const glyph = page.locator(".message-reaction");
  const review = page.getByRole("dialog");
  const react = page
    .locator("#conversation")
    .getByRole("button", { name: /^React$/ });
  const openMaya = () => button(/^Open Maya\b/).click();
  const openReview = async () => {
    await row.click();
    await react.click();
    await review.waitFor();
  };
  await page.goto(new URL("/personal.html", base).href);
  await button(/Try the demo/i).click();
  const conversations = () =>
    page.locator('[data-view="chats"]:visible').click();
  await conversations();
  await openMaya();
  await row.waitFor();
  assert.equal(await react.count(), 0, "React requires a selected message");
  await openReview();
  assert.equal(await glyph.count(), 0, "No glyph during review");
  await page.keyboard.press("Escape");
  await review.waitFor({ state: "hidden" });
  assert.equal(await glyph.count(), 0, "No glyph after cancellation");
  assert.equal(writes.length, 0);

  await openReview();
  await button("Confirm reaction").click();
  await page.getByText(/Delivery could not be verified/).first().waitFor();
  assert.equal(await glyph.count(), 0, "No glyph without acknowledgement");

  mode = "sent";
  await openReview();
  const request = page.waitForRequest("**/api/action");
  await button("Confirm reaction").click();
  await request;
  await held;
  try {
    assert.equal(await glyph.count(), 0, "No optimistic glyph during send");
  } finally {
    release();
  }
  const reactedRow = page.getByRole("button", {
    name: /Open message from Maya.*You reacted with 👍/,
  });
  await reactedRow.locator(".message-reaction").waitFor();
  assert.equal(await row.locator(".message-reaction").innerText(), "👍");
  assert.equal(await glyph.count(), 1);
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await reactedRow.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, "reaction-390.png"), animations: "disabled" });
  }
  await button("Back to conversations").click();
  await button(/^Open Build night\b/).click();
  await page.locator("[data-message-id='21']").waitFor();
  assert.equal(await glyph.count(), 0, "No glyph in a different chat");

  await page.setViewportSize({ width: 320, height: 760 });
  await page.reload();
  await conversations();
  await openMaya();
  await reactedRow.locator(".message-reaction").waitFor();
  assert.equal(await row.locator(".message-reaction").innerText(), "👍");
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "Hydrated conversation must fit the viewport",
  );
  assert.equal(await glyph.count(), 1);
  assert.equal(writes.length, 2);
  for (const { action, confirmed } of writes) {
    assert.equal(confirmed, true);
    assert.deepEqual(action, {
      kind: "react",
      chatId: "demo:maya",
      messageId: 11,
      reaction: "👍",
    });
  }
  assert.deepEqual(errors, []);
  console.log(
    "Companion Chromium 390px: review, cancel, uncertain, pending, acknowledged glyph, chat isolation; hydrated at 320px",
  );
} finally {
  await browser.close();
}
