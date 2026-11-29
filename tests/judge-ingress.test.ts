import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const route = "/api/glasses/chats/demo%3Amaya/reply-ideas";
const origin = "https://judge.example.com";
const valid = { messageId: 11, revision: "a".repeat(64) };
for (const judge of [false, true]) {
  test(`ingress ${judge ? "accepts only bounded paired fixture references" : "denies AI by default"}`, async () => {
    let requests = 0;
    const app = createServer((req, res) => {
      requests++;
      if (req.headers.authorization !== "Bearer " + "b".repeat(64)) return res.writeHead(401).end();
      let raw = "";
      req.on("data", c => { raw += c.toString(); });
      req.on("end", () => { assert.deepEqual(JSON.parse(raw), valid); res.writeHead(200).end("{}"); });
    }).listen(0, "127.0.0.1");
    const dummy = createServer().listen(0, "127.0.0.1");
    await Promise.all([once(app, "listening"), once(dummy, "listening")]);
    const port = (dummy.address() as { port: number }).port;
    await new Promise<void>(resolve => dummy.close(() => resolve()));
    const guard = spawn(process.execPath, [fileURLToPath(new URL("../deploy/preview/ingress.mjs", import.meta.url))], {
      env: { PATH: process.env.PATH, FIELDLINE_GUARD_PORT: String(port), PERSONAL_PORT: String((app.address() as { port: number }).port),
        FIELDLINE_PAGE: fileURLToPath(new URL("../glasses.html", import.meta.url)), PERSONAL_ORIGIN: origin,
        ...(judge ? { FIELDLINE_JUDGE_REPLIES: "true" } : {}) }, stdio: "ignore",
    });
    const base = `http://127.0.0.1:${port}`;
    const send = (path: string, body: unknown, from = origin, auth = "Bearer " + "b".repeat(64)) => fetch(base + path, { method: "POST", headers: { origin: from, "content-type": "application/json", authorization: auth }, body: JSON.stringify(body) });
    try {
      let readiness: Response | undefined;
      for (let i = 0; i < 30 && !readiness; i++) {
        try { readiness = await fetch(base + "/glasses.html"); } catch { await new Promise(resolve => setTimeout(resolve, 30)); }
      }
      assert.equal(readiness?.status, 200);
      if (!judge) assert.equal((await send(route, valid)).status, 404);
      else {
        assert.equal((await send(route, valid, "https://other.invalid")).status, 403);
        assert.equal((await send(route, valid, origin, "bad")).status, 401);
        assert.equal((await send(route, { ...valid, prompt: "private" })).status, 400);
        assert.equal((await send(route, { ...valid, revision: "x".repeat(200) })).status, 413);
        assert.equal((await send(route + "?custom=1", valid)).status, 404);
        assert.equal((await send("/api/glasses/action", valid)).status, 404);
        assert.equal((await send("/api/login/start", valid)).status, 404);
        assert.equal((await send("/fixture-replies", valid)).status, 404);
        assert.equal(requests, 0);
        assert.equal((await send(route, valid)).status, 200);
        assert.equal(requests, 1);
      }
    } finally {
      guard.kill(); app.closeAllConnections(); app.close();
    }
  });
}
