import assert from "node:assert/strict";
import { test } from "node:test";
import { demoHarness, focusRow } from "./helpers/glasses-harness.js";
import { page } from "../src/glasses/display.js";
import { GlassesApp, wrap } from "../src/glasses/controller.js";
import { getTextWidth } from "@evenrealities/pretext";
import { transcriptWindow } from "../src/glasses/transcript.js";
import { bubbleFill } from "../src/glasses/bubble-fill.js";

test("the browser preview preserves authored line breaks without carrying over lens wraps", () => {
  const opening = "Update: meet at River Cafe at 6:30 instead of the station.";
  const {
    rows: [row],
  } = transcriptWindow(
    [
      {
        id: 1,
        chatId: "c",
        sender: "Leo",
        outgoing: false,
        date: 0,
        text: `${opening}\r\n\r\nBring a charger.`,
      },
    ],
    0,
  );
  assert(row.lines.length > 3, "The lens wraps the first paragraph");
  assert.equal(row.preview, `Leo: ${opening}\n\nBring a charger.`);
});

test("outgoing bubbles show only the authored text, including a literal Me: when present", () => {
  const message = {
    id: 1, chatId: "c", sender: "Me", outgoing: true, date: 0,
    text: "Me: that's what the sign says.\r\nBring a charger.",
  };
  const { rows: [row] } = transcriptWindow([message], 0);
  assert.equal(row.preview, "Me: that's what the sign says.\nBring a charger.");
  assert.equal(row.lines[0], "Me: that's what the sign says.");
});

test("incoming and outgoing messages render as opposite-anchored, content-sized lens bubbles", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    await focusRow(h.app, "Maya");
    await h.app.input("tap");
    const { frame } = h.app;
    assert.deepEqual(
      frame.transcript?.map((row) => row.outgoing),
      [true, false],
    );
    const layout = page(frame);
    assert(layout.imageObject.length > 0 && layout.imageObject.length <= 2);
    const boxes = layout.textObject.filter((box) =>
      box.containerName!.startsWith("transcript"),
    );
    const [sent, received] = boxes;
    assert.match(sent.content!.trimStart(), /^I will bring/);
    let edge = sent.xPosition! + sent.width!;
    for (const fill of layout.imageObject) {
      assert.equal(fill.xPosition! + fill.width!, edge);
      assert.equal(fill.yPosition, sent.yPosition);
      assert.equal(fill.height, sent.height);
      assert(fill.width! <= 288 && fill.zOrderIndex! < sent.zOrderIndex!);
      edge = fill.xPosition!;
    }
    assert.equal(edge, sent.xPosition);
    assert(sent.xPosition! > received.xPosition!);
    assert(
      sent.xPosition! + sent.width! > received.xPosition! + received.width!,
    );

    for (const box of boxes) {
      assert(box.borderWidth! > 0 && box.borderRadius! > 0);
      const inset = 2 * (box.paddingLength! + box.borderWidth!);
      const widest = Math.max(...box.content!.split("\n").map(getTextWidth));
      assert(widest + inset <= box.width! && box.width! < widest + inset + 16);
    }
    await h.app.input("up");
    const movedLayout = page(h.app.frame);
    assert.deepEqual(movedLayout.imageObject, layout.imageObject);
    const moved = movedLayout.textObject.filter((box) =>
      box.containerName!.startsWith("transcript"),
    );
    assert.deepEqual(
      moved.map(({ textColor, ...box }) => box),
      boxes.map(({ textColor, ...box }) => box),
    );
    assert(moved[0].textColor! > moved[1].textColor!);
    await h.app.input("back");
    assert.equal(page(h.app.frame).imageObject.length, 1);
  } finally {
    h.close();
  }
});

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
    assert.equal(page(frame).imageObject.length, 0, "Incoming-only chats need no image uploads");
    const cursor = lens.find((box) => box.containerName === "focus")!;
    const focused = lens.find((box) =>
      box.content?.trimStart().startsWith("Leo: Update:"),
    )!;
    const later = lens.find((box) =>
      box.content?.trimStart().startsWith("Nia:"),
    )!;
    assert.equal(
      cursor.yPosition,
      focused.yPosition! + focused.paddingLength! + focused.borderWidth!,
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

test("a wide seven-line fill uses four legal tiles, including when the remainder is under 20px", () => {
  for (const bubble of [
    { x: 256, y: 45, width: 290, height: 145 },
    { x: 76, y: 45, width: 470, height: 193 },
  ]) {
    const tiles = bubbleFill([bubble]);
    assert.equal(tiles.length, 4);
    const coverage = new Uint8Array(bubble.width * bubble.height);
    for (const { bounds: tile } of tiles) {
      assert(tile.width >= 20 && tile.width <= 288);
      assert(tile.height >= 20 && tile.height <= 144);
      for (let y = tile.y; y < tile.y + tile.height; y++) {
        for (let x = tile.x; x < tile.x + tile.width; x++) {
          coverage[(y - bubble.y) * bubble.width + x - bubble.x]++;
        }
      }
    }
    assert(coverage.every((pixel) => pixel === 1), "Tiles cannot leave a seam or overlap");
  }
});

test("the search end slot distinguishes reaching the end from finding no matches", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    await h.app.openChat(h.app.chats.find((c) => c.id === "demo:crew")!, "River Cafe");
    await h.app.input("down");
    assert.match(h.app.frame.body, /End of search results/);
    assert.match(h.app.frame.footer, /Clear search/);
    await h.app.input("up");
    assert.match(h.app.frame.transcript?.find((row) => row.focused)?.preview ?? "", /River Cafe/);
    await h.app.openChat(h.app.chat!, "rainbow bicycles");
    assert.match(h.app.frame.body, /No messages match your search/);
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
  assert.match(app.frame.transcript![0].lines.at(-1)!, /…$/);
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
