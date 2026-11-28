import "dotenv/config";
import { readFile } from "node:fs/promises";
const code = process.argv[2];
const revoke = code === "--revoke-all";
if (process.argv.length !== 3 || (!revoke && !/^\d{6}$/.test(code ?? "")))
  throw new Error("Usage: npm run personal:approve -- CODE_FROM_GLASSES | --revoke-all");
const key = await readFile(".data/personal-approval.key", "utf8");
const port = Number(process.env.PERSONAL_OWNER_PORT ?? 3004);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid owner port.");
const r = await fetch(
  `http://127.0.0.1:${port}/api/pair/${revoke ? "revoke-all" : "approve"}`,
  {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Basic " + Buffer.from(`fieldline:${key}`).toString("base64"),
      "x-fieldline-cli": "1",
    },
    body: JSON.stringify(revoke ? {} : { code }),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  },
);
if (!r.ok) throw new Error("Owner request failed. Check the private server and owner key.");
const result = await r.json();
if (revoke) {
  if (result.revoked !== true) throw new Error("Unable to confirm revocation.");
  console.log("All display sessions revoked.");
} else if (result.approved === true) {
  console.log("Display pairing approved.");
} else {
  console.error("Code expired or already approved.");
  process.exitCode = 1;
}
