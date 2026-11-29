// Capture the welcome screen and companion workspace on a disposable test server.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

const base = new URL(process.argv[2]);
const output = process.argv[3];
assert.equal(base.origin, `http://127.0.0.1:${base.port}`);
const health = await (await fetch(new URL("/api/health", base))).json();
assert.equal(health.synthetic, true);
assert.equal(health.publicPreview, false);
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage();
      const errors = [];
      const setupWrites = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (request.method() !== "GET" && path.startsWith("/api/")) setupWrites.push(path);
      });
      const capture = async (state) => {
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${state} overflows at ${width}px`);
        await page.screenshot({ path: join(output, `${state}-${width}.png`), fullPage: true, animations: "disabled" });
      };
      await page.goto(new URL("/personal.html", base).href);
      const demo = page.getByRole("button", { name: /try the demo/i });
      await demo.waitFor();
      assert((await demo.boundingBox()).y < 900, `Demo entry is below the fold at ${width}px`);
      await capture("welcome");
      assert.deepEqual(setupWrites, [], "Opening the companion must not start pairing or sign-in");
      await demo.click();
      await page.locator("#workspace").waitFor();
      await page.locator("#last-updated").filter({ hasText: /updated/i }).waitFor({ state: "attached" });
      await capture("workspace");
      assert(!setupWrites.some((path) => /(?:^|\/)login(?:\/|$)/.test(path)), "Demo must not start Telegram sign-in");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log(`Companion welcome and workspace captured at 320, 390, and 1440px: ${output}`);
} finally {
  await browser.close();
}
