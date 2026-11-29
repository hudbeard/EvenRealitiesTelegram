import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Problem, Store } from "../server/store.js";
import { PersonalService } from "../server/personal/service.js";
import { DemoPersonal } from "../server/personal/demo.js";
import { catchup } from "../server/personal/brief.js";

test("confirmed demo reactions belong to one chat and message, not a saved copy", async (t) => {
  const provider = new DemoPersonal();
  const store = new Store(":memory:");
  t.after(() => store.close());
  const service = new PersonalService(store, provider);
  const chatId = "demo:maya";
  const otherChatId = "demo:crew";
  await service.select([chatId, otherChatId]);
  const source = (await service.history(chatId)).messages.find(
    (m) => m.id === 11,
  )!;
  provider.messages.push({ ...source, chatId: otherChatId });
  const target = { chatId, messageId: source.id };
  const reaction = await service.act(
    randomUUID(),
    { kind: "react", ...target, reaction: "❤️" },
    source.revision,
  );
  assert.equal(reaction.status, "sent");
  const maya = (await service.history(chatId)).messages;
  assert.deepEqual(maya.map((m) => m.myReaction), [undefined, "❤️"]);
  const other = (await service.history(otherChatId)).messages.find(
    (m) => m.id === source.id,
  );
  assert.ok(other);
  assert.equal(other.myReaction, undefined);
  const save = await service.act(randomUUID(), { kind: "save", ...target }, source.revision);
  assert.equal(save.status, "sent");
  const [saved] = (await provider.history(await provider.saved())).messages;
  assert.equal(saved.text, source.text);
  assert.equal(saved.myReaction, undefined);
});

test("edits to older already-read sources appear after the checkpoint without inventing a plan change", () => {
  const cards = catchup(
    [{ id: "one", title: "Chat", kind: "dm", unread: 0, readMaxId: 10 }],
    [
      {
        id: 5,
        chatId: "one",
        sender: "Maya",
        text: "Corrected the spelling.",
        outgoing: false,
        date: 10,
        editedAt: 60,
      },
    ],
    50,
  );
  assert.equal(cards[0]?.title, "A source message was edited");
  assert.equal(cards[0]?.evidence[0].messageId, 5);
});
test("catch-up cards cite the new plan and its linked original without inventing a decision", async () => {
  const p = new DemoPersonal(),
    s = new Store(":memory:"),
    service = new PersonalService(s, p);
  await service.select(["demo:crew", "demo:maya", "demo:design"]);
  const brief = await service.brief();
  assert.equal(brief.cards[0].kind, "change");
  assert.match(brief.cards[0].evidence[0].quote, /River Cafe/);
  assert.match(brief.cards[0].evidence[1].quote, /station/);
  assert.ok(brief.cards.some((c) => c.kind === "commitment"));
  assert.ok(brief.cards.some((c) => c.kind === "reply"));
  assert.ok(brief.cards.every((c) => c.evidence.length));
  s.close();
});
test("unselected chats cannot be read or acted on, and an edit invalidates the reviewed action", async () => {
  const p = new DemoPersonal(),
    s = new Store(":memory:"),
    service = new PersonalService(s, p);
  await assert.rejects(service.history("demo:maya"), /Choose this chat/);
  await service.select(["demo:maya"]);
  const m = (await service.history("demo:maya")).messages.at(-1)!;
  p.messages.find((x) => x.id === m.id && x.chatId === m.chatId)!.text =
    "Actually, no prototype needed.";
  await assert.rejects(
    service.act(
      randomUUID(),
      {
        kind: "reply",
        chatId: m.chatId,
        messageId: m.id,
        text: "I will bring it.",
      },
      m.revision,
    ),
    /Source changed/,
  );
  assert.equal(p.writes.length, 0);
  s.close();
});
test("personal replies are custom, sent once as the user, and bound to their reviewed operation", async () => {
  const p = new DemoPersonal(),
    s = new Store(":memory:"),
    service = new PersonalService(s, p);
  await service.select(["demo:maya"]);
  const m = (await service.history("demo:maya")).messages.at(-1)!;
  const id = randomUUID(),
    action = {
      kind: "reply" as const,
      chatId: m.chatId,
      messageId: m.id,
      text: "Yes, I have the prototype and the charger.",
    };
  const [a, b] = await Promise.all([
    service.act(id, action, m.revision),
    service.act(id, action, m.revision),
  ]);
  assert.ok([a.status, b.status].includes("sent"));
  assert.equal(p.writes.length, 1);
  assert.equal(p.writes[0].text, action.text);
  await assert.rejects(
    service.act(id, { ...action, text: "Something else" }, m.revision),
    /Confirmation changed/,
  );
  s.close();
});
test("opening source can advance normal Telegram read state and a checkpoint clears old catch-up cards", async () => {
  const p = new DemoPersonal(),
    s = new Store(":memory:"),
    service = new PersonalService(s, p);
  await service.select(["demo:maya"]);
  await p.read("demo:maya", 11);
  assert.equal((await p.dialogs())[0].unread, 0);
  service.checkpoint();
  assert.equal((await service.brief()).cards.length, 0);
  s.close();
});
test("revocation during source validation stops a confirmed write before dispatch", async (t) => {
  const store = new Store(":memory:"), provider = new DemoPersonal();
  t.after(() => store.close());
  const service = new PersonalService(store, provider);
  const message = (await service.accountHistory("demo:maya")).messages.at(-1)!;
  const pairing = store.pair();
  assert(store.approve(pairing.code));
  const token = store.pairing(pairing.id).token!;
  const history = provider.history.bind(provider);
  provider.history = async (...args) => {
    store.revoke(token);
    return history(...args);
  };
  const id = randomUUID();
  await assert.rejects(service.act(id, {
    kind: "reply", chatId: message.chatId, messageId: message.id, text: "Synthetic draft",
  }, message.revision, true, () => {
    if (!store.authorize(token)) throw new Problem(401, "Pair the display first.");
  }), { status: 401 });
  assert.equal(provider.writes.length, 0);
  assert.equal(store.db.prepare("SELECT id FROM personal_actions WHERE id=?").get(id), undefined);
});
