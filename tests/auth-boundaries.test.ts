import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { createServer as httpServer } from "node:http";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";

const entry = new URL("../server/personal/index.ts", import.meta.url);
async function port() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((done) => server.close(() => done()));
  return address.port;
}
async function start(t: TestContext, args: string[], env: NodeJS.ProcessEnv = {}) {
  const cwd = await mkdtemp(resolve(process.env.TMPDIR ?? ".", "fieldline-auth-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const [displayPort, ownerPort] = await Promise.all([port(), port()]);
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), entry.pathname, ...args], {
    cwd,
    env: { PATH: process.env.PATH, PERSONAL_PORT: String(displayPort), PERSONAL_OWNER_PORT: String(ownerPort), ...env },
  });
  const exited = once(child, "exit");
  let output = "";
  child.stderr.on("data", (chunk) => output += chunk);
  child.stdout.on("data", (chunk) => output += chunk);
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const base = `http://127.0.0.1:${displayPort}`;
  const owner = `http://127.0.0.1:${ownerPort}`;
  async function ready() {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) assert.fail(output);
      try { await fetch(base + "/api/health"); return; } catch {}
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.fail(`Backend did not start: ${output}`);
  }
  return { base, owner, cwd, exited, output: () => output, ready };
}
const post = (body: object = {}, headers: Record<string, string> = {}) => ({
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});

test("startup never implicitly selects live mode or binds a live wildcard listener", async (t) => {
  const implicit = await start(t, []);
  assert.equal((await Promise.race([implicit.exited, implicit.ready()]))?.[0], 1);
  const exposed = await start(t, ["--live"], { PERSONAL_HOST: "0.0.0.0" });
  assert.equal((await Promise.race([exposed.exited, exposed.ready()]))?.[0], 1);
});

test("public demo has no Telegram browser login, owner listener, or external integrations", async (t) => {
  const app = await start(t, ["--public-demo"], {
    STT_API_URL: "https://example.invalid", REPLY_AI_URL: "https://example.invalid", REPLY_AI_MODEL: "unused",
    REPLY_AI_ALLOW_EXTERNAL: "true",
    FIELDLINE_WHISPER_CLI: "/nonexistent/whisper-cli", FIELDLINE_WHISPER_MODEL: "/nonexistent/tiny.en.bin",
  });
  await app.ready();
  const health = await (await fetch(app.base + "/api/health")).json();
  assert.equal(health.synthetic, true);
  assert.equal(health.voiceEnabled, false);
  assert.equal(health.publicDictation, false);
  assert.equal(health.replyIdeasEnabled, false);
  assert.equal((await fetch(app.base + "/login")).status, 404);
  assert.equal((await fetch(app.base + "/api/login/qr/start", post())).status, 404);
  await assert.rejects(fetch(app.owner + "/login"));
});

test("reply ideas coalesce per authorized display and current source revision", async (t) => {
  const prompts: unknown[] = [];
  const provider = httpServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    prompts.push(JSON.parse(JSON.parse(Buffer.concat(chunks).toString()).messages[1].content));
    await new Promise(done => setTimeout(done, 60));
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ replies: ["Which prototype should I bring?"] }) } }] }));
  }).listen(0, "127.0.0.1");
  await once(provider, "listening");
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  const address = provider.address();
  assert(address && typeof address !== "string");
  const app = await start(t, ["--demo"], {
    REPLY_AI_URL: `http://127.0.0.1:${address.port}/v1/chat/completions`, REPLY_AI_MODEL: "fixture",
  });
  await app.ready();
  const first = await pairDemo(app), second = await pairDemo(app);
  const chat = app.base + "/api/glasses/chats/demo:maya";
  const { messages } = await (await fetch(chat + "/messages", { headers: first })).json();
  const source = messages.find((m: { id: number }) => m.id === 11);
  const route = chat + "/reply-ideas";
  const ideas = (headers: Record<string, string> = first, revision = source.revision, messageId = source.id) =>
    fetch(route, post({ messageId, revision, text: "discard client text" }, headers));
  assert.equal((await ideas({})).status, 401);
  assert.equal((await ideas(first, "obsolete")).status, 409);
  assert.deepEqual(await (await ideas(first, messages[0].revision, messages[0].id)).json(), { replies: [] });
  assert.equal(prompts.length, 0);
  const expected = { replies: ["Which prototype should I bring?"] };
  for (const response of await Promise.all([ideas(), ideas()])) {
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), expected);
  }
  assert.deepEqual(await (await ideas()).json(), expected);
  assert.deepEqual(prompts, [{ telegramMessage: source.text }]);
  assert.deepEqual(await (await ideas(second)).json(), expected);
  assert.equal(prompts.length, 2);
  await fetch(app.base + "/api/logout", post({}, first));
  assert.equal((await ideas(first)).status, 401);
  assert.doesNotMatch(app.output(), /prototype|discard client text/);
});

