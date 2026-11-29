import "dotenv/config";
import express from "express";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { Store, Problem } from "../store.js";
import { PersonalService } from "./service.js";
import { DemoPersonal } from "./demo.js";
import { AccountTelegram } from "./mtproto.js";
import { transcribe } from "./speech.js";
import { localSpeech, previewPCMLimit, partialPCMLimit } from "./local-speech.js";
import { replyProviderUrl, replySuggestionCache, suggestReplies } from "./reply-suggestions.js";
import { judgeFixtureId, judgeReplyClient, judgeSourceRequest } from "./judge-replies.js";
import { LoginManager, teleprotoLoginClient, writeFileAtomic } from "./login.js";
import { ownerApp } from "./owner.js";
import { SignedOutProvider, SwitchableProvider } from "./switchable.js";
const [mode, ...extra] = process.argv.slice(2);
if (extra.length || !["--demo", "--public-demo", "--live"].includes(mode))
  throw new Error("Choose exactly one mode: --demo, --public-demo, or --live.");
const demo = mode !== "--live",
  publicDemo = mode === "--public-demo",
  host = process.env.PERSONAL_HOST ?? "127.0.0.1",
  port = Number(process.env.PERSONAL_PORT ?? 3003),
  origin = process.env.PERSONAL_ORIGIN ?? (publicDemo ? "*" : `http://127.0.0.1:${port}`),
  sttUrl = publicDemo ? undefined : process.env.STT_API_URL,
  replyUrl = publicDemo ? undefined : process.env.REPLY_AI_URL,
  replyModel = publicDemo ? undefined : process.env.REPLY_AI_MODEL;
const publicDictation = publicDemo && process.env.FIELDLINE_PUBLIC_DICTATION === "true";
const judgeReplies = publicDemo && process.env.FIELDLINE_JUDGE_REPLIES === "true";
const replyIdeas = (() => {
  if (!replyUrl || !replyModel) return;
  const config = { url: replyUrl, model: replyModel, key: process.env.REPLY_AI_KEY,
    allowExternal: process.env.REPLY_AI_ALLOW_EXTERNAL === "true" };
  try { replyProviderUrl(config); } catch { return; }
  return replySuggestionCache(text => suggestReplies(text, config));
})();
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("PERSONAL_PORT must be a TCP port from 1 to 65535.");
if (host !== "127.0.0.1" && (!publicDemo || host !== "0.0.0.0"))
  throw new Error("Private modes bind to 127.0.0.1 only. Never publicly proxy live mode.");
const wildcardCors = demo && origin === "*";
const allowedOrigins = new Set(origin.split(",").map((value) => value.trim()));
const validOrigin = (value: string) => {
  if (value === "null") return true;
  try {
    const url = new URL(value);
    return value === url.origin && (url.protocol === "https:" ||
      (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)));
  } catch { return false; }
};
if (!wildcardCors && ![...allowedOrigins].every(validOrigin))
  throw new Error("Set PERSONAL_ORIGIN to exact HTTPS/loopback origins (comma-separated), or an explicitly observed null origin. Only a demo permits *.");
if ((publicDictation || judgeReplies) && (host !== "127.0.0.1" || allowedOrigins.size !== 1 || wildcardCors || allowedOrigins.has("null")))
  throw new Error("Interactive previews require loopback and one exact HTTPS/loopback web origin.");
const judgeClient = judgeReplies ? judgeReplyClient(Number(process.env.FIELDLINE_JUDGE_REPLY_PORT),
  (await readFile(resolve(process.env.CREDENTIALS_DIRECTORY || "/nonexistent", "fixture-key"), "utf8")).trim()) : undefined;
const judgeRoute = /^\/glasses\/chats\/demo(?::|%3a)(?:maya|crew)\/reply-ideas$/;
const judgeAttempts = new Map<string, number>();
const whisper = publicDictation || (!publicDemo && (process.env.FIELDLINE_WHISPER_CLI || process.env.FIELDLINE_WHISPER_MODEL))
  ? await localSpeech(process.env.FIELDLINE_WHISPER_CLI, process.env.FIELDLINE_WHISPER_MODEL)
  : undefined;
