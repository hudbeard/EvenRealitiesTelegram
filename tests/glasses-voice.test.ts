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
    assert.match(h.app.frame.footer, /Tap  Close preview/);
    h.tick(2000);
    await h.app.input("tap");
    assert(!h.calls.some((call) => call.path === "/glasses/action"));
    assert.equal(h.app.frame.title, "Maya");
  } finally {
    h.close();
  }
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