async function pairDemo(app: Awaited<ReturnType<typeof start>>) {
  const { id, code } = await (await fetch(app.base + "/api/pair", post())).json();
  await fetch(app.base + "/api/pair/approve", post({ code }));
  const { token } = await (await fetch(app.base + "/api/pair/status", post({ id }))).json();
  assert.match(token, /^[a-f0-9]{64}$/);
  return { Authorization: "Bearer " + token };
}

const realReplyProvider = process.env.FIELDLINE_TEST_REPLY_AI_URL;
test("local GGUF generates grounded reply ideas through the paired synthetic API", {
  skip: realReplyProvider ? false : "provide FIELDLINE_TEST_REPLY_AI_URL for the local llama.cpp smoke",
}, async (t) => {
  const url = new URL(realReplyProvider!);
  assert(["127.0.0.1", "[::1]"].includes(url.hostname), "The smoke is loopback-only.");
  const app = await start(t, ["--demo"], {
    REPLY_AI_URL: url.href, REPLY_AI_MODEL: process.env.FIELDLINE_TEST_REPLY_AI_MODEL ?? "fieldline-local",
  });
  await app.ready();
  const headers = await pairDemo(app);
  for (const [id, messageId, topic] of [["demo:maya", 11, /prototype/i], ["demo:crew", 21, /river cafe|6:30/i]] as const) {
    const chat = app.base + "/api/glasses/chats/" + id;
    const history = async () => (await fetch(chat + "/messages", { headers })).json();
    const before = await history();
    const source = before.messages.find((item: { id: number }) => item.id === messageId);
    assert(source);
    async function ideas() {
      const since = performance.now();
      const r = await fetch(chat + "/reply-ideas", post({ messageId, revision: source.revision }, headers));
      assert.equal(r.status, 200);
      const { replies } = await r.json();
      return { replies, elapsed: Math.round(performance.now() - since) };
    }
    const generated = await ideas();
    assert(generated.replies.length > 0, "The live provider returned no valid ideas.");
    assert(generated.replies.some((reply: string) => topic.test(reply)), JSON.stringify(generated.replies));
    for (const reply of generated.replies) {
      assert.notEqual(reply, source.text);
      assert.match(reply, /\?$/);
    }
    const cached = await ideas();
    assert.deepEqual(cached.replies, generated.replies);
    assert.deepEqual(await history(), before, "Generating drafts must not send or acknowledge messages.");
    assert.equal(app.output().includes(source.text), false);
    t.diagnostic(`${id}#${messageId}: generation ${generated.elapsed} ms; cached ${cached.elapsed} ms; ${JSON.stringify(generated.replies)}`);
  }
});

