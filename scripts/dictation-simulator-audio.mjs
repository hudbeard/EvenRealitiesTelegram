import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import sharp from "sharp";

// Exercise the official renderer and genuine gestures. This fixture replaces
// only the simulator microphone. Both fixtures are mono 16 kHz signed PCM.
const backend = new URL(
  process.env.GLASSES_SERVER_URL ?? "http://127.0.0.1:43193",
);
assert.equal(backend.origin, `http://127.0.0.1:${backend.port}`);
const health = await (await fetch(new URL("/api/health", backend))).json();
assert(health.synthetic && health.liveDictation && !health.publicPreview);
const walkthrough = process.env.FIELDLINE_WALKTHROUGH_PCM;
const pcm = await readFile(walkthrough || process.env.FIELDLINE_TEST_JFK_PCM);
const fixture = walkthrough
  ? {
      split: 128000,
      live: "bring the prototype",
      final: "what time should i be there",
    }
  : {
      split: 160000,
      live: "fellow americans",
      final: "ask not what your country can do for you",
    };
assert(pcm.length > fixture.split, "The fixture needs two chunks of audio");
const output = resolve(
  process.env.FIELDLINE_EVIDENCE ?? "artifacts/dictation-sim",
);
const webPort = Number(process.env.FIELDLINE_SIM_WEB_PORT ?? 43197);
const automationPort = Number(process.env.FIELDLINE_SIM_PORT ?? 43198);
const automation = `http://127.0.0.1:${automationPort}`;
await mkdir(output, { recursive: true });
let writes = 0;
const web = await createServer({
  configFile: false,
  server: {
    host: "127.0.0.1",
    port: webPort,
    strictPort: true,
    proxy: {
      "/api": { target: backend.origin, headers: { Origin: backend.origin } },
    },
  },
  plugins: [
    {
      name: "fieldline-synthetic-simulator-audio",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === "/api/glasses/action") writes++;
          next();
        });
        server.middlewares.use("/__sim_audio", (_req, res) => res.end(pcm));
        server.middlewares.use("/__sim_tick", async (req, res) => {
          // Stage two bursts with a server-side delay. The simulator shadows WebView timers.
          await delay(req.url === "/rest" ? 3600 : 150);
          res.setHeader("Cache-Control", "no-store");
          res.end();
        });
      },
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          return html.replace(
            '<script type="module" src="/src/glasses/main.ts"></script>',
            `<script type="module">
          import { EvenAppBridge } from '@evenrealities/even_hub_sdk';
          const audio = new Uint8Array(await (await fetch('/__sim_audio')).arrayBuffer());
          const proto = EvenAppBridge.prototype;
          const subscribe = proto.onEvenHubEvent;
          let appEvent, generation = 0;
          proto.onEvenHubEvent = function (callback) {
            appEvent = callback;
            return subscribe.call(this, callback);
          };
          async function pump(id) {
            const feed = (start, end) => {
              for (let offset = start; offset < end && id === generation; offset += 3200) {
                appEvent({ audioEvent: { audioPcm: audio.slice(offset, Math.min(end, offset + 3200)) } });
              }
            };
            await fetch('/__sim_tick/start', { cache: 'no-store' });
            feed(0, ${fixture.split});
            await fetch('/__sim_tick/rest', { cache: 'no-store' });
            feed(${fixture.split}, audio.length);
            if (id === generation) console.log('SIM_PCM_COMPLETE');
          }
          proto.audioControl = async function (enabled) {
            const id = ++generation;
            if (enabled) void pump(id).catch(error => console.error('PCM fixture:', error.message));
            return true;
          };
          await import('/src/glasses/main.ts');
          let sawLive = false, sawDraft = false;
          new MutationObserver(() => {
            if (!sawLive && document.querySelector('#live-words')?.textContent.toLowerCase().includes(${JSON.stringify(fixture.live)})) {
              sawLive = true;
              console.log('SIM_AUDIO_RECOGNIZED');
            }
            if (!sawDraft && document.querySelector('#draft-text')?.value.toLowerCase().includes(${JSON.stringify(fixture.final)})) {
              sawDraft = true;
              console.log('SIM_DRAFT_RECOGNIZED');
            }
          }).observe(document.querySelector('#app'), { childList: true, subtree: true });
        </script>`,
          );
        },
      },
    },
  ],
});
await web.listen();
const requireTooling = createRequire(
  new URL("../.tooling/package.json", import.meta.url),
);
const bin =
  process.platform === "win32" ? "evenhub-simulator.exe" : "evenhub-simulator";
