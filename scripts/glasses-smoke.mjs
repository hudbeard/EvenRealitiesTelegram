import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";

const sim = process.env.SIMULATOR_URL ?? "http://127.0.0.1:9899";
const server = process.env.GLASSES_SERVER_URL ?? "http://127.0.0.1:3003";
const evidence = process.env.FIELDLINE_EVIDENCE ?? "artifacts/glasses";
await mkdir(evidence, { recursive: true });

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
const expectReplyIdeas = process.env.EXPECT_REPLY_IDEAS === "1";
const generatedIdea = (badge) => /^AI \d+ \/ \d+$/.test(badge);
async function swipeToIdea(matches) {
  for (let i = 0; i < 10; i++) {
    const next = await gesture("down");
    if (matches(next)) return next;
  }
  assert.fail("Expected quick-reply idea did not appear");
}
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
const focusedMessage = (current) => current.transcript.find((row) => row.focused).lines.join("\n");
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
async function framebuffer(name, check) {
  const response = await fetch(sim + "/api/screenshot/glasses", {
    signal: AbortSignal.timeout(6000),
  });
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
  }, (x, y) => png.data[(y * png.info.width + x) * 4 + 3]);
  return { raw, png };
}
async function shot(name, check) {
  // The web console can log a frame before the asynchronous SDK rebuild is
  // presented. Poll the framebuffer itself; never accept the log as evidence.
  let sample;
  for (let attempt = 0; !sample; attempt++) {
    try {
      sample = await framebuffer(name, check);
    } catch (error) {
      if (attempt >= 12 || error.code !== "ERR_ASSERTION") throw error;
      await delay(125);
    }
  }
  const { raw, png } = sample;
  await writeFile(join(evidence, name + ".raw.png"), raw);
  await sharp(png.data, { raw: png.info })
    .flatten({ background: "#07140c" })
    .png()
    .toFile(join(evidence, name + ".png"));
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
assert.deepEqual((await frame()).transcript.map((row) => row.lines.join("\n")), [
  "I will bring the glasses to the station at 6.",
  "Maya: Can you bring the prototype too?",
]);
function checkOutgoingFill(litIn, alphaAt) {
  const fill = alphaAt(300, 72);
  assert(fill >= 45 && fill <= 110, `Expected dim outgoing fill, got alpha=${fill}`);
  assert.equal(litIn(245, 70, 235, 3), 235 * 3, "Outgoing backdrop shows a tile seam");
  assert.equal(alphaAt(300, 80), 0, "Incoming bubble should stay transparent");
  assert.equal(alphaAt(300, 76), 0, "Gap between bubbles should stay transparent");
  const glyphAlpha = Math.max(...Array.from({ length: 215 * 20 }, (_, i) => alphaAt(300 + i % 215, 50 + Math.floor(i / 215))));
  assert(glyphAlpha > fill + 70, "Native outgoing text must stay brighter than its fill");
}
await shot("03-thread", (litIn, alphaAt) => {
  assert(litIn(150, 45, 382, 1) > 300, "Missing right-anchored outgoing bubble edge");
  assert.equal(litIn(36, 45, 80, 27), 0, "Outgoing bubble also rendered on the left");
  assert(litIn(46, 78, 330, 1) > 300, "Missing left-anchored incoming bubble edge");
  assert.equal(litIn(420, 78, 126, 27), 0, "Incoming bubble also rendered on the right");
  for (const y of [45, 46, 78, 79]) {
    assert.equal(litIn(244, y, 130, 1), 130, `Bubble edge must be continuous at y=${y}`);
    assert(alphaAt(300, y) >= 140, `Bubble edge must be visible against the scene at y=${y}`);
  }
  checkOutgoingFill(litIn, alphaAt);
  assert(litIn(12, 81, 24, 27) > 30, "Missing incoming focus indicator");
});
await gesture("up");
assert.match(focusedMessage(await frame()), /^I will bring the glasses/);
await shot("03b-thread-outgoing-focus", (litIn, alphaAt) => {
  checkOutgoingFill(litIn, alphaAt);
  assert(litIn(550, 47, 24, 27) > 30, "Missing outgoing focus indicator");
  assert.equal(litIn(12, 81, 24, 27), 0, "Old incoming focus indicator remains visible");
});
await gesture("down");
assert.match(focusedMessage(await frame()), /Can you bring the prototype too/);
const original = await history("demo:maya");

await tap();
// Reply lands on review with ideas: Swipe  Ideas, Tap  Send now (after 1 s).
assert.equal((await frame()).title, "Send · Maya");
assert.match((await frame()).context, /prototype too/);
assert.match((await frame()).footer, /Tap  Send now/);
const first = (await frame()).body;
if (expectReplyIdeas) assert.match((await frame()).badge, /^AI (…|ready)/);
else assert.doesNotMatch((await frame()).badge, /^AI /);
await shot("04-quick-reply", (litIn) => {
  assert(litIn(12, 253, 200, 35) > 100, "Missing primary Send affordance");
  assert(litIn(224, 253, 330, 35) > 80, "Missing secondary review gestures");
});
const chosen = (expectReplyIdeas
  ? await swipeToIdea(({ badge, body }) => generatedIdea(badge) && /prototype/i.test(body))
  : await gesture("down")).body;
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
assert.equal(focusedMessage(await frame()), chosen);
const sent = (await history("demo:maya")).at(-1);
assert.equal(sent.text, chosen);
assert.equal(sent.replyTo, 11);
await shot("06-inline-receipt", (litIn, alphaAt) => {
  assert(alphaAt(300, 72) > 0, "Earlier outgoing bubble lost its fill");
  assert.equal(alphaAt(300, 80), 0, "Earlier and new bubble fills leaked into the incoming row");
  assert(litIn(490, 115, 38, 20) === 38 * 20, "New outgoing bubble has no continuous fill");
});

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
assert((await frame()).body.includes(chosen.slice(0, 12)));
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
const build = await frame();
assert.deepEqual(build.transcript.map((row) => row.lines.join(" ").replace(/ +/g, " ")), [
  "Leo: Meet at the station at 6.",
  "Leo: Update: meet at River Cafe at 6:30 instead of the station.",
  "Nia: I have a spare charger.",
]);
assert.match(focusedMessage(build), /River Cafe/);
await shot("10-group-transcript", (litIn) => {
  for (const [i, top] of [51, 84, 111, 144].entries()) {
    assert(litIn(44, top, 400, 21) > 65, "Missing transcript line " + (i + 1));
  }
  assert(litIn(12, 80, 24, 27) > 30, "Missing focused update cursor");
  assert(litIn(12, 253, 140, 35) > 80, "Missing Reply label");
  assert(litIn(153, 253, 411, 35) > 140, "Missing swipe or menu labels");
});
await gesture("down");
assert.match(focusedMessage(await frame()), /Nia: I have a spare charger/);
await shot("10-group-transcript-swiped", (litIn) => {
  assert(litIn(12, 140, 24, 27) > 30, "Cursor did not follow the focus to Nia");
  assert.equal(litIn(12, 80, 24, 27), 0, "Old transcript cursor remains visible");
});
await gesture("up");
await tap();
assert.equal((await frame()).title, "Send · Build night");
if (expectReplyIdeas)
  await swipeToIdea(({ badge, body }) => generatedIdea(badge) && /river cafe|6:30/i.test(body));
assert.match((await swipeToIdea(({ badge, body }) => !generatedIdea(badge) && /6:30/.test(body))).body, /6:30/);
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

// Add a long outgoing fixture only to the synthetic provider after the normal journey.
const longText = Array.from({ length: 12 }, (_, i) =>
  `Line ${i + 1}: Verify the transcript stays fully on screen.`,
).join("\n");
const seeded = await request(server + "/api/glasses/action", {
  operationId: randomUUID(),
  action: { kind: "send", chatId: "demo:design", messageId: 0, text: longText },
  revision: "",
  confirmed: true,
}, token);
assert.equal(seeded.status, "sent");
assert.equal((await history("demo:design")).at(-1).text, longText);
await shortcut("Open inbox");
await choose("Design team");
assert.equal((await frame()).transcript.length, 1);
assert.equal((await frame()).transcript[0].lines.length, 7);
assert.match((await frame()).transcript[0].lines.at(-1), /…$/);
assert.match((await frame()).footer, /Tap  Read/);
await shot("14-long-transcript", (litIn, alphaAt) => {
  const fill = alphaAt(500, 47);
  assert(fill >= 45 && fill <= 110, `Expected dim fill in long bubble, got alpha=${fill}`);
  assert.equal(litIn(240, 185, 290, 10), 290 * 10, "Long outgoing bubble has a tile seam");
  for (let i = 0; i < 7; i++) {
    let brightPixels = 0;
    for (let y = 51 + i * 27; y < 72 + i * 27; y++) {
      for (let x = 106; x < 530; x++) if (alphaAt(x, y) > fill + 70) brightPixels++;
    }
    assert(brightPixels > 70, "Missing bright glyphs on long transcript line " + (i + 1));
  }
  assert.equal(litIn(12, 239, 552, 14), 0, "Transcript overlaps footer gap");
  assert(litIn(12, 253, 140, 35) > 80, "Missing Read label");
});
await tap();
const longPages = [(await frame()).body];
while ((await frame()).footer.includes("Next page")) {
  assert(longPages.length < 5, "Read should reach its final page");
  await tap();
  longPages.push((await frame()).body);
}
assert.equal(longPages.join("\n"), longText);
await shot("15-long-read-last");

const entries = (await request(sim + "/api/console")).entries;
const boot401 = entries.filter(isExpiredBootDialogs401);
const errors = entries.filter(
  (entry) => (entry.level === "error" && !isExpiredBootDialogs401(entry)) ||
    entry.message.startsWith("Outgoing bubble fill unavailable:"),
);
assert.ok(
  boot401.length <= boot401s,
  "unexpected extra 401 on /api/glasses/dialogs after boot",
);
assert.deepEqual(errors, []);
const result = "PASS: " +
    count +
    " framebuffers; five inbox rows; outlined incoming and filled outgoing bubbles, chronological three-message thread, moving focus, seven-line long preview and exact Read; exact reply, cancellation, inline receipt; shortcuts, save, reaction, and Catch-up source.";
await writeFile(join(evidence, "report.json"), JSON.stringify({
  source: "official Even Hub simulator automation",
  synthetic: true,
  physicalDevice: false,
  framebuffer: { width: 576, height: 288, count },
  unexpectedConsoleErrors: errors.length,
  result,
}, null, 2) + "\n");
console.log(result);