const liveDictation = !publicDemo && !!whisper;
const partialPath = "/api/transcribe/partial";
const normalizeRoute = (path: string) => path.toLowerCase().replace(/\/$/, "");
const rawPCM = (limit: number) => express.raw({ type: "application/octet-stream", limit, inflate: false });
const readPartial = rawPCM(partialPCMLimit);
const readFinal = rawPCM(publicDictation ? previewPCMLimit : 960_000);
const ownerPort = Number(process.env.PERSONAL_OWNER_PORT ?? 3004);
if (!demo && (ownerPort === port || !Number.isInteger(ownerPort) || ownerPort < 1 || ownerPort > 65535))
  throw new Error("PERSONAL_OWNER_PORT must be a separate TCP port from 1 to 65535.");
const ownerLoopback = new URL(`http://127.0.0.1:${demo ? 3004 : ownerPort}`);
const ownerOrigin = demo ? ownerLoopback : new URL(process.env.PERSONAL_OWNER_ORIGIN ?? ownerLoopback.origin);
if (!demo && (ownerOrigin.href !== ownerOrigin.origin + "/" ||
  (ownerOrigin.protocol !== "https:" && ownerOrigin.origin !== ownerLoopback.origin)))
  throw new Error("Use a separate owner port and a plain private HTTPS origin (or the loopback default).");
if (!publicDemo) await mkdir(".data", { recursive: true, mode: 0o700 });
const store = new Store(publicDemo ? ":memory:" : `.data/personal-${demo ? "demo" : "account"}.sqlite`);
// Do not carry any display access across account changes or restarts.
if (!demo) store.revokeAll();
let accountOnDisk = false;
async function initialProvider() {
  if (demo) return new DemoPersonal();
  const session = await AccountTelegram.readSession();
  accountOnDisk = !!session;
  if (!session) {
    console.log("No Telegram session yet. Run the private personal:login command.");
    return new SignedOutProvider();
  }
  try {
    return await AccountTelegram.fromSession(session);
  } catch {
    console.log("Telegram session not usable. Run the private personal:login command.");
    return new SignedOutProvider();
  }
}
const provider = new SwitchableProvider(await initialProvider());
const service = new PersonalService(store, provider);
if (demo && !service.watched().length)
  await service.select(["demo:maya", "demo:crew", "demo:design"]);