const voiceOrigin = "https://fieldline.example";
async function startVoice(t: TestContext, program: string, mode = "--public-demo") {
  const dir = await mkdtemp(resolve(process.env.TMPDIR ?? ".", "fieldline-voice-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = resolve(dir, "whisper-cli"), model = resolve(dir, "tiny.en.bin");
  await writeFile(cli, `#!${process.execPath}\n${program}`, { mode: 0o700 });
  await writeFile(model, "test model");
  const app = await start(t, [mode], {
    PERSONAL_ORIGIN: voiceOrigin, FIELDLINE_WHISPER_CLI: cli, FIELDLINE_WHISPER_MODEL: model,
    FIELDLINE_PUBLIC_DICTATION: "true", STT_API_URL: "https://example.invalid",
  });
  return pairVoice(app);
}
async function pairVoice(app: Awaited<ReturnType<typeof start>>) {
  await app.ready();
  const { id, code } = await (await fetch(app.base + "/api/pair", post())).json();
  await fetch(app.base + "/api/pair/approve", post({ code }));
  const { token } = await (await fetch(app.base + "/api/pair/status", post({ id }))).json();
  assert.match(token, /^[a-f0-9]{64}$/);
  const headers = { Origin: voiceOrigin, "Content-Type": "application/octet-stream", Authorization: "Bearer " + token };
  const request = (overrides: Record<string, string> = {}, body = Buffer.alloc(3200, 9)) => fetch(app.base + "/api/transcribe", {
    method: "POST", headers: { ...headers, ...overrides }, body,
  });
  return { ...app, headers, request };
}

test("provisional decoding is private local-only, bounded, and yields to final decoding", async (t) => {
  const app = await startVoice(t, `const chunks = [];
    process.stdin.on('data', b => chunks.push(b));
    process.stdin.on('end', () => {
      const wav = Buffer.concat(chunks);
      if (wav[44] === 7) setTimeout(() => process.stdout.write('late partial'), 5000);
      else process.stdout.write('final words');
    });`, "--demo");
  const health = await (await fetch(app.base + "/api/health")).json();
  assert.equal(health.liveDictation, true);
  const route = app.base + "/api/transcribe/partial";
  const partial = (body: Buffer<ArrayBuffer>, headers = app.headers) => fetch(route, { method: "POST", headers, body });
  assert.equal((await partial(Buffer.alloc(96000, 7), { ...app.headers, Authorization: "" })).status, 401);
  assert.equal((await partial(Buffer.alloc(320002, 7))).status, 413);
  const slow = partial(Buffer.alloc(96000, 7));
  await new Promise(done => setTimeout(done, 100));
  assert.equal((await partial(Buffer.alloc(96000, 7))).status, 429);
  assert.deepEqual(await (await app.request()).json(), { text: "final words" });
  assert.equal((await slow).status, 503);
  const cloud = await pairVoice(await start(t, ["--demo"], { PERSONAL_ORIGIN: voiceOrigin, STT_API_URL: "https://example.invalid" }));
  assert.equal((await (await fetch(cloud.base + "/api/health")).json()).liveDictation, false);
  assert.equal((await fetch(cloud.base + "/api/transcribe/partial", {
    method: "POST", headers: cloud.headers, body: Buffer.alloc(96000, 7),
  })).status, 404);
});

test("opt-in public dictation pipes authenticated PCM to the local CPU in memory", async (t) => {
  const app = await startVoice(t, `const chunks = [];
    process.stdin.on('data', b => chunks.push(b));
    process.stdin.on('end', () => {
      const wav = Buffer.concat(chunks);
      if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav[44] !== 9 ||
          !process.argv.includes('--no-gpu') || !process.argv.includes('--threads')) process.exit(1);
      process.stderr.write('private-engine-diagnostic');
      process.stdout.write(' Private synthetic transcript.\\n');
    });`);
  const health = await (await fetch(app.base + "/api/health")).json();
  assert.equal(health.voiceEnabled, true);
  assert.equal(health.publicDictation, true);
  assert.equal(health.liveDictation, false);
  assert.equal((await fetch(app.base + "/api/transcribe/partial", {
    method: "POST", headers: app.headers, body: Buffer.alloc(96000, 9),
  })).status, 404);
  assert.equal(health.dictationMaxSeconds, 10);
  assert.equal((await app.request({ Authorization: "Bearer " + "0".repeat(64) })).status, 401);
  const result = await app.request();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(await result.json(), { text: "Private synthetic transcript." });
  assert.doesNotMatch(app.output(), /private-engine-diagnostic|Private synthetic transcript/);
  for (const suffix of ["", "-wal", "-shm"]) {
    const sqlite = await readFile(resolve(app.cwd, ".data/personal-demo.sqlite" + suffix));
    assert.equal(sqlite.includes("Private synthetic transcript."), false);
    assert.equal(sqlite.includes(Buffer.alloc(3200, 9)), false);
  }
});

test("preview dictation rejects wrong origin, non-audio, oversized input and excess inference", async (t) => {
  const app = await startVoice(t, `process.stdin.resume();
    process.stdin.on('end', () => setTimeout(() => process.stdout.write('bounded'), 250));`);
  assert.equal((await app.request({ Origin: "https://other.example" })).status, 403);
  assert.equal((await app.request({ Origin: "" })).status, 403);
  assert.equal((await app.request({ "Content-Type": "text/plain" })).status, 415);
  assert.equal((await app.request({ "Content-Encoding": "gzip" })).status, 415);
  assert.equal((await app.request({}, Buffer.alloc(320002, 9))).status, 413);
  assert.equal((await app.request({}, Buffer.alloc(3201, 9))).status, 400);
  const simultaneous = await Promise.all([app.request(), app.request()]);
  assert.deepEqual(simultaneous.map(r => r.status).sort(), [200, 429]);
  assert.equal((await app.request()).status, 200);
  assert.equal((await app.request()).status, 429);
  assert.equal((await fetch(app.base + "/api/glasses/action", post({ confirmed: true }, { Authorization: app.headers.Authorization }))).status, 404);
  assert.equal((await fetch(app.base + "/api/logout", post({}, { Authorization: app.headers.Authorization }))).status, 200);
  assert.equal((await app.request()).status, 401);
});

async function startGuard(t: TestContext, app: Awaited<ReturnType<typeof start>>, enabled = true) {
  const listen = await port();
  const page = resolve(app.cwd, "glasses.html");
  await writeFile(page, "<!doctype html><body><main>test page</main></body>");
  const guard = spawn(process.execPath, [new URL("../deploy/preview/ingress.mjs", import.meta.url).pathname], {
    env: { FIELDLINE_GUARD_PORT: String(listen), PERSONAL_PORT: new URL(app.base).port,
      FIELDLINE_PAGE: page, PERSONAL_ORIGIN: voiceOrigin, FIELDLINE_PUBLIC_DICTATION: String(enabled) },
  });
  const closed = once(guard, "close");
  t.after(async () => { guard.kill(); await closed; });
  const base = `http://127.0.0.1:${listen}`;
  for (let i = 0; i < 40; i++) {
    if (guard.exitCode !== null) assert.fail("Preview guard did not start.");
    try { if ((await fetch(base + "/api/health")).ok) return base; } catch {}
    await new Promise(done => setTimeout(done, 25));
  }
  assert.fail("Preview guard did not respond.");
}

test("preview guard exposes only bounded audio uploads from the exact web origin", async (t) => {
  const app = await startVoice(t, `process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('through the guard'));`);
  const base = await startGuard(t, app);
  const probe = (headers = {}, body = Buffer.alloc(3200, 9), suffix = "") => fetch(base + "/api/transcribe" + suffix, {
    method: "POST", headers: { ...app.headers, ...headers }, body,
  });
  assert.equal((await fetch(base + "/api/transcribe")).status, 404);
  assert.equal((await probe({}, undefined, "?unexpected=1")).status, 404);
  assert.equal((await probe({ Origin: "" })).status, 403);
  assert.equal((await probe({ Authorization: "" })).status, 401);
  assert.equal((await probe({ Authorization: "Bearer " + "0".repeat(64) })).status, 401);
  assert.equal((await probe({ "Content-Type": "application/json" })).status, 415);
  assert.equal((await probe({ "Content-Encoding": "gzip" })).status, 415);
  assert.equal((await probe({}, Buffer.alloc(320002))).status, 413);
  const chunked = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(320002)); controller.close(); } });
  const streamed = await fetch(base + "/api/transcribe", {
    method: "POST", headers: app.headers, body: chunked, duplex: "half",
  } as RequestInit);
  assert.equal(streamed.status, 413);
  assert.deepEqual(await (await probe()).json(), { text: "through the guard" });
  for (const path of ["/api/glasses/action", "/api/login/qr/start", "/api/glasses/chats/demo:maya/read", "/api/transcribe/partial"]) {
    assert.equal((await fetch(base + path, post({}, { Authorization: app.headers.Authorization }))).status, 404);
  }
  for (const path of ["/personal.html", "/v1/audio/transcriptions", "/models/tiny.en.bin"]) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  const disabled = await startGuard(t, app, false);
  assert.equal((await fetch(disabled + "/api/transcribe", {
    method: "POST", headers: app.headers, body: Buffer.alloc(3200, 9),
  })).status, 404);
});

