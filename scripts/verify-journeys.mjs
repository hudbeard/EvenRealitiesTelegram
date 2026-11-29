// Runs real browsers and the official simulator against disposable synthetic state.
// Requires both production builds and `npm ci --prefix .tooling`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const file = (path) => join(root, path);
const node = process.execPath;
const requireTooling = createRequire(
  new URL("../.tooling/package.json", import.meta.url),
);
const simulatorName =
  process.platform === "win32" ? "evenhub-simulator.exe" : "evenhub-simulator";
const simulatorExecutable = requireTooling.resolve(
  `@evenrealities/sim-${process.platform}-${process.arch}/bin/${simulatorName}`,
);
const artifacts = resolve(
  process.env.FIELDLINE_QA_ARTIFACTS || file("artifacts"),
);
await mkdir(artifacts, { recursive: true });
const secretPrefixes = /^(?:TELEGRAM_|PERSONAL_|REPLY_AI_|STT_|FIELDLINE_)/;
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !secretPrefixes.test(key)),
);
const provider = process.env.FIELDLINE_TEST_REPLY_AI_URL;
if (provider) {
  const url = new URL(provider);
  assert.equal(url.hostname, "127.0.0.1", "Use a local model for synthetic QA");
  assert.equal(url.protocol, "http:");
  assert.equal(url.username + url.password, "");
}
const ai = provider
  ? {
      REPLY_AI_URL: provider,
      REPLY_AI_MODEL:
        process.env.FIELDLINE_TEST_REPLY_AI_MODEL || "fieldline-local",
    }
  : {};
const speechKeys = [
  "FIELDLINE_WHISPER_CLI",
  "FIELDLINE_WHISPER_MODEL",
  "FIELDLINE_TEST_JFK_PCM",
];
const speech = Object.fromEntries(
  speechKeys
    .filter((key) => process.env[key])
    .map((key) => [key, process.env[key]]),
);
const withSpeech = Object.keys(speech).length === speechKeys.length;
assert(
  withSpeech || !Object.keys(speech).length,
  `Provide all or none of ${speechKeys.join(", ")}`,
);
const scratch = await mkdtemp(
  join(process.env.FIELDLINE_QA_ROOT || tmpdir(), "fieldline-qa-"),
);

async function port() {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port: chosen } = reservation.address();
  await new Promise((done) => reservation.close(done));
  return chosen;
}

async function service(name, [executable, ...args], settings, ready, run) {
  const working = join(scratch, name);
  await mkdir(working, { recursive: true });
  // The runtime resolves ./dist from its working directory. No .env or live
  // data directory is shared with this synthetic service.
  await symlink(file("dist"), join(working, "dist"), "dir");
  const child = spawn(executable, args, {
    cwd: working,
    env: { ...env, ...settings },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "exit");
  let diagnostics = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      diagnostics = (diagnostics + chunk).slice(-5000);
    });
  }
  try {
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      const result = await fetch(ready, {
        signal: AbortSignal.timeout(600),
      }).catch(() => null);
      if (result?.ok) {
        const content = await result.json();
        return await run(content);
      }
      await delay(100);
    }
    throw Error(`${name} did not start: ${diagnostics}`);
  } finally {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
    const exited = await Promise.race([
      closed.then(() => true),
      delay(2000, false, { ref: false }),
    ]);
    if (!exited) {
      child.kill("SIGKILL");
      await closed;
    }
    child.stdout.destroy();
    child.stderr.destroy();
  }
}

async function app(name, mode, settings, run) {
  const chosen = await port();
  const origin = `http://127.0.0.1:${chosen}`;
  return service(
    name,
    [node, file("dist-server/server/personal/index.js"), mode],
    {
      PERSONAL_PORT: String(chosen),
      PERSONAL_ORIGIN: origin,
      ...settings,
    },
    origin + "/api/health",
    async (health) => {
      assert.equal(health.synthetic, true, "Refusing non-synthetic backend");
      return run(origin, chosen);
    },
  );
}

async function check(label, args, settings = {}) {
  console.log(`\n${label}`);
  const child = spawn(
    node,
    args.map((arg, index) => (index === 0 ? file(arg) : arg)),
    {
      cwd: root,
      env: { ...env, ...settings },
      stdio: "inherit",
      signal: AbortSignal.timeout(90000),
    },
  );
  const [status] = await once(child, "exit");
  assert.equal(status, 0, label);
}

