import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { DemoPersonal } from "../server/personal/demo.js";
import { judgeFixtureId, createJudgeReplyServer, judgeReplyClient } from "../server/personal/judge-replies.js";

const key = "a".repeat(64), valid = { messageId: 11, revision: createHash("sha256").update(JSON.stringify("Can you bring the prototype too?")).digest("hex") };

test("only an incoming immutable fixture reference can select a public reply idea", () => {
  const p = new DemoPersonal();
  const source = p.messages.find(message => message.id === 11)!;
  assert.equal(judgeFixtureId("demo:maya", valid, { ...source, revision: valid.revision }), "maya-11");
  assert.equal(judgeFixtureId("demo:maya", { ...valid, transcript: "private" }, { ...source, revision: valid.revision }), undefined);
  assert.equal(judgeFixtureId("demo:maya", valid, { ...source, text: "changed", revision: valid.revision }), undefined);
  assert.equal(judgeFixtureId("demo:maya", valid, { ...source, outgoing: true, revision: valid.revision }), undefined);
  assert.equal(judgeFixtureId("demo:crew", valid, { ...source, revision: valid.revision }), undefined);
  assert.equal(judgeFixtureId("demo:maya", { ...valid, revision: "0".repeat(64) }, { ...source, revision: valid.revision }), undefined);
});

test("Mac hardware-side boundary shares one cold generation, keeps fixture selection server-owned, and fails closed", async () => {
  let calls = 0;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const events: string[] = [];
  const server = createJudgeReplyServer(key, async text => {
    calls++;
    assert.equal(text, "Can you bring the prototype too?");
    await blocked;
    return ["Which prototype should I pack?"];
  }, event => events.push(event));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const url = `http://127.0.0.1:${port}/fixture-replies`;
  const send = (payload: unknown, secret = key, path = url) => fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-fixture-key": secret }, body: JSON.stringify(payload) });
  try {
    assert.equal((await send({ fixture: "maya-11" }, "bad")).status, 401);
    assert.equal((await send({ fixture: "maya-11", prompt: "private" })).status, 400);
    assert.equal((await send({ fixture: "unknown" })).status, 400);
    assert.equal((await send("x".repeat(129))).status, 413);
    assert.equal((await send({ fixture: "maya-11" }, key, url.replace("fixture-replies", "v1/chat/completions"))).status, 404);
    assert.equal(calls, 0);
    const client = judgeReplyClient(port, key);
    const a = client("maya-11");
    while (!events.includes("cold-start")) await new Promise(resolve => setTimeout(resolve, 10));
    const b = client("maya-11");
    while (!events.includes("join")) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(await client("crew-21"), []);
    release();
    assert.deepEqual(await Promise.all([a, b, client("maya-11")]), Array(3).fill(["Which prototype should I pack?"]));
    assert.deepEqual(await client("maya-11"), ["Which prototype should I pack?"]);
    assert.equal(calls, 1);
    assert.ok(events.includes("cache-hit"));
  } finally {
    release(); server.closeAllConnections(); server.close();
  }
  const dead = createServer(); dead.listen(0, "127.0.0.1"); await once(dead, "listening");
  const deadPort = (dead.address() as { port: number }).port;
  await new Promise<void>(resolve => dead.close(() => resolve()));
  assert.deepEqual(await judgeReplyClient(deadPort, key)("maya-11"), []);
});