const simulator = spawn(
  requireTooling.resolve(
    `@evenrealities/sim-${process.platform}-${process.arch}/bin/${bin}`,
  ),
  [
    `http://127.0.0.1:${webPort}/glasses.html`,
    "--automation-port",
    String(automationPort),
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const closed = once(simulator, "exit");
let diagnostics = "";
simulator.stderr.on("data", (chunk) => {
  diagnostics = (diagnostics + chunk).slice(-4096);
});
async function request(path, action) {
  const r = await fetch(automation + path, {
    ...(action
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action }),
        }
      : {}),
    signal: AbortSignal.timeout(3000),
  });
  assert(r.ok, `${path}: ${r.status}`);
  return r;
}
const entries = async () =>
  (await (await request("/api/console")).json()).entries;
async function until(fn, label) {
  for (let i = 0; i < 85; i++) {
    if (simulator.exitCode !== null) assert.fail(diagnostics);
    const result = await fn().catch(() => undefined);
    if (result) return result;
    await delay(150);
  }
  const recent = await entries().catch(() => []);
  assert.fail(
    `Simulator never reached ${label}. ${diagnostics}\n${recent
      .slice(-24)
      .map((e) => e.message)
      .join("\n")}`,
  );
}
const lastFrame = async () => {
  const message = (await entries())
    .filter((e) => e.message.startsWith("GLASSES_FRAME "))
    .at(-1)?.message;
  return message && JSON.parse(message.slice("GLASSES_FRAME ".length));
};
const frame = (title) =>
  until(async () => {
    const value = await lastFrame();
    return value?.title === title && value;
  }, title);
const marker = (text) =>
  until(async () => (await entries()).some((e) => e.message === text), text);
async function gesture(action) {
  assert((await (await request("/api/input", action)).json()).ok);
  await delay(350);
}
async function screenshot(name) {
  await delay(400);
  const raw = Buffer.from(
    await (await request("/api/screenshot/glasses")).arrayBuffer(),
  );
  const { width, height, hasAlpha } = await sharp(raw).metadata();
  assert.deepEqual([width, height, hasAlpha], [576, 288, true]);
  const pixels = await sharp(raw).extractChannel(3).raw().toBuffer();
  for (const [start, end] of [
    [0, 45],
    [47, 240],
    [253, 288],
  ]) {
    assert(
      pixels.subarray(start * width, end * width).some(Boolean),
      `${name}: no lit pixels between ${start} and ${end}`,
    );
  }
  await writeFile(resolve(output, `${name}-rgba.png`), raw);
  await sharp(raw)
    .flatten({ background: "#081108" })
    .toFile(resolve(output, `${name}.png`));
}
try {
  await marker("GLASSES_READY");
  for (let i = 0; i < 5; i++) {
    const { split } = await frame("Chats");
    if (split.rows[split.index].includes("Maya")) break;
    await gesture("down");
  }
  await gesture("click");
  for (let i = 0; i < 5; i++) {
    const chat = await frame("Maya");
    if (
      chat.transcript.some(
        (row) =>
          row.focused && row.lines.join(" ").includes("bring the prototype"),
      )
    )
      break;
    await gesture("up");
  }
  await gesture("long_press");
  assert.match((await frame("Enable dictation?")).body, /as you speak/);
  await screenshot("sim-consent");
  await gesture("long_press_release");
  await gesture("click");
  await frame("Maya");
  assert(
    !(await entries()).some((e) => e.message.includes('"title":"Listening"')),
  );
  await gesture("long_press");
  await frame("Listening");
  await marker("SIM_AUDIO_RECOGNIZED");
  await screenshot("sim-live");
  await marker("SIM_PCM_COMPLETE");
  await gesture("long_press_release");
  await marker("SIM_DRAFT_RECOGNIZED");
  const draft = await frame("Draft · Maya");
  assert.match(draft.context, /^Re Maya:/);
  assert.match(draft.footer, /Tap  Review/);
  await screenshot("sim-draft");
  await gesture("click");
  await frame("Send · Maya");
  await gesture("double_click");
  await frame("Draft · Maya");
  assert.equal(writes, 0);
  console.log(
    JSON.stringify(
      {
        simulator: "official EvenHub simulator",
        audio: walkthrough
          ? "injected SDK-format PCM from the walkthrough's synthetic reply; no simulator microphone"
          : "injected SDK-format PCM from a public-domain JFK recording; no simulator microphone",
        decoder: "whisper.cpp",
        passed: [
          "genuine hold/release and Back gestures",
          "consent without capture",
          "recognized provisional words on official framebuffer",
          "authoritative draft on official framebuffer",
          "review and Back preserve draft",
        ],
        syntheticWrites: writes,
      },
      null,
      2,
    ),
  );
} finally {
  simulator.kill();
  await Promise.all([closed, web.close()]);
}