const keyPath = ".data/personal-approval.key";
async function loadOwnerKey() {
  try {
    await writeFile(keyPath, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const key = await readFile(keyPath, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid Fieldline owner key.");
  return key;
}
const approval = demo ? "" : await loadOwnerKey();
const logins = !demo && process.env.PERSONAL_BROWSER_LOGIN === "true" ? (() => {
  const { apiId, apiHash } = AccountTelegram.credentials();
  return new LoginManager({
    apiId, apiHash, demo: false,
    createClient: () => teleprotoLoginClient(apiId, apiHash),
    persist: async (session) => {
      await writeFileAtomic(AccountTelegram.sessionFile(), session);
      accountOnDisk = true;
    },
    onAuthorized: async (session) => {
      const next = await AccountTelegram.fromSession(session);
      store.revokeAll();
      await provider.swap(next);
    },
  });
})() : undefined;
const owner = demo ? undefined : ownerApp({
  origin: ownerOrigin, loopback: ownerLoopback, key: approval, store, logins,
  canLink: () => !accountOnDisk && !provider.signedIn,
}).listen(ownerPort, "127.0.0.1");
const app = express();
app.disable("x-powered-by");
const readJSON = express.json({ limit: "16kb", inflate: false });
app.get(["/login", "/login.html"], (_req, res) => res.sendStatus(404));
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const requestOrigin = req.get("origin");
  res.vary("Origin");
  if (requestOrigin && !wildcardCors && !allowedOrigins.has(requestOrigin))
    return res.status(403).json({ error: "This display origin is not configured." });
  if (requestOrigin) {
    res.setHeader("Access-Control-Allow-Origin", wildcardCors ? "*" : requestOrigin);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use("/api/login", (_req, res) => res.status(404).json({ error: "Not found." }));
app.use("/api/pair", readJSON);
let pairAttempts = 0,
  windowEnd = Date.now() + 60000;
app.post("/api/pair", (req, res) => {
  if (Date.now() > windowEnd) {
    windowEnd = Date.now() + 60000;
    pairAttempts = 0;
  }
  if (++pairAttempts > 20)
    throw new Problem(429, "Wait one minute before pairing again.");
  res.json(store.pair());
});
app.post("/api/pair/status", (req, res) => {
  res.json(store.pairing(typeof req.body?.id === "string" ? req.body.id : ""));
});
app.post("/api/pair/approve", (req, res) => {
  if (!demo) return res.status(404).json({ error: "Not found." });
  res.json({ approved: store.approve(String(req.body?.code ?? "")) });
});
app.use("/api/pair", (_req, res) => res.status(404).json({ error: "Not found." }));
app.get("/api/health", (_req, res) =>
  res.json({
    ok: true,
    mode: demo ? "personal-demo" : "personal",
    synthetic: demo,
    publicPreview: publicDemo,
    voiceEnabled: !!(whisper || sttUrl),
    liveDictation,
    publicDictation,
    dictationMaxSeconds: publicDictation ? previewPCMLimit / 32_000 : whisper || sttUrl ? 30 : 0,
    replyIdeasEnabled: !!(replyIdeas || judgeClient),
    ...(judgeClient ? { judgeReplyIdeas: true } : {}),
    telegramSignedIn: demo || provider.signedIn,
  }),
);

// Protected API endpoints (require display token)
const requireDisplay = (token: string) => {
  if (!store.authorize(token)) throw new Problem(401, "Pair the display first.");
};
app.use("/api", (req, res, next) => {
  const token = /^Bearer ([a-f0-9]{64})$/i.exec(req.get("authorization") ?? "")?.[1] ?? "";
  requireDisplay(token);
  res.locals.token = token;
  next();
});
// No public preview can perform content writes, even without the ingress guard.
app.use("/api", (req, res, next) => {
  if (publicDemo && req.method !== "GET" && req.method !== "HEAD" &&
      !(req.method === "POST" && (req.path === "/logout" ||
        (publicDictation && req.path === "/transcribe") || (judgeReplies && judgeRoute.test(normalizeRoute(req.path))))))
    return res.status(404).json({ error: "Not available in the synthetic preview." });
  next();
});
app.use("/api", readJSON);
app.get("/api/dialogs", async (_req, res) =>
  res.json({ chats: await provider.dialogs(), watched: service.watched() }),
);
app.post(
  ["/api/transcribe", partialPath],
  (req, res, next) => {
    const partial = normalizeRoute(req.path) === partialPath;
    if (partial && !liveDictation)
      return res.status(404).json({ error: "Live dictation is not available." });
    if (publicDictation && !allowedOrigins.has(req.get("origin") ?? ""))
      return res.status(403).json({ error: "Use the configured preview origin." });
    if (!/^application\/octet-stream$/i.test(req.get("content-type") ?? ""))
      return res.status(415).json({ error: "Send raw 16 kHz mono PCM as application/octet-stream." });
    if (req.get("content-encoding") && req.get("content-encoding") !== "identity")
      return res.status(415).json({ error: "Send uncompressed audio." });
    if (!whisper && !sttUrl)
      return res.status(503).json({ error: "Configure your speech-to-text service first." });
    res.locals.provisional = partial;
    (partial ? readPartial : readFinal)(req, res, next);
  },
  async (req, res) => {
    if (!Buffer.isBuffer(req.body))
      throw new Problem(400, "Send raw 16 kHz mono PCM.");
    if (whisper) {
      const abort = new AbortController();
      const cancel = () => abort.abort();
      res.once("close", cancel);
      try {
        const text = await whisper(req.body, abort.signal, {
          previewToken: publicDictation ? res.locals.token : undefined,
          provisional: res.locals.provisional === true,
        });
        if (!res.destroyed) res.json({ text });
      } catch (error) {
        if (!res.destroyed) throw error;
      } finally {
        res.off("close", cancel);
      }
      return;
    }
    res.json({
      text: await transcribe(
        req.body,
        sttUrl!,
        process.env.STT_API_KEY,
      ),
    });
  },
);
app.get("/api/glasses/dialogs", async (_req, res) =>
  res.json({ chats: await provider.dialogs(), watched: service.watched() }),
);
app.get("/api/glasses/saved", async (_req, res) =>
  res.json(await provider.saved()),
);
app.get("/api/glasses/chats/:id/messages", async (req, res) =>
  res.json(
    await service.accountHistory(
      req.params.id,
      String(req.query.search ?? ""),
      req.query.before ? Number(req.query.before) : undefined,
    ),
  ),
);
app.post("/api/glasses/chats/:id/reply-ideas", async (req, res) => {
  if (judgeClient) {
    if (!judgeSourceRequest(req.body)) throw new Problem(400, "Open a fixture message for reply ideas.");
    const history = await service.accountHistory(req.params.id, "", req.body.messageId + 1);
    const source = history.messages.find(message => message.id === req.body.messageId);
    if (!source || source.revision !== req.body.revision) throw new Problem(409, "The message changed. Reopen it for reply ideas.");
    const fixture = judgeFixtureId(req.params.id, req.body, source);
    if (!fixture) return res.json({ replies: [] });
    const token: string = res.locals.token;
    if (res.destroyed) return;
    if (!store.authorize(token)) throw new Problem(401, "Pair the display first.");
    const now = Date.now();
    const key = createHash("sha256").update(token).digest("hex");
    for (const [attempt, expires] of judgeAttempts) if (now >= expires) judgeAttempts.delete(attempt);
    if (judgeAttempts.has(key) || judgeAttempts.size >= 64) return res.status(429).json({ replies: [] });
    judgeAttempts.set(key, now + 1500);
    const replies = await judgeClient(fixture);
    if (res.destroyed) return;
    if (!store.authorize(token)) throw new Problem(401, "Pair the display first.");
    return res.json({ replies });
  }
  if (!replyIdeas) return res.json({ replies: [] });
  const { messageId, revision } = req.body ?? {};
  if (
    !Number.isSafeInteger(messageId) ||
    messageId < 1 ||
    typeof revision !== "string"
  )
    throw new Problem(400, "Open a message to get reply ideas.");
  const history = await service.accountHistory(
    req.params.id,
    "",
    messageId + 1,
  );
  const source = history.messages.find((message) => message.id === messageId);
  if (!source || source.revision !== revision)
    throw new Problem(409, "The message changed. Reopen it for reply ideas.");
  if (history.chat.kind === "channel" || source.outgoing || !source.text.trim())
    return res.json({ replies: [] });
  const token: string = res.locals.token;
  const ensureAuthorized = () => {
    if (!store.authorize(token)) throw new Problem(401, "Pair the display first.");
  };
  ensureAuthorized();
  if (res.destroyed) return;
  // Revalidate against Telegram before consulting the cache; do not store raw tokens.
  const key = createHash("sha256").update(JSON.stringify([
    token, history.chat.id, source.id, source.revision,
  ])).digest("hex");
  const replies = await replyIdeas(key, source.text);
  if (res.destroyed) return;
  ensureAuthorized();
  res.json({ replies });
});
app.post("/api/glasses/chats/:id/read", async (req, res) => {
  const id = req.body?.messageId;
  if (!Number.isSafeInteger(id) || id < 1 || id >= Number.MAX_SAFE_INTEGER)
    throw new Problem(400, "Message unavailable.");
  const h = await service.accountHistory(req.params.id, "", id + 1);
  if (!h.messages.some((m) => m.id === id))
    throw new Problem(400, "Message unavailable.");
  await provider.read(req.params.id, id);
  res.json({ ok: true });
});
app.post("/api/glasses/chats/:id/sponsored/:ad/view", async (req, res) => {
  await service.chat(req.params.id, true);
  await provider.sponsoredView(req.params.id, req.params.ad);
  res.json({ ok: true });
});
app.post("/api/glasses/action", async (req, res) => {
  if (req.body?.confirmed !== true)
    throw new Problem(400, "Review and confirm first.");
  res.json(
    await service.act(
      String(req.body.operationId ?? ""),
      req.body.action,
      String(req.body.revision ?? ""),
      true,
      () => requireDisplay(res.locals.token),
    ),
  );
});
app.post("/api/watch", async (req, res) =>
  res.json({ watched: await service.select(req.body?.ids) }),
);
app.get("/api/brief", async (_req, res) => res.json(await service.brief()));
app.get("/api/chats/:id/messages", async (req, res) =>
  res.json(
    await service.history(req.params.id, String(req.query.search ?? "")),
  ),
);
app.post("/api/chats/:id/read", async (req, res) => {
  const history = await service.history(req.params.id);
  const id = req.body?.messageId;
  if (!history.messages.some((m) => m.id === id))
    throw new Problem(400, "Only displayed messages may be acknowledged.");
  await provider.read(req.params.id, id);
  res.json({ ok: true });
});
app.post("/api/chats/:id/sponsored/:ad/view", async (req, res) => {
  await service.chat(req.params.id);
  await provider.sponsoredView(req.params.id, req.params.ad);
  res.json({ ok: true });
});
app.post("/api/chats/:id/sponsored/:ad/click", async (req, res) => {
  await service.chat(req.params.id);
  await provider.sponsoredClick(req.params.id, req.params.ad);
  res.json({ ok: true });
});
app.post("/api/action", async (req, res) => {
  if (req.body?.confirmed !== true)
    throw new Problem(400, "Review and confirm this action first.");
  res.json(
    await service.act(
      String(req.body.operationId ?? ""),
      req.body.action,
      String(req.body.revision ?? ""),
      false,
      () => requireDisplay(res.locals.token),
    ),
  );
});
app.post("/api/checkpoint", (_req, res) => {
  service.checkpoint();
  res.json({ ok: true });
});
app.post("/api/logout", (_req, res) => {
  store.revoke(res.locals.token);
  res.json({ ok: true });
});
app.get("/", (_req, res) => res.redirect("/glasses.html"));
app.use(express.static(resolve("dist")));
app.use(
  (
    e: unknown,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    if (res.destroyed) return;
    const dictation = ["/api/transcribe", partialPath].includes(normalizeRoute(req.path));
    if (!(e instanceof Problem)) {
      const status = (e as { status?: number })?.status;
      if (status === 413)
        return res.status(413).json({ error: dictation ? "Recording is too long." : "Request body is too large." });
      if (status === 415)
        return res.status(415).json({ error: "Unsupported request encoding." });
      if (status === 400)
        return res.status(400).json({ error: "Invalid request body." });
    }
    if (dictation && !(e instanceof Problem)) {
      return res.status(503).json({ error: "Dictation unavailable. No message was sent." });
    }
    return res.status(e instanceof Problem ? e.status : 503).json({
      error:
        e instanceof Problem
          ? e.message
          : "Telegram is unavailable. No automatic write retry was made.",
    });
  },
);
const server = app.listen(port, host, () =>
  console.log(
    `Fieldline Catch-up ${demo ? "SYNTHETIC DEMO" : "personal account"}: http://127.0.0.1:${port}/glasses.html`,
  ),
);
const close = () => {
  owner?.close();
  server.close(async () => {
    await logins?.cancelAll();
    void provider.close().finally(() => {
      store.close();
      process.exit(0);
    });
  });
};
process.on("SIGINT", close);
process.on("SIGTERM", close);
