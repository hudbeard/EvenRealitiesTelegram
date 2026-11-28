import assert from "node:assert/strict";
import { test } from "node:test";
import { demoHarness, focusRow } from "./helpers/glasses-harness.js";
import { page } from "../src/glasses/display.js";
import { GlassesApp, wrap } from "../src/glasses/controller.js";

test("one inbox tap opens a chronological transcript; only the focused row is seen and replied to", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    await focusRow(h.app, "Build night");
    await h.app.input("tap");
    const { frame } = h.app;
    assert.match(
      frame.body,
      /Leo: Meet at the station[\s\S]+Leo: Update: meet at River Cafe[\s\S]+Nia: I have a spare charger\./,
    );
    const lens = page(frame).textObject;
    const cursor = lens.find((box) => box.containerName === "focus")!;
    const focused = lens.find((box) =>
      box.content?.startsWith("Leo: Update:"),
    )!;
    const later = lens.find((box) => box.content?.startsWith("Nia:"))!;
    assert.equal(
      cursor.yPosition! + (cursor.content!.split("\n").length - 1) * 27,
      focused.yPosition,
    );
    assert.equal(focused.textColor, 4);
    assert(later.textColor! < focused.textColor!);
    assert.equal(lens.filter((box) => box.isEventCapture === 1).length, 1);
    assert(lens.length <= 8);
    await h.app.settled();
    assert.deepEqual(h.reads(), ["demo:crew#21"]);
    await h.app.input("down");
    await h.app.settled();
    assert.deepEqual(h.reads(), ["demo:crew#21", "demo:crew#22"]);
    await h.app.input("tap");
    assert.match(h.app.frame.context ?? "", /Re Nia: I have a spare charger/);
    assert.deepEqual(h.p.writes, []);
  } finally {
    h.close();
  }
});

test("opening actions or a reply from search does not acknowledge a result", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    const chat = h.app.chats.find((c) => c.id === "demo:crew")!;
    await h.app.openChat(chat, "River Cafe");
    await h.app.selectShortcut(5); // Message actions
    assert.equal(h.app.reply?.id, 21);
    await h.app.input("back");
    await h.app.input("tap"); // Reply review
    assert.match(h.app.frame.context ?? "", /River Cafe/);
    await h.app.settled();
    assert.deepEqual(h.reads(), []);
  } finally {
    h.close();
  }
});

test("a long focused message uses the full transcript window but is seen only after completing Read", async () => {
  const reads: number[] = [];
  const chat = {
    id: "c",
    title: "Group",
    kind: "group" as const,
    unread: 1,
    readMaxId: 0,
  };
  const text = Array.from(
    { length: 14 },
    (_, i) => `Line ${i + 1}: ${"W".repeat(25)}`,
  ).join("\n");
  const message = {
    id: 1,
    chatId: "c",
    sender: "Leo",
    text,
    outgoing: false,
    date: 0,
    revision: "r",
  };
  const app = new GlassesApp(
    async (path, body) => {
      if (path.endsWith("/read")) {
        reads.push((body as { messageId: number }).messageId);
        return {};
      }
      return { chat, messages: [message] };
    },
    () => {},
  );
  await app.openChat(chat);
  assert.equal(app.frame.transcript?.[0].lines.length, 7);
  assert.match(app.frame.footer, /Tap  Read/);
  await app.settled();
  assert.deepEqual(reads, []);
  await app.input("tap");
  const read: string[] = [];
  for (let i = 0; i < 3; i++) {
    read.push(app.frame.body);
    await app.settled();
    assert.deepEqual(reads, []);
    await app.input("tap");
  }
  assert.equal(read.join("\n"), wrap(text).join("\n"));
  await app.settled();
  assert.deepEqual(reads, [1]);
});
