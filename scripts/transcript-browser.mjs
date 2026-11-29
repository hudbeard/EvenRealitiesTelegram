import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

const server = new URL(
  process.env.GLASSES_SERVER_URL ?? "http://127.0.0.1:3003",
);
assert.equal(server.origin, `http://127.0.0.1:${server.port}`);
const health = await (await fetch(new URL("/api/health", server))).json();
assert.equal(health.mode, "personal-demo");
assert.equal(health.synthetic, true);
assert.notEqual(health.publicDictation, true, "Use a disposable local demo");
const evidence = process.env.FIELDLINE_EVIDENCE ?? "artifacts/transcript";
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const writes = [],
    errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/glasses/action")
      writes.push(request.postDataJSON());
  });
  await page.goto(new URL("/glasses.html", server).href);
  const title = (name) =>
    page.getByRole("heading", { name, exact: true }).waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const gesture = (key) => page.locator(`[data-input="${key}"]`).click();
  const bubbles = page.locator(".transcript .bubble");
  const focused = bubbles.locator("xpath=self::*[@aria-current='true']");
  const focus = async (label) => {
    const row = page.locator("#rows .focused");
    for (const direction of ["up", "down"]) {
      for (let i = 0; i < 6; i++) {
        if ((await row.innerText()).includes(label)) return;
        await gesture(direction);
      }
    }
    assert.fail(`Chat not found: ${label}`);
  };
  await title("Chats");
  await focus("Maya");
  await gesture("tap");
  await title("Maya");
  assert.equal(
    await bubbles.count(),
    2,
    "Messages should be visibly grouped into bubbles",
  );
  assert.equal(await bubbles.first().innerText(), "I will bring the glasses to the station at 6.");
  assert.match(await focused.innerText(), /Can you bring the prototype too\?/);
  assert.equal(
    await focused.evaluate((row) => getComputedStyle(row).outlineWidth),
    "2px",
  );
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const [sent, received] = await bubbles.evaluateAll((rows) =>
      rows.map((row) => {
        const box = row.getBoundingClientRect();
        return {
          left: box.left,
          right: box.right,
          bg: getComputedStyle(row).backgroundColor,
        };
      }),
    );
    assert(
      sent.left > received.left && sent.right > received.right,
      `Opposite anchors at ${width}px`,
    );
    assert.equal(sent.bg, "rgb(0, 103, 213)");
    assert.notEqual(sent.bg, received.bg);
    assert(
      await page.locator(".display").evaluate((display) => {
        const footer = display.querySelector("#footer").getBoundingClientRect();
        return [...display.querySelectorAll(".bubble")].every((bubble) => {
          const box = bubble.getBoundingClientRect();
          return (
            box.left >= 0 &&
            box.right <= innerWidth &&
            box.bottom < footer.top &&
            bubble.scrollWidth <= bubble.clientWidth &&
            bubble.scrollHeight <= bubble.clientHeight
          );
        });
      }),
      `Bubbles are clipped at ${width}px`,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${evidence}/browser-dm.png` });
  const previous = page.getByRole("button", { name: "Swipe up" });
  await previous.focus();
  await previous.press("ArrowUp");
  assert.match(await focused.innerText(), /I will bring the glasses/);
  await previous.press("ArrowDown");
  assert.match(await focused.innerText(), /Can you bring the prototype too\?/);
  await button("Reply draft").click();
  await title("Draft · Maya");
  assert.match(
    await page.locator("#draft-reply").innerText(),
    /^Reply to Maya: Can you bring the prototype too\?/,
  );
  const text = "I can bring it. This is a synthetic preview.";
  const draft = page.getByRole("textbox", { name: "Message draft" });
  assert(await draft.evaluate((field) => document.activeElement === field), "Composer should focus the editor");
  await draft.fill(text);
  await draft.press("ArrowUp");
  assert.equal(await draft.inputValue(), text);
  await button("Review").click();
  await title("Send · Maya");
  assert.equal(await page.locator("#body").innerText(), text);
  await gesture("tap");
  assert.deepEqual(writes, [], "An immediate confirmation cannot send");
  await gesture("back");
  await title("Draft · Maya");
  assert(await draft.evaluate((field) => document.activeElement === field), "Returning to a draft restores editing focus");
  assert.equal(await draft.inputValue(), text);
  await button("Review").click();
  await title("Send · Maya");
  await page.waitForTimeout(1100);
  const confirmed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/glasses/action",
  );
  await gesture("tap");
  assert((await confirmed).ok());
  await title("Maya");
  assert.deepEqual(
    writes.map(({ action, confirmed }) => ({ action, confirmed })),
    [
      {
        action: { kind: "reply", chatId: "demo:maya", messageId: 11, text },
        confirmed: true,
      },
    ],
  );
  assert.equal(await bubbles.count(), 3);
  assert.equal(
    (await focused.innerText()).replace(/\s+/g, " "),
    text,
  );
  assert.match(await page.locator(".thread-state").innerText(), /Demo Sent/);
  await page.screenshot({ path: `${evidence}/browser-receipt.png` });

  await gesture("back");
  await title("Chats");
  await focus("Build night");
  await gesture("tap");
  await title("Build night");
  assert.deepEqual(
    (await bubbles.allInnerTexts()).map((text) => text.replace(/\s+/g, " ")),
    [
      "Leo: Meet at the station at 6.",
      "Leo: Update: meet at River Cafe at 6:30 instead of the station.",
      "Nia: I have a spare charger.",
    ],
  );
  assert.match(await focused.innerText(), /River Cafe/);
  await page.screenshot({ path: `${evidence}/browser-group.png` });
  await gesture("down");
  assert.match(await focused.innerText(), /Nia: I have a spare charger/);
  assert.deepEqual(errors, []);
  const report = {
    browser: "Chromium",
    viewportWidths: [320, 390, 768],
    synthetic: true,
    cases: [
      "opposite anchors, blue outgoing fill and no self prefix",
      "no clipped bubbles",
      "chronological three-message group",
      "focus moves with navigation",
      "exact reply target",
      "review entry guard",
      "Back preserves draft",
      "one explicitly confirmed synthetic reply",
    ],
  };
  await writeFile(
    `${evidence}/browser-report.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
