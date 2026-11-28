import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";

const sim = process.env.SIMULATOR_URL ?? "http://127.0.0.1:9899";
const server = process.env.GLASSES_SERVER_URL ?? "http://127.0.0.1:3003";
await mkdir("artifacts/glasses", { recursive: true });

async function request(url, body, token) {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  assert(response.ok, url + " returned " + response.status);
  return response.json();
}
const health = await request(server + "/api/health");
assert.equal(
  health.mode,
  "personal-demo",
  "Only the synthetic backend can be used.",
);
const pairing = await request(server + "/api/pair", {});
await request(server + "/api/pair/approve", { code: pairing.code });
const { token } = await request(server + "/api/pair/status", { id: pairing.id });
assert(token);
if (process.env.EXPECT_STT_FIXTURE === "1") {
  assert.equal(health.voiceEnabled, true);
  const transcribed = await fetch(server + "/api/transcribe", {
    method: "POST",
    body: new Uint8Array(3200),
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/octet-stream",
    },
  });
  assert.equal(transcribed.status, 200);
  assert.equal((await transcribed.json()).text, "I’ll bring the prototype.");
}
const history = async (id) =>
  (
    await request(
      server + "/api/glasses/chats/" + encodeURIComponent(id) + "/messages",
      undefined,
      token,
    )
  ).messages;

async function frame(wait = false) {
  for (let i = 0; i < (wait ? 30 : 1); i++) {
    const value = await lastFrame();
    if (value) return value;
    if (wait) await delay(200);
  }
  assert.fail("No synthetic glasses frames. Start a fresh simulator on the demo URL.");
}
async function lastFrame() {
  const logs = await request(sim + "/api/console");
  const last = logs.entries
    .filter((entry) => entry.message.startsWith("GLASSES_FRAME "))
    .at(-1);
  return last && JSON.parse(last.message.slice("GLASSES_FRAME ".length));
}
async function gesture(action) {
  await request(sim + "/api/input", { action });
  await delay(380);
  return frame();
}
const tap = () => gesture("click");
const back = () => gesture("double_click");
/** Wait out the 1 s review entry guard, then confirm Send/Save/React now. */
async function confirmReviewed() {
  const open = await frame();
  assert.match(
    open.footer,
    /Tap  (Send|Save|React) now/,
    "Expected a review footer, got: " + open.footer,
  );
  await delay(1100);
  return tap();
}
/** The focused inbox row label, e.g. "● Maya · 1". */
function focusedRow(current) {
  return current.split.rows[current.split.index];
}
async function focus(label) {
  for (let i = 0; i < 130; i++) {
    const current = await frame();
    assert(
      current.split,
      "Expected a split menu at " + current.title + " when choosing " + label,
    );
    if (focusedRow(current)?.replace(/^● /, "").replace(/ · \d+\+?$/, "") === label)
      return;
    const next = await gesture("down");
    if (next.badge === current.badge && next.body === current.body) break;
  }
  throw Error(
    "Could not focus “" + label + "” in " + JSON.stringify(await frame()),
  );
}
async function choose(label) {
  await focus(label);
  await tap();
}
async function shortcut(label) {
  const offset =
    (await frame()).shortcuts?.findIndex((action) => action.label === label) ??
    -1;
  assert(offset >= 0, "Shortcut missing: " + label);
  await gesture("context_menu");
  for (let i = 0; i < offset; i++) await gesture("down");
  await tap();
}
let count = 0;
async function shot(name, check) {
  const response = await fetch(sim + "/api/screenshot/glasses");
  assert(response.ok);
  const raw = Buffer.from(await response.arrayBuffer());
  const png = await sharp(raw)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(png.info.width, 576);
  assert.equal(png.info.height, 288);
  const lit = png.data.filter((byte, i) => i % 4 === 3 && byte).length;
  assert(lit > 100, "Blank screen: " + name);
  check?.((x, y, width, height) => {
    let count = 0;
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) {
        if (png.data[(row * png.info.width + col) * 4 + 3] > 0) count++;
      }
    }
    return count;
  });
  await writeFile("artifacts/glasses/" + name + ".raw.png", raw);
  await sharp(png.data, { raw: png.info })
    .flatten({ background: "#07140c" })
    .png()
    .toFile("artifacts/glasses/" + name + ".png");
  count++;
  console.log(name, (await frame()).title);
}

function isExpiredBootDialogs401(entry) {
  return (
    entry.level === "error" &&
    entry.message === "[fetch] 401 Unauthorized /api/glasses/dialogs"
  );
}
// The synthetic demo auto-pairs on boot (and after a stale-token 401), so
// the opening should become Chats on its own. Older builds showed Welcome
// or "Display session expired. Tap to pair again."; the taps below cover that.
let opening = await frame(true);
for (let i = 0; i < 15 && opening.title !== "Chats"; i++) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  opening = await frame();
}
// Snapshot after the first frame (the boot 401 is already logged) and
// before pairing taps, so only that expected line is allowed later.
const boot401s = (await request(sim + "/api/console")).entries.filter(
  isExpiredBootDialogs401,
).length;
if (/Tap to (connect|pair)/.test(opening.body)) {
  await tap();
  await tap();
}
assert.equal(
  (await frame()).title,
  "Chats",
  "Start a fresh simulator at Chats.",
);
assert.equal((await frame()).badge, "DEMO");
assert.match(focusedRow(await frame()), /^● Maya · 1$/);
assert.equal((await frame()).split.summary, "3 unread");
assert.equal((await frame()).split.rows.length, 5);
await shot("01-inbox", (litIn) => {
  for (let i = 0; i < 5; i++) {
    assert(litIn(35, 59 + 27 * i, 199, 27) > 35, "Missing rail row " + (i + 1));
  }
  assert(litIn(388, 14, 160, 23) > 70, "Missing demo/unread badge");
  assert(litIn(255, 97, 290, 52) > 120, "Missing preview excerpt");
});
await gesture("down");
assert.match(focusedRow(await frame()), /Build night/);
await shot("02-inbox-scrolled", (litIn) => {
  assert(litIn(12, 86, 19, 27) > 30, "Cursor did not move on swipe");
  assert(litIn(12, 59, 19, 27) === 0, "Old cursor remains visible");
});
await gesture("up");
assert.match(focusedRow(await frame()), /^● Maya · 1$|^Maya$/);
const scrolls = (await request(sim + "/api/console")).entries.filter(
  (entry) =>
    entry.message.includes("EvenHub event:") &&
    (entry.message.includes('"eventType":1') ||
      entry.message.includes('"eventType":2')),
);
assert(scrolls.length >= 2);
assert(
  scrolls.every((entry) =>
    entry.message.includes('"containerName":"gestures"'),
  ),
  "A visible row captured scrolling.",
);

