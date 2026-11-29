// Run against a disposable local synthetic backend (no Telegram account).
import assert from "node:assert/strict";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

const base = new URL(process.argv[2]);
const companionOnly = process.argv[3] === "companion";
assert.equal(base.origin, `http://127.0.0.1:${base.port}`);
const health = await (await fetch(new URL("/api/health", base))).json();
assert.equal(health.mode, "personal-demo");
assert.equal(health.publicPreview, false);
const browser = await chromium.launch();
try {
  for (const width of [320, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 760 },
      isMobile: true,
      hasTouch: true,
    });
    page.setDefaultTimeout(4000);
    const errors = [],
      writes = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/action"))
        writes.push(request.url());
    });
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).waitFor();
    const gesture = (key) => page.locator(`[data-input="${key}"]`);
    if (!companionOnly) {
      let intercept = "error",
        finish;
      const endpoint = "**/api/glasses/chats/*/messages?*";
      await page.route(endpoint, async (route) => {
        if (intercept === "error") {
          await new Promise((resolve) => {
            finish = resolve;
          });
          return route.fulfill({
            status: 503,
            json: { error: "Synthetic history outage" },
          });
        }
        const response = await route.fetch();
        return route.fulfill({
          response,
          json: { ...(await response.json()), messages: [] },
        });
      });
      await page.goto(new URL("/glasses.html", base).href);
      await heading("Chats");
      const row = page.locator("#rows .focused");
      for (let i = 0; i < 5 && !(await row.innerText()).includes("Maya"); i++)
        await gesture("down").click();
      assert.match(await row.innerText(), /Maya/);
      await gesture("tap").click();
      // Release the injected outage before asserting to avoid leaving a route hanging on failure.
      try {
        await page.getByText("Loading messages…", { exact: true }).waitFor();
        assert(
          await gesture("tap").isDisabled(),
          "Loading must not accept another open",
        );
      } finally {
        finish?.();
      }
      await heading("COULD NOT COMPLETE");
      await gesture("back").click();
      await heading("Chats");
      assert.match(await row.innerText(), /Maya/);
      assert.doesNotMatch(
        await page.locator("#status").innerText(),
        /Synthetic history outage/,
      );
      intercept = "empty";
      await gesture("tap").click();
      await heading("Maya");
      await page.getByText("No messages yet.", { exact: true }).waitFor();
      assert(
        await page
          .getByRole("button", { name: "New message", exact: true })
          .isVisible(),
      );
      assert.equal(
        await page.getByRole("button", { name: "Reply draft" }).count(),
        0,
      );
      await page
        .getByRole("button", { name: "New message", exact: true })
        .click();
      await heading("Draft · Maya");
      assert.equal(
        await page.getByRole("textbox", { name: "Message draft" }).inputValue(),
        "",
      );

      await page.unroute(endpoint);
      await page.route("**/api/health", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: {
            ...(await response.json()),
            voiceEnabled: true,
            replyIdeasEnabled: true,
          },
        });
      });
      let resolveIdeas;
      await page.route("**/reply-ideas", async (route) => {
        await new Promise((resolve) => {
          resolveIdeas = resolve;
        });
        await route.fulfill({
          json: { replies: ["Which prototype should I pack?"] },
        });
      });
      await page.reload();
      await heading("Chats");
      for (let i = 0; i < 5 && !(await row.innerText()).includes("Maya"); i++)
        await gesture("down").click();
      await gesture("tap").click();
      await heading("Maya");
      await gesture("tap").click();
      await heading("Send · Maya");
      await page.getByText(/^AI … · /).waitFor();
      await page
        .getByRole("button", { name: "Dictate with this device" })
        .click();
      await heading("Enable dictation?");
      const received = page.waitForResponse((res) =>
        res.url().endsWith("/reply-ideas"),
      );
      resolveIdeas();
      await (await received).finished();
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      assert.equal(
        await page.locator("#title").textContent(),
        "Enable dictation?",
        "Late AI must not replace consent",
      );
      await gesture("back").click();
      await heading("Send · Maya");
      await page.getByText(/^AI ready · /).waitFor();
      await gesture("down").click();
      await page
        .getByText("Which prototype should I pack?", { exact: true })
        .waitFor();
    }

    await page.goto(new URL("/personal.html", base).href);
    await page.getByRole("button", { name: /Try the demo/i }).click();
    await page
      .getByRole("button", { name: /^Read source:/ })
      .first()
      .click();
    const draft = page.getByRole("textbox", { name: "Your reply" });
    await draft.waitFor();
    assert.equal(
      await page.locator("[data-draft]").count(),
      0,
      "No context-free reply chips",
    );
    assert.equal(
      await page
        .getByRole("button", { name: /^Open message from/, pressed: true })
        .count(),
      1,
    );
    await draft.fill("An edited synthetic reply");
    await page.getByRole("button", { name: "Review reply" }).click();
    const review = page.getByRole("dialog");
    assert.match(await review.innerText(), /An edited synthetic reply/);
    await page.keyboard.press("Escape");
    await review.waitFor({ state: "hidden" });
    assert.equal(await draft.inputValue(), "An edited synthetic reply");
    for (const name of ["documentElement", "body"]) {
      assert(
        await page.evaluate(
          (name) => document[name].scrollWidth <= innerWidth,
          name,
        ),
        `Companion overflows at ${width}px`,
      );
    }
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    console.log(
      `Chromium ${width}px: ${companionOnly ? "" : "first-open loading and outage recovery, empty chat and draft, "}companion review cancellation, no writes`,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
