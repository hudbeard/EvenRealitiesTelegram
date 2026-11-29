import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
// Crew prototype archived - only glasses/personal modes now (Designer fix #15)
const backend = new URL(
  process.env.FIELDLINE_BACKEND_URL ?? "http://127.0.0.1:3003",
);
const judge = process.env.FIELDLINE_PACKAGE_MODE === "judge";
if (judge && backend.protocol !== "https:") throw new Error("Judge packages require the verified HTTPS demo origin.");
if (
  !["http:", "https:"].includes(backend.protocol) ||
  backend.username ||
  backend.password ||
  backend.pathname !== "/" ||
  backend.search ||
  backend.hash
)
  throw new Error(
    "FIELDLINE_BACKEND_URL must be a plain HTTP(S) origin with no credentials or path.",
  );
if (
  backend.protocol !== "https:" &&
  !["127.0.0.1", "localhost"].includes(backend.hostname)
)
  throw new Error("Use HTTPS for a hosted backend.");
const run = (args, env = process.env) => {
  const p = spawnSync(process.execPath, args, { stdio: "inherit", env });
  if (p.status !== 0) process.exit(p.status ?? 1);
};
run(["node_modules/typescript/bin/tsc", "--noEmit"]);
run(["node_modules/vite/bin/vite.js", "build"], {
  ...process.env,
  VITE_API_BASE: backend.origin,
  VITE_JUDGE_PACKAGE: judge ? "true" : "false",
});
if (judge) {
  await rm("dist/personal.html", { force: true });
  for (const f of await readdir("dist/assets")) {
    if (f.startsWith("personal-")) await rm("dist/assets/" + f);
  }
}
const manifest = JSON.parse(await readFile("app.json", "utf8"));
// Always use glasses.html entrypoint
manifest.entrypoint = "glasses.html";
manifest.permissions = [
  {
    name: "network",
    desc: judge ? "Browse fictional chats and request fixture-only AI reply ideas. No message can be sent." : "Browse Telegram conversations and send explicitly confirmed actions through your server.",
    whitelist: [backend.origin],
  },
];
await mkdir("artifacts", { recursive: true });
if (process.env.FIELDLINE_VOICE !== "false")
  manifest.permissions.push({
    name: "g2-microphone",
    desc: judge ? "Record only with consent to create a draft in the synthetic preview. Sending is disabled." : "Capture a held-to-record reply and transcribe it for explicit review before sending.",
  });
await writeFile(
  "artifacts/app.packaged.json",
  JSON.stringify(manifest, null, 2),
);
run([
  ".tooling/node_modules/@evenrealities/evenhub-cli/main.js",
  "pack",
  "artifacts/app.packaged.json",
  "dist",
  "--sdk-ver",
  "0.0.16",
  "-o",
  "artifacts/fieldline.ehpk",
]);
console.log(
  `Package backend: ${backend.origin}${backend.protocol === "http:" ? " (LOCAL DEVELOPMENT ONLY)" : ""}`,
);