async function verify() {
  await check(
    "Companion setup and browser-only sample",
    ["tests/companion-setup-chromium.mjs"],
    {
      FIELDLINE_QA_ROOT: scratch,
      FIELDLINE_SCREENSHOTS: artifacts,
    },
  );
  await app("public", "--public-demo", {}, async (_, upstreamPort) => {
    const chosen = await port();
    const publicOrigin = `http://127.0.0.1:${chosen}`;
    await service(
      "public-ingress",
      [node, file("deploy/preview/ingress.mjs")],
      {
        FIELDLINE_GUARD_PORT: String(chosen),
        PERSONAL_PORT: String(upstreamPort),
        PERSONAL_ORIGIN: publicOrigin,
        FIELDLINE_PAGE: file("dist/glasses.html"),
      },
      publicOrigin + "/api/health",
      () =>
        app("onboarding", "--demo", {}, (localOrigin) =>
          check("First-run public ingress and local companion", [
            "tests/onboarding-chromium.mjs",
            publicOrigin,
            localOrigin,
          ]),
        ),
    );
  });
  await check("Private QR setup with a simulated Telegram account", [
    "node_modules/tsx/dist/cli.mjs",
    "tests/owner-chromium.mjs",
  ]);
  await app("bubbles", "--demo", {}, (origin) =>
    check(
      "Chat bubbles, draft and confirmed synthetic delivery",
      ["scripts/transcript-browser.mjs"],
      {
        GLASSES_SERVER_URL: origin,
        FIELDLINE_EVIDENCE: join(artifacts, "transcript"),
      },
    ),
  );
  await app("client-states", "--demo", {}, (origin) =>
    check("Mobile loading, recovery, and asynchronous AI states", [
      "tests/client-polish-browser.mjs",
      origin,
    ]),
  );
  await app("companion-visual", "--demo", {}, (origin) =>
    check("Companion visual evidence on phone and desktop", [
      "tests/companion-visual.mjs",
      origin,
      join(artifacts, "companion"),
    ]),
  );
  await app("companion-reaction", "--demo", {}, (origin) =>
    check("Companion reaction confirmation and glyph readback", [
      "tests/companion-reaction-chromium.mjs",
      origin,
      join(artifacts, "companion"),
    ]),
  );
  await app("lens", "--demo", ai, async (origin) => {
    const automationPort = String(await port());
    const simulator = `http://127.0.0.1:${automationPort}`;
    await service(
      "official-simulator",
      [
        simulatorExecutable,
        origin + "/glasses.html",
        "--automation-port",
        automationPort,
      ],
      {},
      simulator + "/api/console",
      async () => {
        // Frame logs precede the native framebuffer update. Wait for the
        // initial inbox, then let the native containers commit before capture.
        let loaded = false;
        for (let attempt = 0; attempt < 45 && !loaded; attempt++) {
          const response = await fetch(simulator + "/api/console", {
            signal: AbortSignal.timeout(600),
          });
          const { entries } = await response.json();
          loaded = entries.some(
            ({ message }) =>
              message.startsWith("GLASSES_FRAME ") &&
              message.includes('"title":"Chats"'),
          );
          if (!loaded) await delay(150);
        }
        assert(loaded, "The simulator never opened the inbox");
        await delay(650);
        return check(
          "Official simulator journey",
          ["scripts/glasses-smoke.mjs"],
          {
            GLASSES_SERVER_URL: origin,
            SIMULATOR_URL: simulator,
            EXPECT_REPLY_IDEAS: provider ? "1" : "0",
            FIELDLINE_EVIDENCE: join(artifacts, "glasses"),
          },
        );
      },
    );
  });
  if (withSpeech) {
    await app("browser-voice", "--demo", speech, (origin) =>
      check(
        "Browser recording to editable draft",
        ["scripts/dictation-browser.mjs"],
        {
          ...speech,
          GLASSES_SERVER_URL: origin,
          FIELDLINE_EVIDENCE: join(artifacts, "voice-browser"),
        },
      ),
    );
    await app("lens-voice", "--demo", speech, async (origin) =>
      check(
        "Official simulator live transcription",
        ["scripts/dictation-simulator-audio.mjs"],
        {
          ...speech,
          GLASSES_SERVER_URL: origin,
          FIELDLINE_EVIDENCE: join(artifacts, "voice-simulator"),
          FIELDLINE_SIM_PORT: String(await port()),
          FIELDLINE_SIM_WEB_PORT: String(await port()),
          FIELDLINE_WALKTHROUGH_PCM:
            process.env.FIELDLINE_WALKTHROUGH_PCM ?? "",
        },
      ),
    );
  } else
    console.log(
      "Speech journeys skipped (local Whisper fixture not configured).",
    );
  if (!provider)
    console.log("LLM generation skipped (local Qwen endpoint not configured).");
  console.log(`\nVerified synthetic journeys. Screenshots: ${artifacts}`);
}

try {
  await verify();
} finally {
  await rm(scratch, { recursive: true, force: true });
}
