import assert from "node:assert/strict";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

// Synthetic microphone only. This script refuses any URL except IPv4 loopback.
const url = new URL(process.env.GLASSES_SERVER_URL ?? "http://127.0.0.1:3013");
assert.equal(url.origin, `http://127.0.0.1:${url.port}`);
const health = await (await fetch(new URL("/api/health", url))).json();
assert.equal(health.mode, "personal-demo");
assert.equal(health.synthetic, true);
assert.equal(health.voiceEnabled, true);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const audio = [];
  const actions = [];
  const logs = [];
  await context.addInitScript(() => {
    globalThis.testMic = { opens: 0, tracks: [] };
    navigator.mediaDevices.getUserMedia = async () => {
      globalThis.testMic.opens++;
      if (globalThis.testMic.deny) throw new DOMException("Test denial", "NotAllowedError");
      const generator = new AudioContext();
      await generator.resume();
      const target = generator.createMediaStreamDestination();
      const oscillator = generator.createOscillator();
      oscillator.connect(target);
      oscillator.start();
      const stream = target.stream;
      const track = stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); void generator.close(); };
      globalThis.testMic.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  page.on("pageerror", (error) => logs.push(error.message));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/transcribe") audio.push(request.postDataBuffer());
    if (path === "/api/glasses/action") actions.push(request.postDataJSON());
  });
  await page.goto(new URL("/glasses.html", url).href);
  const title = (text) => page.getByRole("heading", { name: text, exact: true }).waitFor({ timeout: 7000 });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await title("Chats");
  for (let i = 0; i < 5 && !(await page.locator("#rows .focused").innerText()).includes("Maya"); i++) {
    await page.locator('[data-input="down"]').click();
  }
  assert.match(await page.locator("#rows .focused").innerText(), /Maya/);
  await page.locator('[data-input="tap"]').click();
  await title("Maya");

  await button("Dictate with this device").click({ timeout: 5000 });
  await title("Enable dictation?");
  assert.match(await page.locator("#body").innerText(), /Fieldline server/);
  assert.equal(await page.evaluate(() => globalThis.testMic.opens), 0);
  await button("Cancel dictation").click();
  await title("Maya");
  assert.equal(audio.length, 0);
  await button("Dictate with this device").click();
  await button("Allow dictation").click();
  await title("Maya");
  assert.equal(await page.evaluate(() => globalThis.testMic.opens), 0, "Consent must not start capture");
  await page.evaluate(() => { globalThis.testMic.deny = true; });
  await button("Dictate with this device").click();
  await title("Microphone unavailable");
  assert.match(await page.locator("#body").innerText(), /permission/i);
  await page.locator('[data-input="back"]').click();
  await title("Maya");
  assert.equal(audio.length, 0);
  await page.evaluate(() => { globalThis.testMic.deny = false; });
  await button("Dictate with this device").click();
  await title("Listening");
  await page.waitForFunction(() => globalThis.testMic.tracks.some((track) => track.readyState === "live"));
  await page.waitForTimeout(350);
  await button("Cancel dictation").click();
  await title("Maya");
  assert.equal(audio.length, 0, "Cancelled recording must not upload");
  assert(await page.evaluate(() => globalThis.testMic.tracks.every((track) => track.readyState === "ended")));
  await button("Dictate with this device").click();
  await title("Listening");
  await page.waitForTimeout(500);
  await button("Finish recording").click();
  await title("Send · Maya");
  assert.equal(await page.locator("#body").innerText(), "I’ll bring the prototype.");
  assert.equal(audio.length, 1);
  assert(audio[0].length >= 3200 && audio[0].length <= 960000 && audio[0].length % 2 === 0 && audio[0].some(Boolean));
  assert(await page.evaluate(() => globalThis.testMic.tracks.every((track) => track.readyState === "ended")));
  assert.equal(actions.length, 0);
  await page.locator('[data-input="tap"]').click();
  assert.equal(actions.length, 0, "The immediate review tap must not send");
  await page.locator('[data-input="back"]').click();
  await title("Maya");
  assert.equal(actions.length, 0, "Review cancellation must not send");
  await page.locator('[data-input="tap"]').click();
  await title("Send · Maya");
  assert.equal(await page.locator("#body").innerText(), "I’ll bring the prototype.", "Cancelled review must keep the draft");
  await page.waitForTimeout(1100);
  const confirmed = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/glasses/action");
  await page.locator('[data-input="tap"]').click();
  assert((await confirmed).ok());
  assert.deepEqual(actions.map(({ confirmed, action }) => [confirmed, action.kind, action.text]), [[true, "reply", "I’ll bring the prototype."]]);
  await title("Maya");
  assert.match(await page.locator("#context").innerText(), /Demo Sent/i);
  assert.deepEqual(logs, []);
  console.log(JSON.stringify({ browser: "Chromium", microphone: "Chromium synthetic MediaStream only", transcript: "loopback speech fixture", pcmBytes: audio[0].length, confirmedSyntheticWrites: actions.length, passed: ["consent decline and allow without capture", "permission denial", "record and cancel without upload", "release tracks", "PCM to review", "guard immediate tap", "review cancel preserves draft", "later explicit synthetic confirmation"] }, null, 2));
} finally {
  await browser.close();
}
