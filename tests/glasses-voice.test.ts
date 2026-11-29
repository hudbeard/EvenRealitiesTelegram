import { test } from "node:test";
import assert from "node:assert/strict";
import { GlassesMicrophone } from "../src/glasses/voice.js";
import { demoHarness } from "./helpers/glasses-harness.js";

test("hold/release sends joined PCM to the transcript service after mic shutdown", async () => {
  const events: string[] = [];
  const mic = new GlassesMicrophone({
    control: async (enabled) => {
      events.push(enabled ? "on" : "off");
      return true;
    },
    listening: (mode) => {
      events.push(mode);
    },
    processing: () => {
      events.push("processing");
    },
    transcribe: async (pcm) => {
      assert.equal(pcm.length, 3200);
      assert.equal(pcm[0], 4);
      assert.equal(pcm[1600], 7);
      events.push("transcribe");
      return "I’ll bring the prototype.";
    },
    draft: async (text) => {
      events.push(text);
    },
    restore: () => {
      events.push("restore");
    },
    error: (error) => {
      throw error;
    },
  });
  await mic.start("hold");
  mic.accept(new Uint8Array(1600).fill(4));
  mic.accept(new Uint8Array(1600).fill(7));
  await mic.stop();
  assert.deepEqual(events, [
    "on",
    "hold",
    "off",
    "processing",
    "transcribe",
    "I’ll bring the prototype.",
  ]);
  assert.equal(mic.busy, false);
});

test("cancelling during microphone startup disables it without sending audio for transcription", async () => {
  let enabled!: (result: boolean) => void;
  const ready = new Promise<boolean>((resolve) => {
    enabled = resolve;
  });
  const events: string[] = [];
  const mic = new GlassesMicrophone({
    control: async (on) => {
      events.push(on ? "on" : "off");
      return on ? ready : true;
    },
    listening: () => {
      assert.fail("Cancelled recording started listening");
    },
    processing: () => {
      assert.fail("Cancelled recording started processing");
    },
    transcribe: async () => assert.fail("Cancelled recording sent audio"),
    draft: async () => {
      assert.fail("Cancelled recording made a draft");
    },
    restore: () => {
      events.push("restore");
    },
    error: (error) => {
      throw error;
    },
  });
  const start = mic.start("hold");
  await Promise.resolve(); // wait until the bridge enable request is in flight
  mic.accept(new Uint8Array(3200));
  const cancel = mic.cancel();
  enabled(true);
  await Promise.all([start, cancel]);
  assert.deepEqual(events, ["on", "off", "restore"]);
  assert.equal(mic.busy, false);
});

test("public preview shows dictated text without offering or attempting a send", async () => {
  const h = demoHarness({ voice: true });
  const api = h.app.api;
  h.app.api = async (path, body) => path === "/health"
    ? { ...(await api(path, body)), publicDictation: true, dictationMaxSeconds: 10 }
    : api(path, body);
  try {
    await h.app.start();
    assert.equal(h.app.dictationMaxSeconds, 10);
    assert.equal(h.app.canDictate(), false, "preview does not dictate inbox searches");
    assert.doesNotMatch(h.app.frame.footer, /Hold  Find/);
    await h.app.input("tap");
    assert.equal(h.app.canDictate(), true, "preview still dictates replies");
    assert(!h.app.frame.shortcuts?.some((item) => item.label === "Find in chat"));
    h.app.prepareDictation();
    await h.app.voiceText("Nothing leaves as a message.");
    assert.equal(h.app.frame.title, "Draft · Maya");
    assert.equal(h.app.frame.body, "Nothing leaves as a message.");
    assert.match(h.app.frame.footer, /Tap  Review/);
    assert.equal(h.app.pending, undefined);
    await h.app.input("tap");
    assert.match(h.app.frame.footer, /Tap  Close preview/);
    h.tick(2000);
    await h.app.input("tap");
    assert(!h.calls.some((call) => call.path === "/glasses/action"));
    assert.equal(h.app.frame.title, "Draft · Maya");
  } finally {
    h.close();
  }
});

test("completed dictation appends to the focused reply draft; Review stages only the edited text", async () => {
  const h = demoHarness({ voice: true });
  try {
    await h.app.start();
    await h.app.input("tap");
    const source = h.app.messages[h.app.messageIndex];
    h.app.prepareDictation();
    h.app.setDraft("Typed first.");
    await h.app.voiceText("Spoken second.");
    assert.equal(h.app.mode, "draft");
    assert.equal(h.app.draft, "Typed first.\nSpoken second.");
    assert.equal(h.app.pending, undefined);
    h.app.editDraftText("Edited before review.");
    await h.app.input("tap");
    const action = h.app.pending as import("../server/personal/types.js").PersonalAction | undefined;
    assert.equal(action?.messageId, source.id);
    assert.equal(action?.text, "Edited before review.");
    await h.app.input("tap");
    assert.equal(h.p.writes.length, 0);
    await h.app.input("back");
    assert.equal(h.app.mode, "draft");
    assert.equal(h.app.draft, "Edited before review.");
    await h.app.input("back");
    h.app.openThreadDraft(true);
    assert.equal(h.app.draft, "", "new message and reply have distinct draft slots");
    await h.app.input("back");
    await h.app.input("tap");
    assert.equal(h.app.mode, "draft");
    assert.equal(h.app.draft, "Edited before review.");
  } finally { h.close(); }
});