await tap();
assert.equal((await frame()).title, "Maya");
assert.match((await frame()).body, /prototype too/);
await shot("03-thread");
const original = await history("demo:maya");

await tap();
// Reply lands on review with ideas: Swipe  Ideas, Tap  Send now (after 1 s).
assert.equal((await frame()).title, "Send · Maya");
assert.match((await frame()).context, /prototype too/);
assert.match((await frame()).footer, /Tap  Send now/);
const first = (await frame()).body;
if (process.env.EXPECT_REPLY_IDEAS === "1") {
  assert.match((await frame()).badge, /^AI /);
  assert.equal(first, "Which prototype should I bring?");
}
await shot("04-quick-reply", (litIn) => {
  assert(litIn(12, 253, 200, 35) > 100, "Missing primary Send affordance");
  assert(litIn(224, 253, 330, 35) > 80, "Missing secondary review gestures");
});
await gesture("down");
const chosen = (await frame()).body;
assert.notEqual(chosen, first);
await shot("05-second-idea");
await back();
assert.equal((await frame()).title, "Maya");
assert.deepEqual(await history("demo:maya"), original);
await tap();
assert.equal((await frame()).body, chosen);
assert.equal((await frame()).title, "Send · Maya");
assert.match((await frame()).footer, /Tap  Send now/);
assert.deepEqual(await history("demo:maya"), original);
await confirmReviewed();
assert.equal((await frame()).title, "Maya");
assert.match((await frame()).context, /Demo Sent/);
assert.equal((await frame()).body.split("\n")[0], chosen);
const sent = (await history("demo:maya")).at(-1);
assert.equal(sent.text, chosen);
assert.equal(sent.replyTo, 11);
await shot("06-inline-receipt");

await gesture("context_menu");
await shot("07-shortcuts");
await gesture("context_menu");
await shortcut("Message actions");
await choose("Save message");
assert.match((await frame()).footer, /Tap  Save now/);
await confirmReviewed();
assert.match((await frame()).context, /Demo Saved/);
await back();
assert.match(focusedRow(await frame()), /^● Maya · 1$|^Maya$/);
await shortcut("Saved Messages");
assert.equal((await frame()).title, "Saved Messages");
assert.match((await frame()).body, new RegExp(chosen.slice(0, 12)));
await shot("08-saved");

await shortcut("Message actions");
await choose("React");
assert.deepEqual((await frame()).native, ["Thumbs up", "Heart", "Check"]);
await gesture("down");
await tap();
assert.match((await frame()).body, /^Heart/);
assert.match((await frame()).footer, /Tap  React now/);
await confirmReviewed();
assert.match((await frame()).context, /Demo Reacted/);
await shot("09-reacted");

await shortcut("Next unread chat");
assert.equal((await frame()).title, "Build night");
await tap();
assert.equal((await frame()).title, "Send · Build night");
if (process.env.EXPECT_REPLY_IDEAS === "1")
  assert.equal((await frame()).body, "Is River Cafe the final spot?");
await gesture("down");
assert.match((await frame()).body, /6:30/);
await shot("10-plan-idea");
await back();
await back();
await shortcut("Settings");
await choose("Controls");
await shot("11-controls");
await back();
await back();
await shortcut("Open catch-up");
assert.equal((await frame()).title, "Catch-up");
// Build night's update was marked read above; the commitment still has a source.
await focus("Design team · to-do");
await shot("12-catchup");
await tap();
assert.match((await frame()).context, /Design team/);
assert.match((await frame()).footer, /Open message/);
await shot("13-catchup-card");
await tap();
assert.equal((await frame()).title, "Design team");
assert.match((await frame()).body, /send the working build/);

const entries = (await request(sim + "/api/console")).entries;
const boot401 = entries.filter(isExpiredBootDialogs401);
const errors = entries.filter(
  (entry) => entry.level === "error" && !isExpiredBootDialogs401(entry),
);
assert.ok(
  boot401.length <= boot401s,
  "unexpected extra 401 on /api/glasses/dialogs after boot",
);
assert.deepEqual(errors, []);
const result = "PASS: " +
    count +
    " framebuffers; five rendered rows and moving cursor; exact reply, cancellation, inline receipt; shortcuts, save, reaction, and Catch-up source.";
await writeFile("artifacts/glasses/report.json", JSON.stringify({
  source: "official Even Hub simulator automation",
  synthetic: true,
  physicalDevice: false,
  framebuffer: { width: 576, height: 288, count },
  unexpectedConsoleErrors: errors.length,
  result,
}, null, 2) + "\n");
console.log(result);
