import { test } from "node:test";
import assert from "node:assert/strict";
import { page } from "../src/glasses/display.js";
import { clampLines } from "../src/glasses/text.js";
import { getTextWidth } from "@evenrealities/pretext";
import { demoHarness } from "./helpers/glasses-harness.js";

test("the demo inbox shows five rows and the unread total together", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    const f = h.app.frame;
    assert.equal(f.split?.rows.length, 5);
    assert.equal(f.badge, "DEMO");
    assert.equal(f.split?.summary, "3 unread");
    const layout = page(f);
    assert.ok(layout.textObject.length + layout.listObject.length <= 8);
    assert.equal(layout.textObject.filter((c) => c.isEventCapture).length, 1);
    assert.match(layout.textObject.find((c) => c.containerName === "rail")?.content ?? "", /^▶ .*Maya/);
    const first = f.split.rows[0];
    for (let i = 0; i < 4; i++) await h.app.input("down");
    assert.equal(h.app.frame.split?.rows[0], first);
    await h.app.input("down");
    assert.equal(h.app.frame.split?.rows[0], f.split.rows[1]);
    assert.equal(h.app.frame.split?.index, 4);
  } finally {
    h.close();
  }
});

test("the final page of a long reply has its own send guard", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    await h.app.input("tap");
    h.app.prepareDictation();
    const text = "I will bring the prototype. ".repeat(35);
    await h.app.voiceText(text);
    assert.equal(h.app.mode, "draft");
    while (h.app.frame.footer.includes("Next page")) await h.app.input("tap");
    await h.app.input("tap"); // draft → review, never send
    h.tick(1500);
    while (h.app.frame.footer.includes("Next page")) await h.app.input("tap");
    await h.app.input("tap");
    assert.equal(h.p.writes.length, 0);
    h.tick(1000);
    await h.app.input("tap");
    assert.equal(h.p.writes.length, 1);
    assert.equal(h.p.writes[0].text, text);
  } finally {
    h.close();
  }
});

test("an excerpt cropped at a full line uses one visible omission marker", () => {
  const pixels = getTextWidth("WWWW");
  const excerpt = clampLines("WWWW\nThe rest of the message", 1, pixels);
  assert.match(excerpt, /^W+…$/);
  assert.ok(getTextWidth(excerpt) <= pixels);
});

test("the send action leads the footer, with swipe and cancel visually secondary", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    await h.app.input("tap");
    await h.app.input("tap");
    const layout = page(h.app.frame);
    const primary = layout.textObject.find((c) => c.containerName === "footer");
    const secondary = layout.textObject.find((c) => c.containerName === "hints");
    assert.equal(primary?.content, "Tap: Send now");
    assert.equal(secondary?.content, "Swipe: Ideas  ·  Double tap: Back");
    assert.ok(primary!.textColor! > secondary!.textColor!);
  } finally {
    h.close();
  }
});

test("Catch-up previews the actual source before opening a card", async () => {
  const h = demoHarness();
  try {
    await h.app.start();
    await h.app.selectShortcut(9);
    const source = h.app.cards[0].evidence[0];
    assert.equal(h.app.frame.split?.detail, source.quote);
  } finally {
    h.close();
  }
});