test("voice intent binds the selected message, and voice search does not alter its draft", async () => {
  const h = demoHarness({ voice: true });
  try {
    await h.app.start();
    await h.app.input("tap");
    const first = h.app.messages[h.app.messageIndex];
    const intent = h.app.currentVoiceIntent();
    await h.app.input("up");
    assert.notEqual(h.app.messages[h.app.messageIndex]?.id, first.id);
    assert.notEqual(intent.prepare(), false);
    await h.app.voiceText("For the selected message.");
    assert.equal(h.app.reply?.id, first.id);
    await h.app.input("back");
    let intentForSearch;
    h.app.record = async intent => { intentForSearch = intent; };
    await h.app.startSearch("messages");
    assert.equal(intentForSearch!.purpose, "messages");
    intentForSearch!.prepare();
    await h.app.voiceText("prototype");
    assert.equal(h.app.query, "prototype");
    assert.deepEqual([...h.app.drafts.values()], ["For the selected message."]);
    await h.app.input("back");
    await h.app.input("back");
    const other = h.app.chats.find(chat => chat.id !== first.chatId)!;
    await h.app.openChat(other);
    assert.equal(intent.prepare(), false, "do not apply a recording to a different chat");
  } finally { h.close(); }
});

test("live decoding coalesces bounded PCM while recording; final PCM wins over a stale partial", async () => {
  const partials: { pcm: Uint8Array; signal: AbortSignal; resolve: (text: string) => void }[] = [];
  const words: string[] = [], drafts: string[] = [];
  const mic = new GlassesMicrophone({
    control: async () => true,
    listening: () => {}, processing: () => {}, restore: () => {}, error: error => { throw error; },
    transcribePartial: (pcm, signal) => new Promise(resolve => partials.push({ pcm, signal, resolve })),
    provisional: text => words.push(text),
    transcribe: async pcm => {
      assert.equal(pcm.length, 416_000);
      assert.equal(pcm[0], 1);
      return "Authoritative full recording.";
    },
    draft: async text => { drafts.push(text); },
  });
  await mic.start("toggle", 30_000, true);
  mic.accept(new Uint8Array(96_000).fill(1));
  assert.equal(partials.length, 1);
  assert.equal(partials[0].pcm.length, 96_000);
  mic.accept(new Uint8Array(316_800).fill(2));
  assert.equal(partials.length, 1, "coalesce while a decoder is in flight");
  partials[0].resolve("Real provisional words.");
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(words, ["Real provisional words."]);
  assert.deepEqual(drafts, []);
  mic.accept(new Uint8Array(3200).fill(3));
  assert.equal(partials.length, 2);
  assert.equal(partials[1].pcm.length, 320_000);
  assert.equal(partials[1].pcm[0], 2);
  assert.equal(partials[1].pcm.at(-1), 3);
  await mic.stop();
  assert(partials[1].signal.aborted);
  partials[1].resolve("Do not display me.");
  await Promise.resolve();
  assert.deepEqual(words, ["Real provisional words."]);
  assert.deepEqual(drafts, ["Authoritative full recording."]);
});

test("cancel aborts live decoding without committing a final transcript", async () => {
  let partialSignal!: AbortSignal, late!: (text: string) => void;
  const mic = new GlassesMicrophone({
    control: async () => true,
    listening: () => {}, processing: () => {}, restore: () => {}, error: error => { throw error; },
    transcribePartial: (_pcm, signal) => new Promise(resolve => { partialSignal = signal; late = resolve; }),
    provisional: () => assert.fail("cancelled clip published provisional text"),
    transcribe: async () => assert.fail("cancelled clip uploaded a final request"),
    draft: async () => assert.fail("cancelled clip modified the draft"),
  });
  await mic.start("hold", 30_000, true);
  mic.accept(new Uint8Array(96_000));
  await mic.cancel();
  assert(partialSignal.aborted);
  late("Discard me");
  await Promise.resolve();
});

test("an over-limit clip closes the microphone and is discarded without an upload", async () => {
  const calls: string[] = [];
  const mic = new GlassesMicrophone({
    control: async (on) => { calls.push(on ? "on" : "off"); return true; },
    listening: () => {}, processing: () => {},
    transcribe: async () => assert.fail("Over-limit audio was uploaded"),
    draft: async () => assert.fail("Over-limit audio produced a draft"),
    restore: () => { calls.push("restored"); },
    error: () => { calls.push("notice"); },
  });
  await mic.start("hold", 10000);
  mic.accept(new Uint8Array(3200));
  mic.accept(new Uint8Array(320000));
  await mic.stop();
  assert.deepEqual(calls, ["on", "off", "restored", "notice"]);
});
