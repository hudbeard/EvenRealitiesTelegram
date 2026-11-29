import assert from "node:assert/strict";
import { test } from "node:test";
import { DemoPersonal } from "../server/personal/demo.js";
import { GlassesApp } from "../src/glasses/controller.js";

for (const judge of [false, true]) {
  test(`public display ${judge ? "surfaces fixture AI as a draft only" : "ignores generic AI capability"}`, async () => {
    const demo = new DemoPersonal();
    const calls: [string, unknown][] = [];
    let now = 0;
    const app = new GlassesApp(async (path, body) => {
      calls.push([path, body]);
      if (path === "/health") return { synthetic: true, publicPreview: true, replyIdeasEnabled: true, judgeReplyIdeas: judge };
      if (path === "/glasses/dialogs") return { chats: demo.chats, watched: [] };
      if (path.endsWith("/reply-ideas")) return { replies: ["Which prototype should I pack?"] };
      if (path.includes("/messages?")) return { chat: demo.chats[0], messages: demo.messages.filter(m => m.chatId === "demo:maya").map(m => ({ ...m, revision: "a".repeat(64) })) };
      if (path.endsWith("/read")) return {};
      throw new Error(path);
    }, () => {});
    app.now = () => now;
    await app.start();
    await app.input("tap");
    await app.input("tap");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.frame.title, "Draft · Maya");
    assert.doesNotMatch(app.frame.footer, /send now/i);
    assert.deepEqual(calls.filter(([path]) => path.endsWith("/reply-ideas")), judge ? [["/glasses/chats/demo%3Amaya/reply-ideas", { messageId: 11, revision: "a".repeat(64) }]] : []);
    if (judge) {
      assert.match(app.frame.badge ?? "", /AI ready/);
      await app.input("down");
      assert.match(app.frame.badge ?? "", /^AI /);
      assert.equal(app.frame.body, "Which prototype should I pack?");
    }
    now = 2000;
    await app.input("tap");
    assert.equal(app.frame.title, "Maya");
    assert.ok(!calls.some(([path]) => path.endsWith("/action")));
  });
}
