import { access, readFile, writeFile, mkdir, mkdtemp, rename, readdir, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
const mode = process.env.FIELDLINE_PACKAGE_MODE ?? "product";
if (mode !== "product" && mode !== "judge")
  throw new Error("FIELDLINE_PACKAGE_MODE must be product or judge.");
const voice = process.env.FIELDLINE_VOICE ?? "true";
if (voice !== "true" && voice !== "false") throw new Error("FIELDLINE_VOICE must be true or false.");
const judge = mode === "judge";
const configured = process.env.FIELDLINE_BACKEND_URL ?? "http://127.0.0.1:3003";
const backend = URL.canParse(configured) ? new URL(configured) : undefined;
if (
  !backend || !/^https?:\/\/[^/?#@\\\s]+\/?$/.test(configured) ||
  backend.username ||
  backend.password ||
  backend.pathname !== "/" ||
  backend.search ||
  backend.hash
)
  throw new Error(
    "FIELDLINE_BACKEND_URL must be a plain HTTP(S) origin with no credentials or path.",
  );
if (judge && backend.protocol !== "https:") throw new Error("Judge packages require the verified HTTPS demo origin.");
if (
  backend.protocol !== "https:" &&
  !["127.0.0.1", "localhost"].includes(backend.hostname)
)
  throw new Error("Use HTTPS for a hosted backend.");
const tools = [
  ["node_modules/typescript/bin/tsc", "Run npm ci first."],
  ["node_modules/vite/bin/vite.js", "Run npm ci first."],
  [".tooling/node_modules/@evenrealities/evenhub-cli/main.js", "Run npm ci --prefix .tooling first."],
];
for (const [file, hint] of tools) {
  try { await access(file); } catch { throw new Error(`Missing ${file}. ${hint}`); }
}
const run = (args, env = process.env) => {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${args[0]} failed (${result.signal ?? result.status}).`);
};
const manifest = JSON.parse(await readFile("app.json", "utf8"));
manifest.entrypoint = "glasses.html";
manifest.permissions = [
  {
    name: "network",
    desc: judge ? "Browse fictional chats and request fixture-only AI reply ideas. No message can be sent." : "Browse Telegram conversations and send explicitly confirmed actions through your server.",
    whitelist: [backend.origin],
  },
];
if (voice === "true")
  manifest.permissions.push({
    name: "g2-microphone",
    desc: judge ? "Record only with consent to create a draft in the synthetic preview. Sending is disabled." : "Capture a held-to-record reply and transcribe it for explicit review before sending.",
  });
run([tools[0][0], "--noEmit"]);
const artifacts = resolve("artifacts");
await mkdir(artifacts, { recursive: true });
const stage = await mkdtemp(join(artifacts, ".pack-"));
const dist = join(stage, "dist");
const manifestName = judge ? "app.judge.packaged.json" : "app.packaged.json";
const packageName = judge ? "fieldline-judge.ehpk" : "fieldline.ehpk";
try {
  // Package builds never overwrite assets the server is currently serving.
  run([tools[1][0], "build", "--outDir", dist], {
    ...process.env, VITE_API_BASE: backend.origin, VITE_JUDGE_PACKAGE: String(judge),
  });
  if (judge) {
    await rm(join(dist, "personal.html"));
    for (const file of await readdir(join(dist, "assets"))) {
      if (file.startsWith("personal-")) await rm(join(dist, "assets", file));
    }
  }
  await writeFile(join(stage, manifestName), JSON.stringify(manifest, null, 2));
  run([tools[2][0], "pack", join(stage, manifestName), dist, "--sdk-ver", "0.0.16", "-o", join(stage, packageName)]);
  await rename(join(stage, manifestName), join(artifacts, manifestName));
  await rename(join(stage, packageName), join(artifacts, packageName));
} finally {
  await rm(stage, { recursive: true, force: true });
}
console.log(
  `Package: artifacts/${packageName} → ${backend.origin}${backend.protocol === "http:" ? " (LOCAL DEVELOPMENT ONLY)" : ""}`,
);
