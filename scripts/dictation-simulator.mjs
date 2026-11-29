import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Run only when `evenhub-simulator --list-audio-input-devices` reports none.
// If an actual input device exists, use the browser smoke with a synthetic track instead.
const url = new URL(process.env.SIMULATOR_URL ?? "http://127.0.0.1:9913");
assert.equal(url.origin, `http://127.0.0.1:${url.port}`);
async function request(path, body) {
  const r = await fetch(new URL(path, url), {
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(5000),
  });
  assert(r.ok, `${path}: ${r.status}`);
  return r.json();
}
const entries = () => request("/api/console").then((r) => r.entries);
async function frame(title) {
  let last;
  for (let i = 0; i < 30; i++) {
    const row = (await entries()).filter((e) => e.message.startsWith("GLASSES_FRAME ")).at(-1);
    last = row && JSON.parse(row.message.slice("GLASSES_FRAME ".length));
    if (last?.title === title) return last;
    await delay(180);
  }
  assert.fail(`Expected ${title}, got ${last?.title}; launch a fresh simulator on the local demo`);
}
async function gesture(action) {
  assert((await request("/api/input", { action })).ok);
  await delay(550); // allow simulator SDK display rebuild to finish
}
await frame("Chats");
await gesture("long_press");
const consent = await frame("Enable dictation?");
assert.match(consent.body, /(?:Nothing|No audio) goes to Telegram/);
await gesture("long_press_release");
await frame("Enable dictation?");
await gesture("double_click");
await frame("Chats");
await gesture("long_press");
await frame("Enable dictation?");
await gesture("long_press_release");
await gesture("click");
await frame("Chats");
assert(!(await entries()).some((e) => e.message.startsWith('GLASSES_FRAME {"title":"Starting microphone')));
await gesture("long_press");
const denied = await frame("Microphone unavailable");
assert.match(denied.body, /Nothing was sent/);
await gesture("long_press_release");
await frame("Microphone unavailable");
await gesture("double_click");
await frame("Chats");
const log = await entries();
assert(log.some((e) => e.message.includes('"eventType":9')));
assert(log.some((e) => e.message.includes('"eventType":10')));
assert(!log.some((e) => e.message.startsWith('GLASSES_FRAME {"title":"Transcribing')));
console.log(JSON.stringify({ simulator: "official EvenHub 0.9.5", inputDevice: "none on this host", events: ["long_press", "long_press_release", "double_click", "click"], passed: ["hold opens consent", "release does not opt in", "double tap declines", "opt-in does not open microphone", "second hold attempts microphone", "no-device notice returns to inbox"], transcription: "not exercised in simulator; see browser smoke" }, null, 2));
