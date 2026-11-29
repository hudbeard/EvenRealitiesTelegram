import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "../.tooling/node_modules/playwright/index.mjs";

// Synthetic microphone and backend only. Refuse anything except IPv4 loopback.
const url = new URL(process.env.GLASSES_SERVER_URL ?? "http://127.0.0.1:3013");
assert.equal(url.origin, `http://127.0.0.1:${url.port}`);
const health = await (await fetch(new URL("/api/health", url))).json();
assert.equal(health.mode, "personal-demo");
assert.equal(health.synthetic, true);
assert.equal(health.voiceEnabled, true);
const source = process.env.FIELDLINE_TEST_JFK_PCM;
const sample = source ? (await readFile(source)).toString("base64") : "";
const evidence = process.env.FIELDLINE_EVIDENCE;
assert(!health.liveDictation || sample, "Set FIELDLINE_TEST_JFK_PCM for real live recognition");
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const finalRequests = [], partials = [], actions = [], errors = [];
  await context.addInitScript(sample => {
    const mic = globalThis.testMic = { opens: 0, tracks: [] };
    navigator.mediaDevices.getUserMedia = async () => {
      mic.opens++;
      if (mic.deny) throw new DOMException("Test denial", "NotAllowedError");
      const generator = new AudioContext();
      await generator.resume();
      const target = generator.createMediaStreamDestination();
      const input = sample ? generator.createBufferSource() : generator.createOscillator();
      if (sample) {
        const bytes = Uint8Array.from(atob(sample), char => char.charCodeAt(0));
        const pcm = new Int16Array(bytes.buffer);
        input.buffer = generator.createBuffer(1, pcm.length, 16000);
        input.buffer.copyToChannel(Float32Array.from(pcm, value => value / 32768), 0);
      }
      input.connect(target);
      input.start();
      mic.startedAt = Date.now();
      const track = target.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); void generator.close(); };
      mic.tracks.push(track);
      return target.stream;
    };
  }, sample);
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/transcribe") finalRequests.push(request.postDataBuffer());
    if (path === "/api/transcribe/partial") partials.push(request.postDataBuffer()?.length ?? 0);
    if (path === "/api/glasses/action") actions.push(request.postDataJSON());
  });
  await page.goto(new URL("/glasses.html", url).href);
  const title = name => page.getByRole("heading", { name, exact: true }).waitFor({ timeout: 7000 });
  const button = name => page.getByRole("button", { name, exact: true });
  const gesture = key => page.locator(`[data-input="${key}"]`).click();
  const draft = page.getByRole("textbox", { name: "Message draft" });
  const tracksStopped = () => page.evaluate(() => globalThis.testMic.tracks.every(track => track.readyState === "ended"));
  const waitForWords = () => page.waitForFunction(() => /fellow Americans/i.test(document.querySelector("#live-words").textContent), null, { timeout: 9000 });
  await title("Chats");
  for (let i = 0; i < 5 && !(await page.locator("#rows .focused").innerText()).includes("Maya"); i++) await gesture("down");
  assert.match(await page.locator("#rows .focused").innerText(), /Maya/);
  await gesture("tap");
  await title("Maya");
  const focusedMessage = page.locator(".transcript .focused");
  for (let i = 0; i < 5 && !/bring the prototype/.test((await focusedMessage.innerText()).replace(/\s+/g, " ")); i++) await gesture("up");
  assert.match((await focusedMessage.innerText()).replace(/\s+/g, " "), /bring the prototype/);

  const dictate = "Dictate with this device";
  await button(dictate).click();
  await title("Enable dictation?");
  const disclosure = await page.locator("#voice-hint").innerText();
  assert.match(disclosure, health.liveDictation ? /as you speak[\s\S]*recall clips/ : /On Finish|uploads on Finish/i);
  if (health.publicDictation) assert.match(disclosure, /Cloudflare/);
  assert.equal(await page.evaluate(() => globalThis.testMic.opens), 0);
  await button("Cancel dictation").click();
  await title("Maya");
  await button(dictate).click();
  await button("Allow dictation").click();
  await title("Maya");
  assert.equal(await page.evaluate(() => globalThis.testMic.opens), 0, "Allow is not Start");
  await page.evaluate(() => { globalThis.testMic.deny = true; });
  await button(dictate).click();
  await title("Microphone unavailable");
  assert.match(await page.locator("#body").innerText(), /permission/i);
  await gesture("back");
  await title("Maya");
  await page.evaluate(() => { globalThis.testMic.deny = false; });
  await button(dictate).click();
  await title("Listening");
  await button("Cancel dictation").click();
  await title("Maya");
  assert.deepEqual([finalRequests.length, partials.length], [0, 0]);
  assert(await tracksStopped());

  await button("Reply draft").click();
  assert.equal(await draft.inputValue(), "");
  await draft.fill("Already typed.");
  await button("Back to chat").click();
  await title("Maya");
  await button(dictate).click();
  await title("Listening");
  let provisional;
  if (health.liveDictation) {
    await waitForWords();
    provisional = await page.locator("#live-words").innerText();
    assert.equal(await page.locator("#badge").innerText(), "REC");
    assert.equal(await draft.isVisible(), false);
    if (evidence) await page.locator("#voice-panel").screenshot({ path: `${evidence}/browser-live.png` });
  }
  const startedAt = await page.evaluate(() => globalThis.testMic.startedAt);
  const targetMs = source ? (health.liveDictation ? 10_150 : 8650) : 500;
  await page.waitForTimeout(Math.max(0, startedAt + targetMs - Date.now()));
  assert.equal(finalRequests.length, 0, "wait for Finish to upload full recording");
  if (!health.liveDictation) assert.equal(partials.length, 0, "final-only mode cannot upload live");
  await button("Finish recording").click();
  await title("Draft · Maya");
  assert.match(await draft.inputValue(), /^Already typed\.\n/);
  assert.match(await draft.inputValue(), source ? /ask not what your country can do for you/i : /I’ll bring the prototype\./);
  assert.equal(await draft.evaluate(node => node === document.activeElement), false);
  assert.equal(await page.locator("#draft-to").innerText(), "To: Maya");
  assert.match(await page.locator("#draft-reply").innerText(), /^Reply to Maya:/);
  if (evidence) await page.locator("#composer").screenshot({ path: `${evidence}/browser-draft.png` });
  assert.equal(finalRequests.length, 1);
  const pcm = finalRequests[0];
  assert(pcm.length >= 3200 && pcm.length <= 960000 && pcm.length % 2 === 0 && pcm.some(Boolean));
  assert(await tracksStopped());
  const original = await draft.inputValue();
  if (health.liveDictation) {
    const count = partials.length;
    await button("Dictate again").click();
    await waitForWords();
    await button("Cancel dictation").click();
    await title("Draft · Maya");
    assert.equal(await draft.inputValue(), original);
    assert(partials.length > count && partials.every(bytes => bytes >= 96000 && bytes <= 320000 && bytes % 2 === 0));
    assert.equal(finalRequests.length, 1, "cancel after previews must not upload final audio");
  }
  await page.route("**/api/transcribe", route => route.fulfill({ status: 503, json: { error: "Fixture failure" } }));
  await button("Dictate again").click();
  await title("Listening");
  await page.waitForTimeout(500);
  await button("Finish recording").click();
  await title("Dictation unavailable");
  await gesture("back");
  await title("Draft · Maya");
  assert.equal(await draft.inputValue(), original, "failed final recognition preserves the original draft");

  const edited = "Edited in the real browser draft.";
  await draft.fill(edited);
  const review = health.publicDictation ? "Review · Maya" : "Send · Maya";
  await button("Review").click();
  await title(review);
  assert.equal(await page.locator("#body").innerText(), edited);
  await gesture("tap");
  assert.deepEqual(actions, [], "Review and immediate tap cannot send");
  await gesture("back");
  await title("Draft · Maya");
  assert.equal(await draft.inputValue(), edited);
  await button("Review").click();
  await title(review);
  await page.waitForTimeout(1100);
  if (health.publicDictation) {
    await gesture("tap");
    await title("Draft · Maya");
    assert.deepEqual(actions, []);
  } else {
    const confirmed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/glasses/action");
    await gesture("tap");
    assert((await confirmed).ok());
    assert.deepEqual(actions.map(({ confirmed, action }) => [confirmed, action.kind, action.chatId, action.messageId, action.text]), [[true, "reply", "demo:maya", 11, edited]]);
    await title("Maya");
    assert.match(await page.locator(".thread-state").innerText(), /Demo Sent/i);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ browser: "Chromium", microphone: "synthetic MediaStream; no physical microphone", transcript: source ? "whisper.cpp recognition of recorded JFK speech" : "loopback fixture; fixed response", live: health.liveDictation, publicPreview: health.publicDictation, provisional, partialPCMBytes: partials, finalPCMBytes: pcm.length, confirmedSyntheticWrites: actions.length, passed: ["consent without capture", "permission denial", "cancel before first upload", "editable transcript appends to original reply draft", "failed STT preserves draft", "no textarea autofocus", "review guard and Back preserve edits", health.publicDictation ? "public preview cannot send" : "explicit synthetic confirmation", ...(health.liveDictation ? ["recognized words before Finish", "cancel after snippets preserves draft without a final upload"] : ["no provisional uploads"])] }, null, 2));
} finally {
  await browser.close();
}