const realPCM = process.env.FIELDLINE_TEST_JFK_PCM;
test("native tiny.en recognizes real JFK speech through the guarded preview and private demo", {
  skip: realPCM ? false : "provide FIELDLINE_TEST_JFK_PCM and local whisper.cpp artifacts",
}, async (t) => {
  const env = {
    PERSONAL_ORIGIN: voiceOrigin,
    FIELDLINE_WHISPER_CLI: process.env.FIELDLINE_WHISPER_CLI,
    FIELDLINE_WHISPER_MODEL: process.env.FIELDLINE_WHISPER_MODEL,
  };
  const audio = await readFile(realPCM!);
  for (const mode of ["--public-demo", "--demo"]) {
    const preview = mode === "--public-demo";
    const app = await pairVoice(await start(t, [mode], { ...env, FIELDLINE_PUBLIC_DICTATION: String(preview) }));
    const base = preview ? await startGuard(t, app) : app.base;
    assert.equal((await (await fetch(base + "/api/health")).json()).voiceEnabled, true);
    if (!preview) {
      const provisional = await fetch(base + "/api/transcribe/partial", {
        method: "POST", headers: app.headers, body: audio.subarray(0, 160000),
      });
      assert.equal(provisional.status, 200, await provisional.clone().text());
      const { text } = await provisional.json();
      assert.match(text, /my fellow Americans ask not/i);
      t.diagnostic(`private provisional (first 5 seconds): ${text}`);
    }
    const since = performance.now();
    const result = await fetch(base + "/api/transcribe", { method: "POST", headers: app.headers, body: audio });
    assert.equal(result.status, 200, await result.clone().text());
    const { text } = await result.json();
    assert.match(text, /ask not what your country can do for you/i);
    assert.doesNotMatch(app.output(), /country can do for you/i);
    t.diagnostic(`${mode} ${Math.round(performance.now() - since)} ms: ${text}`);
  }
});

