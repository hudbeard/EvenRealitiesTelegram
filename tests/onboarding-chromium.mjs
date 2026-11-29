// Run against loopback-only public preview and local synthetic demo servers.
import assert from "node:assert/strict";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

const [preview, demo] = process.argv.slice(2).map(value => {
  const url = new URL(value);
  assert.equal(url.origin, `http://127.0.0.1:${url.port}`);
  return url;
});
assert(preview && demo, "Pass preview and local demo origins");
for (const [base, publicPreview] of [[preview, true], [demo, false]]) {
  const health = await (await fetch(new URL("/api/health", base))).json();
  assert.equal(health.synthetic, true);
  assert.equal(health.publicPreview, publicPreview);
}
const browser = await chromium.launch();
try {
  for (const [base, publicPreview] of [[preview, true], [demo, false]]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const actions = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/api/glasses/action") actions.push(request.postDataJSON());
    });
    await page.goto(base.href);
    assert.equal(new URL(page.url()).pathname, "/glasses.html");
    const title = name => page.getByRole("heading", { name, exact: true }).waitFor({ timeout: 7000 });
    const button = name => page.getByRole("button", { name, exact: true });
    const go = key => page.locator(`[data-input="${key}"]`).click();
    if (!publicPreview) {
      // Local demo may offer an explicit one-click demo pairing on first launch.
      const demoButton = page.getByRole("button", { name: /demo/i });
      try { await demoButton.waitFor({ timeout: 1500 }); await demoButton.click(); }
      catch (error) { if (error.name !== "TimeoutError") throw error; }
    }
    await title("Chats");
    assert.equal(await page.locator("form, input[type=password], input[type=tel]").count(), 0);
    const selected = page.locator("#rows .focused");
    for (let i = 0; i < 5 && !(await selected.innerText()).includes("Maya"); i++) await go("down");
    assert.match(await selected.innerText(), /Maya/);
    await go("tap");
    await title("Maya");
    const focused = page.locator(".transcript .focused");
    for (let i = 0; i < 20 && !(await focused.innerText()).replace(/\s+/g, " ").includes("bring the prototype"); i++) await go("up");
    assert.match((await focused.innerText()).replace(/\s+/g, " "), /bring the prototype/);
    await button("Reply draft").click();
    const draft = page.getByRole("textbox", { name: "Message draft" });
    const edited = "Synthetic onboarding check: yes, I can bring it.";
    await draft.fill(edited);
    await button("Review").click();
    const reviewTitle = publicPreview ? "Review · Maya" : "Send · Maya";
    await title(reviewTitle);
    await go("back");
    await title("Draft · Maya");
    assert.equal(await draft.inputValue(), edited);
    assert.deepEqual(actions, []);
    await button("Review").click();
    await title(reviewTitle);
    await page.waitForTimeout(1100);
    if (publicPreview) {
      await go("tap");
      await title("Draft · Maya");
      assert.equal(await draft.inputValue(), edited);
      assert.deepEqual(actions, []);
      assert.equal((await context.request.get(new URL("/personal.html", base).href)).status(), 404);
      assert.equal((await context.request.post(new URL("/api/glasses/action", base).href, { data: {} })).status(), 404);
    } else {
      const outcome = page.waitForResponse(res => new URL(res.url()).pathname === "/api/glasses/action");
      await go("tap");
      assert((await outcome).ok());
      assert.deepEqual(actions.map(({ confirmed, action }) => [confirmed, action.kind, action.chatId, action.messageId, action.text]), [[true, "reply", "demo:maya", 11, edited]]);
      await title("Maya");
      assert.match(await page.locator(".thread-state").innerText(), /Demo Sent/i);
    }
    assert.equal((await context.request.get(new URL("/login", base).href)).status(), 404);
    assert.equal((await context.request.post(new URL("/api/login/qr/start", base).href, { data: { explicit: true } })).status(), 404);
    assert.deepEqual(errors, []);
    console.log(`${publicPreview ? "Judge ingress" : "Local demo"}: fresh inbox, targeted draft, cancel preserves text, ${publicPreview ? "review closes without action" : "explicit synthetic confirmation only"}; no sign-in forms or login routes`);
    await context.close();
  }
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const phonePaths = [];
  phone.on("request", request => phonePaths.push(new URL(request.url()).pathname));
  await phone.goto(new URL("/personal.html", demo).href);
  const entrance = phone.getByRole("button", { name: /Try the demo/i });
  await entrance.waitFor();
  assert.equal(await phone.getByRole("button", { name: "Generate pairing code" }).count(), 0, "demo should not present private pairing as the primary path");
  assert.match(await phone.locator("#pair-panel").innerText(), /No Telegram account (?:is )?needed/i);
  await entrance.click();
  const workspace = phone.getByRole("heading", { name: "Catch up, then carry on." });
  await workspace.waitFor();
  const brief = phone.locator("#last-updated").filter({ hasText: "Updated just now" });
  await brief.waitFor({ state: "attached" });
  await phone.reload();
  await workspace.waitFor();
  await brief.waitFor({ state: "attached" });
  assert.equal(phonePaths.filter(path => path === "/api/pair").length, 1);
  assert(!phonePaths.some(path => /(?:^|\/)login(?:\/|$)/.test(path)));
  console.log("Companion: one clearly labeled no-account demo entrance; demo workspace resumes after reload");
} finally {
  await browser.close();
}
