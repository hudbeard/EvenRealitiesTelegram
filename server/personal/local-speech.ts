import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { Problem } from "../store.js";
import { pcmWave } from "./speech.js";

export const previewPCMLimit = 320_000; // 10 seconds, 16 kHz mono signed 16-bit LE
export const partialPCMLimit = 320_000;
const failed = () => new Problem(503, "Local dictation unavailable. No message was sent.");

export async function localSpeech(cli: string | undefined, model: string | undefined) {
  if (!cli || !model || !isAbsolute(cli) || !isAbsolute(model))
    throw new Error("Set FIELDLINE_WHISPER_CLI and FIELDLINE_WHISPER_MODEL to absolute paths.");
  try {
    await access(cli, constants.X_OK);
    await access(model, constants.R_OK);
    if (!(await stat(cli)).isFile() || !(await stat(model)).isFile()) throw new Error();
  } catch {
    throw new Error("Local dictation requires an executable whisper-cli and readable model file.");
  }

  let active: { provisional: boolean; abort: AbortController; done: Promise<string> } | undefined;
  let nextPartial = 0, windowEnd = 0, attempts = 0;
  const byDisplay = new Map<string, number>();
  return async (pcm: Buffer, signal: AbortSignal, options: { previewToken?: string; provisional?: boolean } = {}) => {
    const { previewToken, provisional = false } = options;
    if (previewToken && provisional) throw new Problem(404, "Live dictation is not available.");
    const limit = provisional ? partialPCMLimit : previewToken ? previewPCMLimit : 960_000;
    if (pcm.length > limit) throw new Problem(413, "Recording is too long.");
    if (pcm.length < 3200 || pcm.length % 2)
      throw new Problem(400, "Send 16 kHz mono signed 16-bit PCM (at least 0.1 seconds).");
    if (signal.aborted) throw failed();
    if (active?.provisional && !provisional) {
      // Release can reach the server before the cancelled HTTP request closes.
      // Give the full recording priority, but never overlap decoder processes.
      const partial = active;
      partial.abort.abort();
      await partial.done.catch(() => {});
    }
    if (signal.aborted) throw failed();
    if (active || (provisional && performance.now() < nextPartial))
      throw new Problem(429, "Dictation is busy. Try again shortly.");
    if (previewToken) {
      const now = performance.now();
      if (now >= windowEnd) {
        windowEnd = now + 60_000;
        attempts = 0;
        byDisplay.clear();
      }
      const count = byDisplay.get(previewToken) ?? 0;
      if (attempts >= 4 || count >= 2)
        throw new Problem(429, "Dictation limit reached. Try again in a minute.");
      attempts++;
      byDisplay.set(previewToken, count + 1);
    }
    if (!pcm.some(sample => sample !== 0)) throw new Problem(422, "No speech detected.");
    if (provisional) nextPartial = performance.now() + 1500;
    const abort = new AbortController();
    const decoding = AbortSignal.any([signal, abort.signal]);
    const done = new Promise<string>((resolve, reject) => {
        // The pinned CLI accepts WAV from stdin. No file-output flags; the
        // explicit output base keeps its normal segment callback on stdout.
        const child = spawn(cli, ["--model", model, "--file", "-", "--output-file", "/dev/null",
          "--threads", "1", "--processors", "1", "--no-gpu", "--no-timestamps", "--no-prints",
          "--no-fallback", "--beam-size", "1", "--best-of", "1"],
        { shell: false, env: {}, stdio: ["pipe", "pipe", "ignore"] });
        const output: Buffer[] = [];
        let bytes = 0, stopped = false;
        const stop = () => { stopped = true; child.kill("SIGKILL"); };
        const timer = setTimeout(stop, provisional ? 4500 : 16_000).unref();
        decoding.addEventListener("abort", stop, { once: true });
        child.on("error", stop);
        child.stdin.on("error", stop);
        child.stdout.on("error", stop);
        child.stdout.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 4096) stop();
          else output.push(chunk);
        });
        child.once("close", (code) => {
          clearTimeout(timer);
          decoding.removeEventListener("abort", stop);
          if (stopped || code !== 0) return reject(failed());
          const text = Buffer.concat(output).toString("utf8").trim();
          if (!text) return reject(new Problem(422, "No speech detected."));
          resolve(text);
        });
        child.stdin.end(pcmWave(pcm));
    }).finally(() => { active = undefined; });
    active = { provisional, abort, done };
    return done;
  };
}