test("owner browser QR is opt-in, authenticated, same-origin, and absent on the display listener", async (t) => {
  const locked = await start(t, ["--live"]);
  await locked.ready();
  const cliKey = await readFile(resolve(locked.cwd, ".data/personal-approval.key"), "utf8");
  const auth = (key: string) => ({ Authorization: "Basic " + Buffer.from(`fieldline:${key}`).toString("base64") });
  assert.equal((await fetch(locked.owner + "/login", { headers: auth(cliKey) })).status, 404);

  const app = await start(t, ["--live"], { PERSONAL_BROWSER_LOGIN: "true" });
  await app.ready();
  const key = await readFile(resolve(app.cwd, ".data/personal-approval.key"), "utf8");
  assert.equal((await fetch(app.base + "/login", { headers: auth(key) })).status, 404);
  assert.equal((await fetch(app.owner + "/login")).status, 401);
  const browser = await fetch(app.owner + "/login", { headers: auth(key) });
  assert.equal(browser.status, 200);
  assert.equal(browser.headers.get("cache-control"), "no-store");
  assert.match(await browser.text(), /Start Telegram QR/);
  const startQr = app.owner + "/api/login/qr/start";
  assert.equal((await fetch(startQr, post({ explicit: true }, { ...auth(key), Origin: "https://untrusted.example" }))).status, 403);
  assert.equal((await fetch(startQr, post({ explicit: true }, { Origin: app.owner }))).status, 401);
  const same = { ...auth(key), Origin: app.owner };
  assert.equal((await fetch(startQr, post({}, same))).status, 400);
  assert.equal((await fetch(app.owner + "/api/login/phone/start", post({}, same))).status, 404);
  assert.equal((await fetch(app.owner + "/api/login/test/password", post({}, same))).status, 404);
  assert.equal((await fetch(app.owner + "/api/login/test/simulate-scan", post({}, same))).status, 404);
});

