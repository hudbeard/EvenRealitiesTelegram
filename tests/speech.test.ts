import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { pcmWave, transcribe } from "../server/personal/speech.js";
test("G2 PCM is wrapped as 16kHz mono signed 16-bit WAV without changing samples", () => {
  const pcm = Buffer.from([1, 0, 255, 127]);
  const wav = pcmWave(pcm);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.deepEqual(wav.subarray(44), pcm);
  assert.throws(() => pcmWave(Buffer.alloc(960002)));
});
test("voice produces a draft only and rejects missing transcription instead of inventing text", async () => {
  const mock: typeof fetch = async (_url, options) => {
    assert.ok(options?.body instanceof FormData);
    return new Response(JSON.stringify({ text: "I will bring the glasses." }), {
      headers: { "content-type": "application/json" },
    });
  };
  assert.equal(
    await transcribe(
      Buffer.from([0, 0]),
      "https://transcription.example/v1/audio/transcriptions",
      "test-key",
      mock,
    ),
    "I will bring the glasses.",
  );
  await assert.rejects(
    transcribe(
      Buffer.from([0, 0]),
      "https://transcription.example",
      undefined,
      async () =>
        new Response("{}", { headers: { "content-type": "application/json" } }),
    ),
    /No usable transcript/,
  );
});

test("speech uploads never follow provider redirects", async (t) => {
  let redirected = 0;
  const server = createServer((req, res) => {
    req.resume();
    if (req.url === "/speech") res.writeHead(307, { Location: "/unconfigured" }).end();
    else { redirected++; res.end(JSON.stringify({ text: "Unexpected draft" })); }
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert(address && typeof address !== "string");
  await assert.rejects(transcribe(Buffer.alloc(2), `http://127.0.0.1:${address.port}/speech`));
  assert.equal(redirected, 0);
});

test("speech rejects oversized streamed responses before parsing a draft", async () => {
  await assert.rejects(transcribe(Buffer.alloc(2), "http://127.0.0.1:1234/speech", undefined,
    async () => new Response(new ReadableStream({ start(controller) {
      controller.enqueue(Buffer.alloc(64 * 1024, 32));
      controller.enqueue(Buffer.from('{"text":"Unexpected draft"}'));
      controller.close();
    } }))), /Transcription response is too large/);
});
