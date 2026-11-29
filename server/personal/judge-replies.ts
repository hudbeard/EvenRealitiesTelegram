import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { Message } from "./types.js";

// The receiver owns every possible model input. A visitor can select a fixture
// but cannot supply content, a model/URL, credentials, or role/template text.
const FIXTURES = {
  "maya-11": ["demo:maya", 11, "Can you bring the prototype too?"],
  "crew-20": ["demo:crew", 20, "Meet at the station at 6."],
  "crew-21": ["demo:crew", 21, "Update: meet at River Cafe at 6:30 instead of the station."],
  "crew-22": ["demo:crew", 22, "I have a spare charger."],
} as const;
type Fixture = keyof typeof FIXTURES;
const isFixture = (value: unknown): value is Fixture => typeof value === "string" && Object.hasOwn(FIXTURES, value);
const shape = (value: unknown, fields: number): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === fields;
export const isRevision = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export function judgeSourceRequest(value: unknown): value is { messageId: number; revision: string } {
  return shape(value, 2) && typeof value.messageId === "number" && Number.isSafeInteger(value.messageId) && value.messageId > 0 && value.messageId <= 999 && isRevision(value.revision);
}
export function judgeFixtureId(chatId: string, value: unknown, source?: Message & { revision: string }): Fixture | undefined {
  if (!judgeSourceRequest(value) || !source || source.outgoing || source.chatId !== chatId || source.id !== value.messageId || source.revision !== value.revision) return;
  for (const fixture of Object.keys(FIXTURES) as Fixture[]) {
    const [chat, id, text] = FIXTURES[fixture];
    if (chatId === chat && id === source.id && text === source.text &&
        createHash("sha256").update(JSON.stringify(text)).digest("hex") === value.revision) return fixture;
  }
}
function sanitize(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.slice(0, 3).filter((text): text is string => typeof text === "string" && text.length <= 110 && /^[^<>\p{Cc}\p{Cf}\p{Cs}]+[?？؟]$/u.test(text) && !/(?:\w+:\/\/|\bwww\.)/i.test(text))));
}
export function judgeReplyClient(port: number, key: string) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !isRevision(key)) throw new Error("Invalid judge reply relay configuration");
  const endpoint = `http://127.0.0.1:${port}/fixture-replies`;
  return async (fixture: Fixture) => {
    if (!isFixture(fixture)) return [];
    try {
      const reply = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(4000),
        headers: { "content-type": "application/json", "x-fixture-key": key }, body: JSON.stringify({ fixture }) });
      if (!reply.body) return [];
      const size = Number(reply.headers.get("content-length"));
      if (!reply.ok || !Number.isInteger(size) || size < 2 || size > 2048) { await reply.body.cancel(); return []; }
      return sanitize((await reply.json()).replies);
    } catch { return []; }
  };
}
export function createJudgeReplyServer(key: string, generate: (text: string) => Promise<string[]>, observe: (event: string, fixture: Fixture, count?: number, elapsedMs?: number) => void) {
  if (!isRevision(key)) throw new Error("Invalid judge reply relay configuration");
  const secret = Buffer.from(key);
  const complete = new Map<Fixture, string[]>();
  let active: { fixture: Fixture; promise: Promise<string[]> } | undefined;
  let cooldown = 0;
  const lookup = (fixture: Fixture) => {
    const hit = complete.get(fixture);
    if (hit) { observe("cache-hit", fixture); return Promise.resolve(hit); }
    if (active?.fixture === fixture) { observe("join", fixture); return active.promise; }
    if (active || Date.now() < cooldown) return Promise.resolve([]);
    const start = Date.now();
    observe("cold-start", fixture);
    const promise = Promise.resolve().then(() => generate(FIXTURES[fixture][2])).then(sanitize).catch(() => []).then(replies => {
      if (replies.length) complete.set(fixture, replies);
      else cooldown = Date.now() + 10_000;
      observe("cold-end", fixture, replies.length, Date.now() - start);
      return replies;
    }).finally(() => { active = undefined; });
    active = { fixture, promise };
    return promise;
  };
  const server = createServer({ requestTimeout: 2000, headersTimeout: 1200, connectionsCheckingInterval: 500, maxHeaderSize: 1024 }, (req, res) => {
    const send = (status: number, replies: string[] = []) => {
      if (res.destroyed || res.writableEnded) return;
      const body = JSON.stringify({ replies });
      res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store", Connection: "close" }).end(body);
    };
    if (req.url !== "/fixture-replies" || req.method !== "POST") return send(404);
    const authorization = req.headers["x-fixture-key"];
    if (!isRevision(authorization) || !timingSafeEqual(Buffer.from(authorization), secret)) return send(401);
    if (req.headers["content-type"] !== "application/json" || req.headers["content-encoding"] || req.headers["transfer-encoding"]) return send(415);
    const length = Number(req.headers["content-length"]);
    if (!Number.isInteger(length) || length < 2) return send(400);
    if (length > 128) return send(413);
    const chunks: Buffer[] = [];
    let bytes = 0;
    req.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 128) send(413);
      else chunks.push(chunk);
    });
    req.on("end", () => {
      if (res.writableEnded || res.destroyed) return;
      let value: unknown;
      try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(400); }
      if (!shape(value, 1) || !isFixture(value.fixture)) return send(400);
      void lookup(value.fixture).then(replies => send(200, replies));
    });
  });
  server.maxConnections = 12;
  return server;
}