test("live pairing uses separate approval and redemption proofs, and the owner can revoke displays", async (t) => {
  const app = await start(t, ["--live"]);
  await app.ready();
  const key = await readFile(resolve(app.cwd, ".data/personal-approval.key"), "utf8");
  const auth = { Authorization: "Basic " + Buffer.from(`fieldline:${key}`).toString("base64"), "X-Fieldline-CLI": "1" };
  const pair = await (await fetch(app.base + "/api/pair", post())).json();
  const getToken = (id: string) => fetch(app.base + "/api/pair/status", post({ id }));
  assert.match(pair.id, /^[0-9a-f]{64}$/);
  assert.match(pair.code, /^\d{6}$/);
  assert.deepEqual(await (await getToken(pair.id)).json(), { token: null });
  assert.equal((await fetch(app.base + "/api/pair/approve", post({ code: pair.code }, auth))).status, 404);
  assert.equal((await fetch(app.owner + "/api/pair/approve", post({ code: pair.code }))).status, 401);
  const approve = () => fetch(app.owner + "/api/pair/approve", post({ code: pair.code }, auth));
  assert.deepEqual(await (await approve()).json(), { approved: true });
  assert.deepEqual(await (await approve()).json(), { approved: false });
  assert.equal((await getToken(pair.code)).status, 410);
  assert.equal((await fetch(app.base + "/api/pair/" + pair.id)).status, 404);
  const { token } = await (await getToken(pair.id)).json();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.notEqual(token, pair.id);
  assert.equal((await fetch(app.base + "/api/dialogs")).status, 401);
  // A signed-out provider answers 503 only after display authorization passes.
  const dialogs = () => fetch(app.base + "/api/dialogs", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await dialogs()).status, 503);
  assert.equal((await fetch(app.owner + "/api/pair/revoke-all", post({}, auth))).status, 200);
  assert.equal((await dialogs()).status, 401);
  assert.equal((await getToken(pair.id)).status, 410);
});

test("display CORS accepts exact configured origins, with wildcard only for synthetic demo", async (t) => {
  const app = await start(t, ["--live"], { PERSONAL_ORIGIN: "https://fieldline.example,https://webview.example" });
  await app.ready();
  const preflight = (base: string, origin: string) => fetch(base + "/api/pair/status", {
    method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
  });
  const allowed = await preflight(app.base, "https://webview.example");
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://webview.example");
  assert.match(allowed.headers.get("access-control-allow-headers") ?? "", /authorization/i);
  assert.equal(allowed.headers.get("access-control-allow-credentials"), null);
  const denied = await preflight(app.base, "https://webview.example.evil.test");
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  const demo = await start(t, ["--public-demo"]);
  await demo.ready();
  assert.equal((await preflight(demo.base, "null")).headers.get("access-control-allow-origin"), "*");
});
